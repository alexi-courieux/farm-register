// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	netmail "net/mail"
	"strings"
	"time"

	"github.com/google/uuid"

	apitypes "github.com/alexi-courieux/farm-register/server/internal/api/generated"
	"github.com/alexi-courieux/farm-register/server/internal/mail"
	"github.com/alexi-courieux/farm-register/server/internal/store"
)

const (
	codeTTL         = 15 * time.Minute
	codeMaxAttempts = 5
	// codesPerEmail is how many codes one address can get per codeTTL.
	codesPerEmail = 5
)

// newToken returns a random token with a readable prefix, and the hash the database keeps.
func newToken(prefix string) (token string, hash []byte) {
	b := make([]byte, 32)
	_, _ = rand.Read(b)
	token = prefix + base64.RawURLEncoding.EncodeToString(b)
	h := sha256.Sum256([]byte(token))
	return token, h[:]
}

func hashToken(token string) []byte {
	h := sha256.Sum256([]byte(token))
	return h[:]
}

func newCode() string {
	n, _ := rand.Int(rand.Reader, big.NewInt(100_000_000))
	return fmt.Sprintf("%08d", n.Int64())
}

func codeHash(loginID uuid.UUID, code string) []byte {
	h := sha256.Sum256(append(loginID[:], []byte(code)...))
	return h[:]
}

// normalizeEmail lower-cases an address and checks it is a plain address (no name, no line breaks).
func normalizeEmail(raw string) (string, bool) {
	e := strings.ToLower(strings.TrimSpace(raw))
	if e == "" || len(e) > 254 || strings.ContainsAny(e, " \r\n\t<>\"") {
		return "", false
	}
	a, err := netmail.ParseAddress(e)
	if err != nil || a.Address != e || !strings.Contains(e[strings.LastIndex(e, "@")+1:], ".") {
		return "", false
	}
	return e, true
}

// maySignUp reports whether a new account may be created for this address.
func (s *Server) maySignUp(r *http.Request, q store.Q, email string, invitationToken *string) (bool, error) {
	if s.cfg.Signup == "open" {
		return true, nil
	}
	n, err := q.CountUsers(r.Context())
	if err != nil {
		return false, err
	}
	if n == 0 {
		// The very first account of a new server: its administrator, FARM_ADMIN_EMAIL if set.
		return s.cfg.AdminEmail == "" || s.cfg.AdminEmail == email, nil
	}
	now := s.now()
	if invitationToken != nil && *invitationToken != "" {
		inv, err := q.InvitationByToken(r.Context(), hashToken(*invitationToken))
		if err == nil && inv.Pending(now) && (inv.Email == nil || *inv.Email == email) {
			return true, nil
		}
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			return false, err
		}
	}
	return q.HasPendingInvitation(r.Context(), email, now)
}

func (s *Server) emailStart(w http.ResponseWriter, r *http.Request) {
	if !s.limiter.allow("start:"+s.clientIP(r), s.now()) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many requests; try again later")
		return
	}
	var req apitypes.EmailStartRequest
	if err := decodeJSON(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	email, ok := normalizeEmail(req.Email)
	if !ok {
		writeError(w, http.StatusBadRequest, "invalid_email", "This doesn't look like an email address")
		return
	}
	if !s.mailer.Enabled() {
		writeError(w, http.StatusServiceUnavailable, "mail_not_configured", "This server can't send email, so it can't send sign-in codes")
		return
	}
	now := s.now()
	// Counts requests, whether or not a code goes out, so the answer doesn't tell who has an account.
	if !s.limiter.allowN("email:"+email, codesPerEmail, now) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many codes asked for this address; wait a few minutes")
		return
	}
	loginID := uuid.Must(uuid.NewV7())
	code := newCode()
	send := false
	err := s.store.Tx(r.Context(), func(q store.Q) error {
		_, err := q.UserByEmail(r.Context(), email)
		switch {
		case err == nil:
			send = true
		case errors.Is(err, store.ErrNotFound):
			if send, err = s.maySignUp(r, q, email, req.Invitation); err != nil {
				return err
			}
		default:
			return err
		}
		if !send {
			return nil
		}
		if err := q.DeleteExpiredLoginCodes(r.Context(), now.Add(-24*time.Hour)); err != nil {
			return err
		}
		return q.CreateLoginCodeWithID(r.Context(), loginID, email, codeHash(loginID, code), now.Add(codeTTL))
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if send {
		language := ""
		if req.Language != nil {
			language = string(*req.Language)
		}
		// In the background: how long sending takes, or whether it fails, mustn't show who has an account.
		msg := mail.SignInCode(email, language, code)
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
			defer cancel()
			if err := s.mailer.Send(ctx, msg); err != nil {
				s.log.Error("sending a sign-in code failed", "login", loginID, "err", err)
			}
		}()
	}
	// The same answer whether or not a code went out: it doesn't tell who has an account.
	writeJSON(w, http.StatusAccepted, apitypes.EmailStartResponse{LoginId: loginID})
}

