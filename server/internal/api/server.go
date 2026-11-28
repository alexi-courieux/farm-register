// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Package api is the HTTP API described in schema/api/openapi.yaml (types in generated/).
package api

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"runtime/debug"
	"slices"
	"strings"
	"sync"
	"time"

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
	cfg     config.Config
	store   *store.Store
	mailer  mail.Mailer
	files   storage.Storage
	log     *slog.Logger
	now     func() time.Time
	core    *schema.Registry
	limiter *limiter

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
	// SignInLimit replaces the sign-in requests allowed per client address in 15 minutes (30),
	// for the end-to-end test server where every client is localhost.
	SignInLimit int
}

func New(o Options) (*Server, error) {
	core, err := schema.NewRegistry(nil)
	if err != nil {
		return nil, err
	}
	s := &Server{
		cfg: o.Config, store: o.Store, mailer: o.Mailer, files: o.Storage, log: o.Logger, core: core,
		limiter:    newLimiter(cmp.Or(o.SignInLimit, 30), 15*time.Minute),
		registries: map[[32]byte]*schema.Registry{},
	}
	clock := o.Now
	if clock == nil {
		clock = time.Now
	}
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
	mux.Handle("POST /v1/auth/logout", s.authed(s.logout))
	mux.Handle("GET /v1/me", s.authed(s.getMe))
	mux.Handle("PATCH /v1/me", s.authed(s.patchMe))
	mux.Handle("GET /v1/me/devices", s.authed(s.myDevices))
	mux.Handle("DELETE /v1/me/devices/{deviceId}", s.authed(s.revokeMyDevice))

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
	farm("GET /v1/farms/{farmId}/export.ndjson", "exports.run", s.exportEvents)
	farm("POST /v1/farms/{farmId}/import.ndjson", "farm.settings", s.importEvents)
	farm("GET /v1/farms/{farmId}/modules", "register.read", s.listModules)
	farm("PUT /v1/farms/{farmId}/modules/{moduleId}", "farm.settings", s.putModule)
	farm("PUT /v1/farms/{farmId}/attachments/{attachmentId}", scopeAnyWrite, s.putAttachment)
	farm("GET /v1/farms/{farmId}/attachments/{attachmentId}", "register.read", s.getAttachment)

	mux.HandleFunc("/v1/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, http.StatusNotFound, "not_found", "No such endpoint")
	})
	if web != nil {
		mux.Handle("/", web)
	}
	return s.recoverer(s.logRequests(cors(mux)))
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
	s.log.Error("request failed", "method", r.Method, "path", r.URL.Path, "err", err)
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

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(status int) {
	w.status = status
	w.ResponseWriter.WriteHeader(status)
}

func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

// logRequests logs method, route, status and duration. Never bodies: they hold personal data.
func (s *Server) logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/v1/") {
			next.ServeHTTP(w, r)
			return
		}
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w, status: http.StatusOK}
		next.ServeHTTP(sw, r)
		s.log.Info("request", "method", r.Method, "route", r.Pattern, "status", sw.status, "ms", time.Since(start).Milliseconds())
	})
}

func (s *Server) recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				if v == http.ErrAbortHandler {
					panic(v)
				}
				s.log.Error("panic", "method", r.Method, "path", r.URL.Path, "panic", v, "stack", string(debug.Stack()))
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
			// Same answer as for a farm that doesn't exist: don't reveal which farms do.
			writeError(w, http.StatusNotFound, "not_found", "Not found")
			return
		}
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
	writeJSON(w, http.StatusOK, map[string]any{"version": Version, "signup": s.cfg.Signup, "sign_in": signIn, "removed_farm_days": s.cfg.RemovedFarmDays})
}

// --- Rate limiting ---------------------------------------------------------------

// limiter counts requests per key in fixed windows (sign-in requests per client address).
type limiter struct {
	mu     sync.Mutex
	max    int
	window time.Duration
	counts map[string]*windowCount
}

type windowCount struct {
	start time.Time
	n     int
}

func newLimiter(max int, window time.Duration) *limiter {
	return &limiter{max: max, window: window, counts: map[string]*windowCount{}}
}

func (l *limiter) allow(key string, now time.Time) bool { return l.allowN(key, l.max, now) }

// allowN is allow with its own maximum for this key.
func (l *limiter) allowN(key string, max int, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.counts) > 100_000 {
		for k, c := range l.counts {
			if now.Sub(c.start) > l.window {
				delete(l.counts, k)
			}
		}
	}
	c, ok := l.counts[key]
	if !ok || now.Sub(c.start) > l.window {
		l.counts[key] = &windowCount{start: now, n: 1}
		return true
	}
	c.n++
	return c.n <= max
}

func (s *Server) clientIP(r *http.Request) string {
	if s.cfg.TrustProxy {
		if fwd := r.Header.Get("X-Forwarded-For"); fwd != "" {
			// The last entry is the one our proxy added; earlier ones come from the client.
			parts := strings.Split(fwd, ",")
			return strings.TrimSpace(parts[len(parts)-1])
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}
