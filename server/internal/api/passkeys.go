// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/go-webauthn/webauthn/protocol"
	"github.com/go-webauthn/webauthn/webauthn"
	"github.com/google/uuid"

	apitypes "github.com/alexi-courieux/farm-register/server/internal/api/generated"
	"github.com/alexi-courieux/farm-register/server/internal/config"
	"github.com/alexi-courieux/farm-register/server/internal/mail"
	"github.com/alexi-courieux/farm-register/server/internal/store"
)

// Passkeys (ADR 0015). They sign in an existing person, never create an account, and end in the
// same device token as the emailed code. The relying party is this server: its id is the host of
// FARM_PUBLIC_URL, so each self-hosted server has its own passkeys.
//
// A device token alone never adds a passkey: that takes a step-up (a fresh emailed code, or one
// of the person's passkeys), so a stolen phone can't leave itself a way back in. The person is
// emailed whenever a passkey is added or removed, and signing a device out remotely removes the
// passkeys added from it.

const (
	// AndroidPackage is the official app, whose passkeys this server accepts (assetlinks.json).
	AndroidPackage       = "com.alexicourieux.farmregister.app"
	challengeTTL         = 5 * time.Minute
	maxPasskeys          = 20
	passkeyPurposeIn     = "sign_in"
	passkeyPurposeAdd    = "register"
	passkeyPurposeStepUp = "step_up"
)

var errInvalidPasskey = errorf(http.StatusBadRequest, "invalid_passkey", "This passkey couldn't be checked; try again")

// newWebAuthn sets up passkeys for this server, or returns nil when they can't work here: no
// FARM_PUBLIC_URL, or plain http on a host other than localhost (browsers refuse passkeys there).
func newWebAuthn(cfg config.Config) (*webauthn.WebAuthn, error) {
	if cfg.PublicURL == "" {
		return nil, nil
	}
	u, err := url.Parse(cfg.PublicURL)
	if err != nil || u.Host == "" {
		return nil, nil
	}
	if u.Scheme != "https" && u.Hostname() != "localhost" {
		return nil, nil
	}
	origins := append([]string{strings.ToLower(u.Scheme + "://" + u.Host)}, cfg.WebAuthnOrigins...)
	var opaque []string
	for _, fp := range cfg.AndroidCertSHA256 {
		opaque = append(opaque, "android:apk-key-hash:"+base64.RawURLEncoding.EncodeToString(fp))
	}
	return webauthn.New(&webauthn.Config{
		RPID:                  u.Hostname(),
		RPDisplayName:         "Farm Register",
		RPOrigins:             origins,
		RPOpaqueOrigins:       opaque,
		AttestationPreference: protocol.PreferNoAttestation,
		AuthenticatorSelection: protocol.AuthenticatorSelection{
			ResidentKey:        protocol.ResidentKeyRequirementRequired,
			RequireResidentKey: protocol.ResidentKeyRequired(),
			UserVerification:   protocol.VerificationRequired,
		},
	})
}

// passkeyUser is a person as go-webauthn sees them. The user handle is their account id.
type passkeyUser struct {
	user  store.User
	keys  []store.Passkey
	creds []webauthn.Credential
}

func (p *passkeyUser) WebAuthnID() []byte                         { return p.user.ID[:] }
func (p *passkeyUser) WebAuthnName() string                       { return p.user.Email }
func (p *passkeyUser) WebAuthnCredentials() []webauthn.Credential { return p.creds }
func (p *passkeyUser) WebAuthnDisplayName() string {
	if p.user.DisplayName != "" {
		return p.user.DisplayName
	}
	return p.user.Email
}

// passkeyFor finds the stored passkey of a credential the ceremony checked.
func (p *passkeyUser) passkeyFor(credentialID []byte) (store.Passkey, bool) {
	for _, k := range p.keys {
		if bytes.Equal(k.CredentialID, credentialID) {
			return k, true
		}
	}
	return store.Passkey{}, false
}

func addPasskeys(p *passkeyUser, keys []store.Passkey) error {
	for _, k := range keys {
		var c webauthn.Credential
		if err := json.Unmarshal(k.Credential, &c); err != nil {
			return fmt.Errorf("passkey %s: %w", k.ID, err)
		}
		p.keys = append(p.keys, k)
		p.creds = append(p.creds, c)
	}
	return nil
}