func (s *Server) emailVerify(w http.ResponseWriter, r *http.Request) {
	if !s.limiter.allow("verify:"+s.clientIP(r), s.now()) {
		writeError(w, http.StatusTooManyRequests, "rate_limited", "Too many requests; try again later")
		return
	}
	var req apitypes.EmailVerifyRequest
	if err := decodeJSON(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	dev := req.Device
	if strings.TrimSpace(dev.Id) == "" || len(dev.Id) > 100 || len(str(dev.Name)) > 100 || len(str(dev.Platform)) > 50 {
		writeError(w, http.StatusBadRequest, "invalid_request", "device.id is required (at most 100 characters)")
		return
	}
	displayName := strings.TrimSpace(str(req.DisplayName))
	if len(displayName) > 100 {
		writeError(w, http.StatusBadRequest, "invalid_request", "display_name is too long")
		return
	}
	now := s.now()
	var wrongCode bool
	var sess apitypes.Session
	err := s.store.Tx(r.Context(), func(q store.Q) error {
		c, err := q.LoginCodeForUpdate(r.Context(), req.LoginId)
		if errors.Is(err, store.ErrNotFound) {
			return errorf(http.StatusBadRequest, "invalid_code", "This code is wrong or has expired; ask for a new one")
		}
		if err != nil {
			return err
		}
		if c.UsedAt != nil || now.After(c.ExpiresAt) || c.Attempts >= codeMaxAttempts {
			return errorf(http.StatusBadRequest, "invalid_code", "This code is wrong or has expired; ask for a new one")
		}
		code := strings.ReplaceAll(strings.TrimSpace(req.Code), " ", "")
		if subtle.ConstantTimeCompare(codeHash(c.ID, code), c.CodeHash) != 1 {
			wrongCode = true
			// Committed (the handler returns nil), so wrong tries count.
			return q.CountLoginAttempt(r.Context(), c.ID)
		}
		if err := q.UseLoginCode(r.Context(), c.ID); err != nil {
			return err
		}
		user, err := q.UserByEmail(r.Context(), c.Email)
		if errors.Is(err, store.ErrNotFound) {
			ok, err := s.maySignUp(r, q, c.Email, req.Invitation)
			if err != nil {
				return err
			}
			if !ok {
				return errorf(http.StatusForbidden, "signup_closed", "This server only accepts invited people; ask the farm for an invitation")
			}
			user, err = q.CreateUser(r.Context(), c.Email, displayName)
			if err != nil {
				return err
			}
		} else if err != nil {
			return err
		}
		token, hash := newToken("frt_")
		device, err := q.CreateDevice(r.Context(), user.ID, strings.TrimSpace(dev.Id), str(dev.Name), str(dev.Platform), hash)
		if err != nil {
			return err
		}
		sess = apitypes.Session{Token: token, User: toUser(user), Device: toDevice(device)}
		return nil
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if wrongCode {
		writeError(w, http.StatusBadRequest, "invalid_code", "This code is wrong or has expired; ask for a new one")
		return
	}
	writeJSON(w, http.StatusOK, sess)
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request, sess session) {
	err := s.store.Tx(r.Context(), func(q store.Q) error { return q.RevokeDevice(r.Context(), sess.user.ID, sess.device.ID) })
	if err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) getMe(w http.ResponseWriter, r *http.Request, sess session) {
	var farms []store.FarmOf
	err := s.store.Tx(r.Context(), func(q store.Q) error {
		var err error
		farms, err = q.FarmsOf(r.Context(), sess.user.ID, s.now())
		return err
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	me := apitypes.Me{User: toUser(sess.user), Farms: []apitypes.FarmAccess{}}
	for _, f := range farms {
		me.Farms = append(me.Farms, s.toFarmAccess(f.Farm, f.Membership))
	}
	writeJSON(w, http.StatusOK, me)
}

func (s *Server) patchMe(w http.ResponseWriter, r *http.Request, sess session) {
	var req apitypes.UpdateMeRequest
	if err := decodeJSON(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	name := strings.TrimSpace(req.DisplayName)
	if len(name) > 100 {
		writeError(w, http.StatusBadRequest, "invalid_request", "display_name is too long")
		return
	}
	err := s.store.Tx(r.Context(), func(q store.Q) error { return q.SetDisplayName(r.Context(), sess.user.ID, name) })
	if err != nil {
		s.fail(w, r, err)
		return
	}
	sess.user.DisplayName = name
	writeJSON(w, http.StatusOK, toUser(sess.user))
}

func (s *Server) myDevices(w http.ResponseWriter, r *http.Request, sess session) {
	var devices []store.Device
	err := s.store.Tx(r.Context(), func(q store.Q) error {
		var err error
		devices, err = q.DevicesOf(r.Context(), sess.user.ID)
		return err
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	out := make([]apitypes.Device, 0, len(devices))
	for _, d := range devices {
		out = append(out, toDevice(d))
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) revokeMyDevice(w http.ResponseWriter, r *http.Request, sess session) {
	id, err := pathUUID(r, "deviceId")
	if err == nil {
		err = s.store.Tx(r.Context(), func(q store.Q) error { return q.RevokeDevice(r.Context(), sess.user.ID, id) })
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func str(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}
