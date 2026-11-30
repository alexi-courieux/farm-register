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
	"slices"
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
	if s.limited(w, r, s.lim(codeStarts), limitKey(s.clientIP(r)), "code_start", msgSlowDown) {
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
	purpose := apitypes.SignIn
	if req.Purpose != nil {
		purpose = *req.Purpose
	}
	if !purpose.Valid() {
		writeError(w, http.StatusBadRequest, "invalid_request", "purpose must be sign_in or sign_out_device")
		return
	}
	now := s.now()
	// Counts requests, whether or not a code goes out, so the answer doesn't tell who has an account.
	// Per address and email: someone else asking codes for this email can't block its owner.
	// The looser cap per email alone bounds how many codes a mailbox can be sent.
	if s.limited(w, r, s.lim(codeEmails), email+"|"+limitKey(s.clientIP(r)), "code_email", "Too many codes asked for this address; wait a few minutes") ||
		s.limited(w, r, s.lim(codeMailbox), email, "code_mailbox", "Too many codes asked for this address; wait a few minutes") {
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
		case errors.Is(err, store.ErrNotFound) && purpose == apitypes.SignIn:
			if send, err = s.maySignUp(r, q, email, req.Invitation); err != nil {
				return err
			}
		case errors.Is(err, store.ErrNotFound):
			// No account: there is no device to sign out.
		default:
			return err
		}
		if !send {
			return nil
		}
		if err := q.DeleteExpiredLoginCodes(r.Context(), now.Add(-24*time.Hour)); err != nil {
			return err
		}
		return q.CreateLoginCodeWithID(r.Context(), loginID, email, string(purpose), codeHash(loginID, code), now.Add(codeTTL))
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
		if purpose == apitypes.SignOutDevice {
			msg = mail.DeviceSignOutCode(email, language, code)
		}
		log := s.logFor(r.Context())
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
			defer cancel()
			if err := s.mailer.Send(ctx, msg); err != nil {
				log.Error("sending a sign-in code failed", "login_id", loginID, "err", err)
			}
		}()
	}
	// The same answer whether or not a code went out: it doesn't tell who has an account.
	writeJSON(w, http.StatusAccepted, apitypes.EmailStartResponse{LoginId: loginID})
}