// loadPasskeyUser reads a person's passkeys; lock: and locks them, when a ceremony will update one.
func loadPasskeyUser(ctx context.Context, q store.Q, user store.User, lock bool) (*passkeyUser, error) {
	read := q.PasskeysOf
	if lock {
		read = q.PasskeysOfForUpdate
	}
	keys, err := read(ctx, user.ID)
	if err != nil {
		return nil, err
	}
	p := &passkeyUser{user: user}
	return p, addPasskeys(p, keys)
}

func (s *Server) passkeysOff(w http.ResponseWriter) bool {
	if s.webauthn == nil {
		writeError(w, http.StatusServiceUnavailable, "passkeys_unavailable", "This server doesn't offer passkeys")
		return true
	}
	return false
}

// saveChallenge keeps a ceremony's session until its answer comes back. Spent challenges go first,
// and a person keeps at most one of each purpose, so the table stays small.
func (s *Server) saveChallenge(ctx context.Context, q store.Q, userID *uuid.UUID, purpose string, session *webauthn.SessionData, options any) (apitypes.PasskeyChallenge, error) {
	now := s.now()
	if err := q.DeleteSpentWebAuthnChallenges(ctx, userID, purpose, now); err != nil {
		return apitypes.PasskeyChallenge{}, err
	}
	raw, err := json.Marshal(session)
	if err != nil {
		return apitypes.PasskeyChallenge{}, err
	}
	id, err := q.CreateWebAuthnChallenge(ctx, userID, purpose, raw, now.Add(challengeTTL))
	if err != nil {
		return apitypes.PasskeyChallenge{}, err
	}
	var opts map[string]any
	b, err := json.Marshal(options)
	if err != nil {
		return apitypes.PasskeyChallenge{}, err
	}
	if err := json.Unmarshal(b, &opts); err != nil {
		return apitypes.PasskeyChallenge{}, err
	}
	return apitypes.PasskeyChallenge{ChallengeId: id, Options: opts}, nil
}

// useChallenge takes a ceremony's session, once. An unknown, used or expired one is invalid_passkey.
func (s *Server) useChallenge(ctx context.Context, q store.Q, id uuid.UUID, purpose string) (store.WebAuthnChallenge, webauthn.SessionData, error) {
	var session webauthn.SessionData
	c, err := q.UseWebAuthnChallenge(ctx, id, purpose, s.now())
	if errors.Is(err, store.ErrNotFound) {
		return c, session, errInvalidPasskey
	}
	if err != nil {
		return c, session, err
	}
	return c, session, json.Unmarshal(c.Session, &session)
}

func credentialBytes(c *apitypes.WebAuthnResponse) []byte {
	if c == nil {
		return nil
	}
	b, _ := json.Marshal(c)
	return b
}

