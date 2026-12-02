// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Package api is the HTTP API described in schema/api/openapi.yaml (types in generated/).
package api

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"runtime/debug"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/google/uuid"

	"github.com/alexi-courieux/farm-register/server/internal/config"
	"github.com/alexi-courieux/farm-register/server/internal/mail"
	"github.com/alexi-courieux/farm-register/server/internal/permissions"
	"github.com/alexi-courieux/farm-register/server/internal/schema"
	"github.com/alexi-courieux/farm-register/server/internal/storage"
	"github.com/alexi-courieux/farm-register/server/internal/store"
)

// Version is set at build time (-ldflags "-X .../api.Version=v0.2.0").
var Version = "dev"

type Server struct {
	cfg    config.Config
	store  *store.Store
	mailer mail.Mailer
	files  storage.Storage
	log    *slog.Logger
	now    func() time.Time
	core   *schema.Registry
	// clock is the time without rounding (rate limits); now is in whole seconds.
	clock  func() time.Time
	limits *limits // nil when rate limits are off
	// webauthn checks passkeys; nil when this server can't offer them (ADR 0015).
	webauthn *webauthn.WebAuthn
	// warnings counts security warnings per client address (logRequests).
	warnings *windowCounter

	registryMu sync.Mutex
	registries map[[32]byte]*schema.Registry
}

type Options struct {
	Config  config.Config
	Store   *store.Store
	Mailer  mail.Mailer
	Storage storage.Storage
	Logger  *slog.Logger
	// Now replaces the clock in tests.
	Now func() time.Time
}

func New(o Options) (*Server, error) {
	core, err := schema.NewRegistry(nil)
	if err != nil {
		return nil, err
	}
	s := &Server{
		cfg: o.Config, store: o.Store, mailer: o.Mailer, files: o.Storage, log: o.Logger, core: core,
		limits:     newLimits(o.Config.RateLimitScale),
		warnings:   newWindowCounter(warnWindow),
		registries: map[[32]byte]*schema.Registry{},
	}
	if s.webauthn, err = newWebAuthn(o.Config); err != nil {
		return nil, fmt.Errorf("passkeys: %w", err)
	}
	clock := o.Now
	if clock == nil {
		clock = time.Now
	}
	s.clock = clock
	// Whole seconds, like event times: a member who joins at 10:00:00.4 may record an event at 10:00:00.
	s.now = func() time.Time { return clock().Truncate(time.Second) }
	if s.log == nil {
		s.log = slog.Default()
	}
	if s.mailer == nil {
		s.mailer = mail.None{}
	}
	return s, nil
}