func (s *Server) emailVerify(w http.ResponseWriter, r *http.Request) {
	if s.limited(w, r, s.lim(codeVerifies), limitKey(s.clientIP(r)), "code_verify", msgSlowDown) {
		return
	}
	var req apitypes.EmailVerifyRequest
	if err := decodeJSON(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	if err := checkDeviceInfo(req.Device); err != nil {
		s.fail(w, r, err)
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
		c, wrong, err := useLoginCode(r.Context(), q, req.LoginId, req.Code, apitypes.SignIn, now)
		if err != nil || wrong {
			wrongCode = wrong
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
		sess, err = s.newSession(r.Context(), q, user, req.Device)
		return err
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

func checkDeviceInfo(dev apitypes.DeviceInfo) error {
	if strings.TrimSpace(dev.Id) == "" || len(dev.Id) > 100 || len(str(dev.Name)) > 100 || len(str(dev.Platform)) > 50 {
		return errorf(http.StatusBadRequest, "invalid_request", "device.id is required (at most 100 characters)")
	}
	return nil
}

// newSession signs a person in on a device: every way of signing in ends here, with one device
// token (ADR 0009, ADR 0015).
func (s *Server) newSession(ctx context.Context, q store.Q, user store.User, dev apitypes.DeviceInfo) (apitypes.Session, error) {
	token, hash := newToken("frt_")
	device, err := q.CreateDevice(ctx, user.ID, strings.TrimSpace(dev.Id), str(dev.Name), str(dev.Platform), hash)
	if err != nil {
		return apitypes.Session{}, err
	}
	return apitypes.Session{Token: token, User: toUser(user), Device: toDevice(device)}, nil
}

// useLoginCode checks an emailed code and uses it up. wrong: the code doesn't match, and the
// try was counted (the caller must commit, so return nil). An unknown, used or expired code is
// an invalid_code error, and so is a code asked for another purpose (a sign-out code can't sign
// anyone in, and a sign-in code can't sign a device out).
func useLoginCode(ctx context.Context, q store.Q, loginID uuid.UUID, input string, purpose apitypes.EmailStartRequestPurpose, now time.Time) (store.LoginCode, bool, error) {
	invalid := errorf(http.StatusBadRequest, "invalid_code", "This code is wrong or has expired; ask for a new one")
	c, err := q.LoginCodeForUpdate(ctx, loginID)
	if errors.Is(err, store.ErrNotFound) {
		return c, false, invalid
	}
	if err != nil {
		return c, false, err
	}
	if c.UsedAt != nil || now.After(c.ExpiresAt) || c.Attempts >= codeMaxAttempts || c.Purpose != string(purpose) {
		return c, false, invalid
	}
	code := strings.ReplaceAll(strings.TrimSpace(input), " ", "")
	if subtle.ConstantTimeCompare(codeHash(c.ID, code), c.CodeHash) != 1 {
		return c, true, q.CountLoginAttempt(ctx, c.ID)
	}
	return c, false, q.UseLoginCode(ctx, c.ID)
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

// revokeMyDevice signs one of this person's devices out for good. This very device: the same as
// a logout. Another device (a lost phone): only with a fresh code emailed to this person, so a
// stolen phone can't shut its owner out of their other devices; that device then deletes the
// farms it held through this account (ADR 0010), and the person is emailed about it.
func (s *Server) revokeMyDevice(w http.ResponseWriter, r *http.Request, sess session) {
	id, err := pathUUID(r, "deviceId")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if id == sess.device.ID {
		s.logout(w, r, sess)
		return
	}
	if s.limited(w, r, s.lim(codeVerifies), limitKey(s.clientIP(r)), "code_verify", msgSlowDown) {
		return
	}
	var req apitypes.SignOutDeviceRequest
	if r.ContentLength == 0 {
		writeError(w, http.StatusForbidden, "code_required", "Signing out another device needs a code sent to your email")
		return
	}
	if err := decodeJSON(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	byPasskey := req.ChallengeId != nil
	if !byPasskey && (req.LoginId == nil || req.Code == nil) {
		writeError(w, http.StatusForbidden, "code_required", "Signing out another device needs a code sent to your email")
		return
	}
	var wrongCode, wrongPasskey bool
	var target store.Device
	err = s.store.Tx(r.Context(), func(q store.Q) error {
		if byPasskey {
			refused, err := s.checkOwnPasskey(r.Context(), q, sess.user, *req.ChallengeId, req.Credential)
			if err != nil || refused {
				wrongPasskey = refused
				return err
			}
		} else {
			c, wrong, err := useLoginCode(r.Context(), q, *req.LoginId, *req.Code, apitypes.SignOutDevice, s.now())
			if err != nil || wrong {
				wrongCode = wrong
				return err
			}
			if !strings.EqualFold(c.Email, sess.user.Email) {
				return errorf(http.StatusBadRequest, "invalid_code", "This code is wrong or has expired; ask for a new one")
			}
		}
		devices, err := q.DevicesOf(r.Context(), sess.user.ID)
		if err != nil {
			return err
		}
		i := slices.IndexFunc(devices, func(d store.Device) bool { return d.ID == id })
		if i < 0 {
			return store.ErrNotFound
		}
		target = devices[i]
		return q.SignOutDeviceRemotely(r.Context(), sess.user.ID, id)
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	if wrongCode {
		writeError(w, http.StatusBadRequest, "invalid_code", "This code is wrong or has expired; ask for a new one")
		return
	}
	if wrongPasskey {
		s.fail(w, r, errInvalidPasskey)
		return
	}
	language := ""
	if req.Language != nil {
		language = string(*req.Language)
	}
	msg := mail.DeviceSignedOut(sess.user.Email, language, deviceLabel(target), deviceLabel(sess.device))
	log := s.logFor(r.Context())
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
		defer cancel()
		if err := s.mailer.Send(ctx, msg); err != nil {
			log.Error("sending a device sign-out notice failed", "device_id", target.ID, "err", err)
		}
	}()
	w.WriteHeader(http.StatusNoContent)
}

func deviceLabel(d store.Device) string {
	switch {
	case d.Name != "":
		return d.Name
	case d.Platform != "":
		return d.Platform
	}
	return "?"
}

func str(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}