// passkeyStart begins a sign-in with whichever passkey the person picks (discoverable).
func (s *Server) passkeyStart(w http.ResponseWriter, r *http.Request) {
	if s.limited(w, r, s.lim(codeStarts), limitKey(s.clientIP(r)), "passkey_start", msgSlowDown) || s.passkeysOff(w) {
		return
	}
	assertion, session, err := s.webauthn.BeginDiscoverableLogin(webauthn.WithUserVerification(protocol.VerificationRequired))
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var out apitypes.PasskeyChallenge
	err = s.store.Tx(r.Context(), func(q store.Q) error {
		out, err = s.saveChallenge(r.Context(), q, nil, passkeyPurposeIn, session, assertion)
		return err
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// passkeyVerify checks the passkey's answer and signs its person in on this device.
func (s *Server) passkeyVerify(w http.ResponseWriter, r *http.Request) {
	if s.limited(w, r, s.lim(codeVerifies), limitKey(s.clientIP(r)), "passkey_verify", msgSlowDown) || s.passkeysOff(w) {
		return
	}
	var req apitypes.PasskeyVerifyRequest
	if err := decodeJSON(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	if err := checkDeviceInfo(req.Device); err != nil {
		s.fail(w, r, err)
		return
	}
	var refused bool
	var sess apitypes.Session
	err := s.store.Tx(r.Context(), func(q store.Q) error {
		// The challenge is used up first: whatever the answer, it can't be tried again.
		_, session, err := s.useChallenge(r.Context(), q, req.ChallengeId, passkeyPurposeIn)
		if err != nil {
			return err
		}
		parsed, err := protocol.ParseCredentialRequestResponseBytes(credentialBytes(&req.Credential))
		if err != nil {
			refused = true
			return nil
		}
		var who *passkeyUser
		lookup := func(rawID, userHandle []byte) (webauthn.User, error) {
			key, err := q.PasskeyByCredentialID(r.Context(), rawID)
			if err != nil {
				return nil, err
			}
			// The handle the authenticator kept must be the account the passkey was added to.
			if !bytes.Equal(userHandle, key.UserID[:]) {
				return nil, errors.New("user handle doesn't match the passkey")
			}
			user, err := q.UserByID(r.Context(), key.UserID)
			if err != nil {
				return nil, err
			}
			who = &passkeyUser{user: user}
			return who, addPasskeys(who, []store.Passkey{key})
		}
		cred, err := s.webauthn.ValidateDiscoverableLogin(lookup, session, parsed)
		if err != nil {
			s.logFor(r.Context()).Info("passkey sign-in refused", "err", err)
			refused = true
			return nil
		}
		if ok, err := s.passkeyUsed(r.Context(), q, who, cred); err != nil || !ok {
			refused = !ok
			return err
		}
		sess, err = s.newSession(r.Context(), q, who.user, req.Device)
		return err
	})
	if err == nil && refused {
		err = errInvalidPasskey
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, sess)
}

// passkeyUsed keeps the counter and flags a ceremony left. It refuses (false) a passkey whose
// counter went backwards: a copy of the authenticator may be in use.
func (s *Server) passkeyUsed(ctx context.Context, q store.Q, who *passkeyUser, cred *webauthn.Credential) (bool, error) {
	key, ok := who.passkeyFor(cred.ID)
	if !ok {
		return false, nil
	}
	if cred.Authenticator.CloneWarning {
		s.logFor(ctx).Warn("a passkey's signature counter went backwards; refused", "user_id", who.user.ID, "passkey_id", key.ID)
		return false, nil
	}
	raw, err := json.Marshal(cred)
	if err != nil {
		return false, err
	}
	return true, q.PasskeyUsed(ctx, key.ID, raw, s.now())
}

// stepUp is a proof that it's the signed-in person, not only their device: a fresh code emailed
// for codePurpose, or one of their passkeys (a /v1/me/passkeys/check challenge). The proof is
// used up either way; wrong: it doesn't hold (the caller must still commit, then refuse).
type stepUp struct {
	loginID     *uuid.UUID
	code        *string
	challengeID *uuid.UUID
	credential  *apitypes.WebAuthnResponse
}

var errCodeRequired = errorf(http.StatusForbidden, "code_required", "This needs a code sent to your email, or one of your passkeys")

func (s *Server) checkStepUp(ctx context.Context, q store.Q, user store.User, proof stepUp, codePurpose apitypes.EmailStartRequestPurpose) (wrong error, err error) {
	switch {
	case proof.challengeID != nil:
		ok, err := s.checkOwnPasskey(ctx, q, user, *proof.challengeID, proof.credential)
		if err != nil || ok {
			return nil, err
		}
		return errInvalidPasskey, nil
	case proof.loginID != nil && proof.code != nil:
		c, wrongCode, err := useLoginCode(ctx, q, *proof.loginID, *proof.code, codePurpose, s.now())
		if err != nil {
			return nil, err
		}
		if wrongCode || !strings.EqualFold(c.Email, user.Email) {
			return errorf(http.StatusBadRequest, "invalid_code", "This code is wrong or has expired; ask for a new one"), nil
		}
		return nil, nil
	}
	return nil, errCodeRequired
}

// checkOwnPasskey verifies the answer to a /v1/me/passkeys/check challenge for this person.
func (s *Server) checkOwnPasskey(ctx context.Context, q store.Q, user store.User, challengeID uuid.UUID, credential *apitypes.WebAuthnResponse) (bool, error) {
	if s.webauthn == nil {
		return false, nil
	}
	c, session, err := s.useChallenge(ctx, q, challengeID, passkeyPurposeStepUp)
	if errors.Is(err, errInvalidPasskey) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	if c.UserID == nil || *c.UserID != user.ID {
		return false, nil
	}
	parsed, err := protocol.ParseCredentialRequestResponseBytes(credentialBytes(credential))
	if err != nil {
		return false, nil
	}
	who, err := loadPasskeyUser(ctx, q, user, true)
	if err != nil {
		return false, err
	}
	cred, err := s.webauthn.ValidateLogin(who, session, parsed)
	if err != nil {
		s.logFor(ctx).Info("passkey check refused", "err", err)
		return false, nil
	}
	return s.passkeyUsed(ctx, q, who, cred)
}

// myPasskeyStart begins adding a passkey to the signed-in person's account, after a step-up.
func (s *Server) myPasskeyStart(w http.ResponseWriter, r *http.Request, sess session) {
	if s.limited(w, r, s.lim(codeVerifies), "user:"+sess.user.ID.String(), "passkey_add", msgSlowDown) || s.passkeysOff(w) {
		return
	}
	var req apitypes.StepUpRequest
	if err := decodeJSON(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	var wrong error
	var out apitypes.PasskeyChallenge
	err := s.store.Tx(r.Context(), func(q store.Q) error {
		var err error
		wrong, err = s.checkStepUp(r.Context(), q, sess.user, stepUp{req.LoginId, req.Code, req.ChallengeId, req.Credential}, apitypes.AddPasskey)
		if err != nil || wrong != nil {
			return err
		}
		who, err := loadPasskeyUser(r.Context(), q, sess.user, false)
		if err != nil {
			return err
		}
		if len(who.keys) >= maxPasskeys {
			return errTooManyPasskeys
		}
		exclude := make([]protocol.CredentialDescriptor, 0, len(who.creds))
		for _, c := range who.creds {
			exclude = append(exclude, c.Descriptor())
		}
		creation, session, err := s.webauthn.BeginRegistration(who,
			webauthn.WithResidentKeyRequirement(protocol.ResidentKeyRequirementRequired),
			webauthn.WithExclusions(exclude))
		if err != nil {
			return err
		}
		out, err = s.saveChallenge(r.Context(), q, &sess.user.ID, passkeyPurposeAdd, session, creation)
		return err
	})
	if err == nil {
		err = wrong
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

var errTooManyPasskeys = errorf(http.StatusConflict, "too_many_passkeys", fmt.Sprintf("An account can have at most %d passkeys; remove one first", maxPasskeys))

// myPasskeyCreate adds the passkey the person just made, and emails them about it.
func (s *Server) myPasskeyCreate(w http.ResponseWriter, r *http.Request, sess session) {
	if s.passkeysOff(w) {
		return
	}
	var req apitypes.PasskeyCreateRequest
	if err := decodeJSON(w, r, &req); err != nil {
		s.fail(w, r, err)
		return
	}
	name := strings.TrimSpace(str(req.Name))
	if len(name) > 100 {
		writeError(w, http.StatusBadRequest, "invalid_request", "name is too long")
		return
	}
	var refused error
	var key store.Passkey
	err := s.store.Tx(r.Context(), func(q store.Q) error {
		c, session, err := s.useChallenge(r.Context(), q, req.ChallengeId, passkeyPurposeAdd)
		if err != nil {
			return err
		}
		if c.UserID == nil || *c.UserID != sess.user.ID {
			refused = errInvalidPasskey
			return nil
		}
		parsed, err := protocol.ParseCredentialCreationResponseBytes(credentialBytes(&req.Credential))
		if err != nil {
			refused = errInvalidPasskey
			return nil
		}
		who, err := loadPasskeyUser(r.Context(), q, sess.user, true)
		if err != nil {
			return err
		}
		if len(who.keys) >= maxPasskeys {
			refused = errTooManyPasskeys
			return nil
		}
		cred, err := s.webauthn.CreateCredential(who, session, parsed)
		if err != nil {
			s.logFor(r.Context()).Info("passkey refused", "err", err)
			refused = errInvalidPasskey
			return nil
		}
		credJSON, err := json.Marshal(cred)
		if err != nil {
			return err
		}
		key, err = q.CreatePasskey(r.Context(), sess.user.ID, sess.device.ID, cred.ID, credJSON, name)
		if errors.Is(err, store.ErrConflict) {
			refused = errorf(http.StatusConflict, "passkey_exists", "This passkey is already added")
			return nil
		}
		return err
	})
	if err == nil {
		err = refused
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.logFor(r.Context()).Info("passkey added", "user_id", sess.user.ID, "passkey_id", key.ID)
	s.mailPasskeyChange(r, sess, req.Language, true, key)
	writeJSON(w, http.StatusCreated, toPasskey(key))
}

// mailPasskeyChange tells the person a passkey was added or removed, in the background.
func (s *Server) mailPasskeyChange(r *http.Request, sess session, language *apitypes.PasskeyCreateRequestLanguage, added bool, key store.Passkey) {
	l := ""
	if language != nil {
		l = string(*language)
	}
	name := key.Name
	if name == "" {
		name = key.CreatedAt.Format("2006-01-02")
	}
	msg := mail.PasskeyChanged(sess.user.Email, l, added, name, deviceLabel(sess.device))
	log := s.logFor(r.Context())
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
		defer cancel()
		if err := s.mailer.Send(ctx, msg); err != nil {
			log.Error("sending a passkey notice failed", "passkey_id", key.ID, "err", err)
		}
	}()
}

func (s *Server) myPasskeys(w http.ResponseWriter, r *http.Request, sess session) {
	var keys []store.Passkey
	err := s.store.Tx(r.Context(), func(q store.Q) error {
		var err error
		keys, err = q.PasskeysOf(r.Context(), sess.user.ID)
		return err
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	out := make([]apitypes.Passkey, 0, len(keys))
	for _, k := range keys {
		out = append(out, toPasskey(k))
	}
	writeJSON(w, http.StatusOK, out)
}

// myPasskeyDelete removes a passkey. No step-up: the emailed code always still signs in, and the
// person is emailed, so a stolen phone can't do lasting harm with it (ADR 0015).
func (s *Server) myPasskeyDelete(w http.ResponseWriter, r *http.Request, sess session) {
	id, err := pathUUID(r, "passkeyId")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	var key store.Passkey
	err = s.store.Tx(r.Context(), func(q store.Q) error {
		var err error
		key, err = q.DeletePasskey(r.Context(), sess.user.ID, id)
		return err
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.logFor(r.Context()).Info("passkey removed", "user_id", sess.user.ID, "passkey_id", id)
	var language *apitypes.PasskeyCreateRequestLanguage
	if l := apitypes.PasskeyCreateRequestLanguage(r.URL.Query().Get("language")); l == "fr" || l == "en" {
		language = &l
	}
	s.mailPasskeyChange(r, sess, language, false, key)
	w.WriteHeader(http.StatusNoContent)
}

// myPasskeyCheck begins confirming it's this person, with one of their own passkeys (to add
// another passkey, or sign one of their devices out).
func (s *Server) myPasskeyCheck(w http.ResponseWriter, r *http.Request, sess session) {
	if s.limited(w, r, s.lim(codeStarts), "user:"+sess.user.ID.String(), "passkey_check", msgSlowDown) || s.passkeysOff(w) {
		return
	}
	var out apitypes.PasskeyChallenge
	err := s.store.Tx(r.Context(), func(q store.Q) error {
		who, err := loadPasskeyUser(r.Context(), q, sess.user, false)
		if err != nil {
			return err
		}
		if len(who.creds) == 0 {
			return errorf(http.StatusNotFound, "no_passkey", "This account has no passkey")
		}
		assertion, session, err := s.webauthn.BeginLogin(who, webauthn.WithUserVerification(protocol.VerificationRequired))
		if err != nil {
			return err
		}
		out, err = s.saveChallenge(r.Context(), q, &sess.user.ID, passkeyPurposeStepUp, session, assertion)
		return err
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// assetLinks lets the official Android app use this server's passkeys (Digital Asset Links).
func (s *Server) assetLinks(w http.ResponseWriter, r *http.Request) {
	if len(s.cfg.AndroidCertSHA256) == 0 {
		writeError(w, http.StatusNotFound, "not_found", "Not found")
		return
	}
	fps := make([]string, 0, len(s.cfg.AndroidCertSHA256))
	for _, fp := range s.cfg.AndroidCertSHA256 {
		hexed := strings.ToUpper(fmt.Sprintf("%x", fp))
		parts := make([]string, 0, len(fp))
		for i := 0; i < len(hexed); i += 2 {
			parts = append(parts, hexed[i:i+2])
		}
		fps = append(fps, strings.Join(parts, ":"))
	}
	w.Header().Set("Cache-Control", "public, max-age=3600")
	writeJSON(w, http.StatusOK, []map[string]any{{
		"relation": []string{"delegate_permission/common.get_login_creds"},
		"target": map[string]any{
			"namespace":                "android_app",
			"package_name":             AndroidPackage,
			"sha256_cert_fingerprints": fps,
		},
	}})
}

func toPasskey(k store.Passkey) apitypes.Passkey {
	return apitypes.Passkey{Id: k.ID, Name: k.Name, CreatedAt: k.CreatedAt, LastUsedAt: k.LastUsedAt}
}