// Handler returns the API routes under /v1 and /healthz, and web for everything else.
func (s *Server) Handler(web http.Handler) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", s.health)
	mux.HandleFunc("GET /v1/info", s.info)

	mux.HandleFunc("POST /v1/auth/email/start", s.emailStart)
	mux.HandleFunc("POST /v1/auth/email/verify", s.emailVerify)
	mux.HandleFunc("POST /v1/auth/passkey/start", s.passkeyStart)
	mux.HandleFunc("POST /v1/auth/passkey/verify", s.passkeyVerify)
	mux.Handle("POST /v1/auth/logout", s.authed(s.logout))
	mux.Handle("GET /v1/me", s.authed(s.getMe))
	mux.Handle("PATCH /v1/me", s.authed(s.patchMe))
	mux.Handle("GET /v1/me/devices", s.authed(s.myDevices))
	mux.Handle("DELETE /v1/me/devices/{deviceId}", s.authed(s.revokeMyDevice))
	mux.Handle("GET /v1/me/passkeys", s.authed(s.myPasskeys))
	mux.Handle("POST /v1/me/passkeys", s.authed(s.myPasskeyCreate))
	mux.Handle("POST /v1/me/passkeys/start", s.authed(s.myPasskeyStart))
	mux.Handle("POST /v1/me/passkeys/check", s.authed(s.myPasskeyCheck))
	mux.Handle("DELETE /v1/me/passkeys/{passkeyId}", s.authed(s.myPasskeyDelete))
	mux.HandleFunc("GET /.well-known/assetlinks.json", s.assetLinks)
	mux.HandleFunc("GET /privacy", s.legalPage("privacy"))
	mux.HandleFunc("GET /delete-account", s.legalPage("delete-account"))

	mux.Handle("POST /v1/farms", s.authed(s.createFarm))
	mux.Handle("POST /v1/invitations/accept", s.authed(s.acceptInvitation))

	farm := func(pattern string, scope string, h farmHandler) {
		mux.Handle(pattern, s.authed(s.inFarm(scope, h)))
	}
	farm("GET /v1/farms/{farmId}", "", s.getFarm)
	farm("PATCH /v1/farms/{farmId}", "farm.settings", s.patchFarm)
	farm("DELETE /v1/farms/{farmId}", "farm.settings", s.deleteFarm)
	farm("GET /v1/farms/{farmId}/authors", "register.read", s.listAuthors)
	farm("PUT /v1/farms/{farmId}/authors/{authorId}", "members.manage", s.putAuthor)
	farm("GET /v1/farms/{farmId}/members", "register.read", s.listMembers)
	farm("PUT /v1/farms/{farmId}/members/{userId}", "members.manage", s.setMember)
	farm("DELETE /v1/farms/{farmId}/members/{userId}", "members.manage", s.removeMember)
	farm("GET /v1/farms/{farmId}/invitations", "members.manage", s.listInvitations)
	farm("POST /v1/farms/{farmId}/invitations", "members.manage", s.createInvitation)
	farm("DELETE /v1/farms/{farmId}/invitations/{invitationId}", "members.manage", s.revokeInvitation)
	farm("GET /v1/farms/{farmId}/devices", "members.manage", s.farmDevices)
	farm("PUT /v1/farms/{farmId}/devices/{deviceId}/block", "members.manage", s.blockDevice)
	farm("DELETE /v1/farms/{farmId}/devices/{deviceId}/block", "members.manage", s.unblockDevice)
	farm("GET /v1/farms/{farmId}/audit", "members.manage", s.audit)
	farm("POST /v1/farms/{farmId}/events", scopePush, s.pushEvents)
	farm("GET /v1/farms/{farmId}/events", "register.read", s.pullEvents)
	bulk := func(l *limits) *buckets { return l.bulk }
	farm("GET /v1/farms/{farmId}/export.ndjson", "exports.run", s.perAccount(bulk, "bulk", s.exportEvents))
	farm("POST /v1/farms/{farmId}/import.ndjson", "farm.settings", s.perAccount(bulk, "bulk", s.importEvents))
	farm("GET /v1/farms/{farmId}/modules", "register.read", s.listModules)
	farm("PUT /v1/farms/{farmId}/modules/{moduleId}", "farm.settings", s.putModule)
	farm("PUT /v1/farms/{farmId}/attachments/{attachmentId}", scopeAnyWrite, s.perAccount(func(l *limits) *buckets { return l.upload }, "upload", s.putAttachment))
	farm("GET /v1/farms/{farmId}/attachments/{attachmentId}", "register.read", s.getAttachment)

	mux.HandleFunc("/v1/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, http.StatusNotFound, "not_found", "No such endpoint")
	})
	if web != nil {
		mux.Handle("/", web)
	}
	return s.logRequests(s.recoverer(cors(s.limitAddresses(mux))))
}

// --- Errors and JSON ----------------------------------------------------------------

type apiError struct {
	status  int
	code    string
	message string
}

func (e *apiError) Error() string { return e.code + ": " + e.message }

func errorf(status int, code, message string) error {
	return &apiError{status: status, code: code, message: message}
}

func writeError(w http.ResponseWriter, status int, code, message string) {
	noteCode(w, code)
	writeJSON(w, status, map[string]any{"error": map[string]string{"code": code, "message": message}})
}

// fail answers with err: an apiError as it is, anything else as a 500 (logged, not shown).
func (s *Server) fail(w http.ResponseWriter, r *http.Request, err error) {
	var ae *apiError
	if errors.As(err, &ae) {
		writeError(w, ae.status, ae.code, ae.message)
		return
	}
	if errors.Is(err, store.ErrNotFound) {
		writeError(w, http.StatusNotFound, "not_found", "Not found")
		return
	}
	if errors.Is(err, context.Canceled) && r.Context().Err() != nil {
		// The client went away (an app closed mid-sync): nothing to answer, nothing wrong here.
		return
	}
	s.logFor(r.Context()).Error("request failed", append([]any{"method", r.Method, "route", routeOf(r)}, errAttrs(err)...)...)
	writeError(w, http.StatusInternalServerError, "internal", "Something went wrong on the server")
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

const maxJSONBody = 16 << 20

func decodeJSON(w http.ResponseWriter, r *http.Request, v any) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxJSONBody)
	d := json.NewDecoder(r.Body)
	if err := d.Decode(v); err != nil {
		var tooBig *http.MaxBytesError
		if errors.As(err, &tooBig) {
			return errorf(http.StatusRequestEntityTooLarge, "too_large", "The request body is too large")
		}
		return errorf(http.StatusBadRequest, "invalid_request", "Invalid JSON: "+err.Error())
	}
	return nil
}

func pathUUID(r *http.Request, name string) (uuid.UUID, error) {
	id, err := uuid.Parse(r.PathValue(name))
	if err != nil {
		return id, errorf(http.StatusNotFound, "not_found", "Not found")
	}
	return id, nil
}

// --- Middleware -----------------------------------------------------------------

func (s *Server) recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				if v == http.ErrAbortHandler {
					panic(v)
				}
				s.logFor(r.Context()).Error("panic", "method", r.Method, "route", routeOf(r), "panic", v, "stack", string(debug.Stack()))
				writeError(w, http.StatusInternalServerError, "internal", "Something went wrong on the server")
			}
		}()
		next.ServeHTTP(w, r)
	})
}

// cors lets the Android and iOS apps (other origins) call the API. Authentication is a bearer
// token, never a cookie, so allowing any origin gives a page nothing it couldn't do anyway.
func cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/v1/") && r.Header.Get("Origin") != "" {
			h := w.Header()
			h.Set("Access-Control-Allow-Origin", "*")
			h.Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
			h.Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE")
			h.Set("Access-Control-Max-Age", "86400")
			h.Set("Access-Control-Expose-Headers", requestIDHeader+", Retry-After")
			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// --- Authentication -------------------------------------------------------------

type session struct {
	user   store.User
	device store.Device
}

type sessionKey struct{}

type authedHandler func(w http.ResponseWriter, r *http.Request, sess session)

func bearer(r *http.Request) string {
	h := r.Header.Get("Authorization")
	if len(h) > 7 && strings.EqualFold(h[:7], "bearer ") {
		return strings.TrimSpace(h[7:])
	}
	return ""
}

func (s *Server) authed(h authedHandler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		token := bearer(r)
		if token == "" {
			writeError(w, http.StatusUnauthorized, "unauthenticated", "Sign in first")
			return
		}
		hash := sha256.Sum256([]byte(token))
		var sess session
		var wipe bool
		err := s.store.Tx(r.Context(), func(q store.Q) error {
			var err error
			if sess.device, err = q.DeviceByToken(r.Context(), hash[:]); err != nil {
				if errors.Is(err, store.ErrNotFound) {
					if wipe, err = q.DeviceWipeRequested(r.Context(), hash[:]); err != nil {
						return err
					}
					return store.ErrNotFound
				}
				return err
			}
			sess.user, err = q.UserByID(r.Context(), sess.device.UserID)
			return err
		})
		if errors.Is(err, store.ErrNotFound) {
			// Someone trying tokens (they can't be guessed, but each try is a lookup). Only the
			// failures are refused: a valid token from the same address (a farm's internet box,
			// a mobile network) still gets through.
			if s.limited(w, r, s.lim(badTokens), limitKey(s.clientIP(r)), "bad_token", msgSlowDown) {
				return
			}
		}
		if errors.Is(err, store.ErrNotFound) && wipe {
			// Signed out from another of its owner's devices: it deletes the farms it held through
			// this account. Only the token's holder learns this. A logout or an administrator's
			// revocation leaves wipe_requested_at empty: "sign in again", data kept.
			writeError(w, http.StatusUnauthorized, "device_signed_out", "This device was signed out; its farm data is deleted")
			return
		}
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusUnauthorized, "unauthenticated", "This device is signed out; sign in again")
			return
		}
		if err != nil {
			s.fail(w, r, err)
			return
		}
		noteSession(r.Context(), sess)
		if s.limited(w, r, s.lim(accounts), sess.user.ID.String(), "account", msgSlowDown) {
			return
		}
		h(w, r.WithContext(context.WithValue(r.Context(), sessionKey{}, sess)), sess)
	})
}

// --- Farm access ----------------------------------------------------------------

const (
	// scopePush: any non-revoked member may push; each event is then checked at its occurred_at.
	scopePush = "$push"
	// scopeAnyWrite: any scope ending in .write (uploading a file an event will refer to).
	scopeAnyWrite = "$write"
)

// access is the caller's standing in one farm, resolved from the database for each request.
type access struct {
	session
	farmID uuid.UUID
	// periods are all of the caller's membership periods in this farm.
	periods []store.Membership
	// current is the period active now, nil for an expired (or not yet started) member.
	current *store.Membership
	scopes  []string
}

type farmHandler func(w http.ResponseWriter, r *http.Request, a access) error

func toPermission(m store.Membership) permissions.Membership {
	return permissions.Membership{Role: m.Role, Scopes: m.Scopes, ValidFrom: m.ValidFrom, ValidUntil: m.ValidUntil, RevokedAt: m.RevokedAt}
}

func (s *Server) inFarm(scope string, h farmHandler) authedHandler {
	return func(w http.ResponseWriter, r *http.Request, sess session) {
		farmID, err := pathUUID(r, "farmId")
		if err != nil {
			s.fail(w, r, err)
			return
		}
		a := access{session: sess, farmID: farmID}
		var blocked bool
		err = s.store.Tx(r.Context(), func(q store.Q) error {
			var err error
			if a.periods, err = q.MembershipsOf(r.Context(), farmID, sess.user.ID); err != nil {
				return err
			}
			blocked, err = q.DeviceBlocked(r.Context(), farmID, sess.device.ID)
			return err
		})
		if err != nil {
			s.fail(w, r, err)
			return
		}
		if len(a.periods) == 0 {
			// Same answer as for a farm that doesn't exist: don't reveal which farms do. Logged
			// as a warning, with the ID asked for: someone may be trying farm IDs.
			noteAttrs(r.Context(), true, "requested_farm_id", farmID.String())
			writeError(w, http.StatusNotFound, "not_found", "Not found")
			return
		}
		noteFarm(r.Context(), farmID)
		revoked := !slices.ContainsFunc(a.periods, func(m store.Membership) bool { return m.RevokedAt == nil })
		if revoked || blocked {
			writeError(w, http.StatusForbidden, "farm_access_revoked", "Your access to this farm was removed")
			return
		}
		now := s.now()
		for i := range a.periods {
			if a.periods[i].ActiveAt(now) {
				a.current = &a.periods[i]
			}
		}
		if a.current != nil {
			a.scopes = permissions.ScopesOf(toPermission(*a.current), s.core.Roles())
		}
		if a.current == nil && (scope != scopePush || !mayStillPush(a.periods, now)) {
			writeError(w, http.StatusForbidden, "farm_access_expired", "Your access to this farm has ended")
			return
		}
		if !a.allowed(scope) {
			writeError(w, http.StatusForbidden, "forbidden", "You don't have permission to do this on this farm")
			return
		}
		if err := h(w, r, a); err != nil {
			s.fail(w, r, err)
		}
	}
}

// pushGrace is how long after their access ends a member may still send what they recorded
// while they had it (a vet's notes synced after the visit). Past it, an old period can't be
// used to add backdated events any more.
const pushGrace = 30 * 24 * time.Hour

// mayStillPush reports whether a member with no period active now may push: a period has
// ended less than pushGrace ago, or one hasn't started yet (its events are then refused one by one).
func mayStillPush(periods []store.Membership, now time.Time) bool {
	return slices.ContainsFunc(periods, func(m store.Membership) bool {
		if m.RevokedAt != nil {
			return false
		}
		if m.ValidFrom != nil && now.Before(*m.ValidFrom) {
			return true
		}
		return m.ValidUntil != nil && now.Before(m.ValidUntil.Add(pushGrace))
	})
}

func (a access) can(scope string) bool { return slices.Contains(a.scopes, scope) }

func (a access) allowed(scope string) bool {
	switch scope {
	case "", scopePush:
		return true
	case scopeAnyWrite:
		return slices.ContainsFunc(a.scopes, func(s string) bool { return strings.HasSuffix(s, ".write") })
	}
	return a.can(scope)
}

// --- Health and info --------------------------------------------------------------

func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if err := s.store.Ping(ctx); err != nil {
		writeError(w, http.StatusServiceUnavailable, "unavailable", "The database is unreachable")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) info(w http.ResponseWriter, r *http.Request) {
	signIn := []string{}
	if s.mailer.Enabled() {
		signIn = append(signIn, "email_code")
	}
	if s.webauthn != nil {
		signIn = append(signIn, "passkey")
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"version": Version, "signup": s.cfg.Signup, "sign_in": signIn, "removed_farm_days": s.cfg.RemovedFarmDays,
		"passkey_android": s.webauthn != nil && len(s.cfg.AndroidCertSHA256) > 0,
	})
}

// --- Client address ---------------------------------------------------------------

// clientIP is the caller's address: the socket's, or behind a trusted proxy the one it saw.
// Always a parsed address (never header text), as rate limits and logs key on it.
func (s *Server) clientIP(r *http.Request) string {
	if s.cfg.TrustProxy {
		// The last entry, across every X-Forwarded-For line, is the one our proxy added; earlier
		// ones come from the client. Some proxies add a port.
		if vals := r.Header.Values("X-Forwarded-For"); len(vals) > 0 {
			last := vals[len(vals)-1]
			last = strings.TrimSpace(last[strings.LastIndex(last, ",")+1:])
			if host, _, err := net.SplitHostPort(last); err == nil {
				last = host
			}
			if a, err := netip.ParseAddr(last); err == nil {
				return a.Unmap().String()
			}
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	if a, err := netip.ParseAddr(host); err == nil {
		return a.Unmap().String()
	}
	return host
}
