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
	"github.com/alexi-courieux/farm-register/server/internal/store"
)

// Passkeys (ADR 0015). They sign in an existing person, never create an account, and end in the
// same device token as the emailed code. The relying party is this server: its id is the host of
// FARM_PUBLIC_URL, so each self-hosted server has its own passkeys.

const (
	// AndroidPackage is the official app, whose passkeys this server accepts (assetlinks.json).
	AndroidPackage    = "com.alexicourieux.farmregister.app"
	challengeTTL      = 5 * time.Minute
	maxPasskeys       = 20
	passkeyPurposeIn  = "sign_in"
	passkeyPurposeAdd = "register"
	passkeyPurposeOut = "sign_out_device"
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
	origins := append([]string{u.Scheme + "://" + u.Host}, cfg.WebAuthnOrigins...)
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

func loadPasskeyUser(ctx context.Context, q store.Q, user store.User) (*passkeyUser, error) {
	keys, err := q.PasskeysOf(ctx, user.ID)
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

// saveChallenge keeps a ceremony's session until its answer comes back.
func (s *Server) saveChallenge(ctx context.Context, q store.Q, userID *uuid.UUID, purpose string, session *webauthn.SessionData, options any) (apitypes.PasskeyChallenge, error) {
	now := s.now()
	if err := q.DeleteExpiredWebAuthnChallenges(ctx, now.Add(-time.Hour)); err != nil {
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

func credentialBytes(c *apitypes.WebAuthnResponse) ([]byte, error) {
	if c == nil {
		return nil, errInvalidPasskey
	}
	return json.Marshal(c)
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
	raw, err := credentialBytes(&req.Credential)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	parsed, err := protocol.ParseCredentialRequestResponseBytes(raw)
	if err != nil {
		s.fail(w, r, errInvalidPasskey)
		return
	}
	var refused error
	var sess apitypes.Session
	err = s.store.Tx(r.Context(), func(q store.Q) error {
		_, session, err := s.useChallenge(r.Context(), q, req.ChallengeId, passkeyPurposeIn)
		if err != nil {
			return err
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
			// The challenge stays used: commit, then answer invalid_passkey.
			s.logFor(r.Context()).Info("passkey sign-in refused", "err", err)
			refused = errInvalidPasskey
			return nil
		}
		if err := s.passkeyUsed(r.Context(), q, who, cred); err != nil {
			if errors.Is(err, errInvalidPasskey) {
				refused = err
				return nil
			}
			return err
		}
		sess, err = s.newSession(r.Context(), q, who.user, req.Device)
		return err
	})
	if err == nil {
		err = refused
	}
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, sess)
}

// passkeyUsed keeps the counter and flags a ceremony left, and refuses a passkey whose counter
// went backwards: a copy of the authenticator may be in use.
func (s *Server) passkeyUsed(ctx context.Context, q store.Q, who *passkeyUser, cred *webauthn.Credential) error {
	key, ok := who.passkeyFor(cred.ID)
	if !ok {
		return errInvalidPasskey
	}
	if cred.Authenticator.CloneWarning {
		s.logFor(ctx).Warn("a passkey's signature counter went backwards; refused", "user_id", who.user.ID, "passkey_id", key.ID)
		return errInvalidPasskey
	}
	raw, err := json.Marshal(cred)
	if err != nil {
		return err
	}
	return q.PasskeyUsed(ctx, key.ID, raw, s.now())
}

// myPasskeyStart begins adding a passkey to the signed-in person's account.
func (s *Server) myPasskeyStart(w http.ResponseWriter, r *http.Request, sess session) {
	if s.passkeysOff(w) {
		return
	}
	var out apitypes.PasskeyChallenge
	err := s.store.Tx(r.Context(), func(q store.Q) error {
		who, err := loadPasskeyUser(r.Context(), q, sess.user)
		if err != nil {
			return err
		}
		if len(who.keys) >= maxPasskeys {
			return errorf(http.StatusConflict, "too_many_passkeys", fmt.Sprintf("An account can have at most %d passkeys; remove one first", maxPasskeys))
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
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// myPasskeyCreate adds the passkey the person just made.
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
	raw, err := credentialBytes(&req.Credential)
	if err != nil {
		s.fail(w, r, err)
		return
	}
	parsed, err := protocol.ParseCredentialCreationResponseBytes(raw)
	if err != nil {
		s.fail(w, r, errInvalidPasskey)
		return
	}
	var refused error
	var key store.Passkey
	err = s.store.Tx(r.Context(), func(q store.Q) error {
		c, session, err := s.useChallenge(r.Context(), q, req.ChallengeId, passkeyPurposeAdd)
		if err != nil {
			return err
		}
		if c.UserID == nil || *c.UserID != sess.user.ID {
			return errInvalidPasskey
		}
		who, err := loadPasskeyUser(r.Context(), q, sess.user)
		if err != nil {
			return err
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
		key, err = q.CreatePasskey(r.Context(), sess.user.ID, cred.ID, credJSON, name)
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
	writeJSON(w, http.StatusCreated, toPasskey(key))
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

func (s *Server) myPasskeyDelete(w http.ResponseWriter, r *http.Request, sess session) {
	id, err := pathUUID(r, "passkeyId")
	if err != nil {
		s.fail(w, r, err)
		return
	}
	err = s.store.Tx(r.Context(), func(q store.Q) error { return q.DeletePasskey(r.Context(), sess.user.ID, id) })
	if err != nil {
		s.fail(w, r, err)
		return
	}
	s.logFor(r.Context()).Info("passkey removed", "user_id", sess.user.ID, "passkey_id", id)
	w.WriteHeader(http.StatusNoContent)
}

// myPasskeyCheck begins confirming it's this person, with one of their own passkeys (to sign
// another of their devices out).
func (s *Server) myPasskeyCheck(w http.ResponseWriter, r *http.Request, sess session) {
	if s.passkeysOff(w) {
		return
	}
	var out apitypes.PasskeyChallenge
	err := s.store.Tx(r.Context(), func(q store.Q) error {
		who, err := loadPasskeyUser(r.Context(), q, sess.user)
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
		out, err = s.saveChallenge(r.Context(), q, &sess.user.ID, passkeyPurposeOut, session, assertion)
		return err
	})
	if err != nil {
		s.fail(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// checkOwnPasskey verifies the answer to a /v1/me/passkeys/check challenge for this person.
// refused: the answer is wrong, and the challenge is used up (the caller must commit).
func (s *Server) checkOwnPasskey(ctx context.Context, q store.Q, user store.User, challengeID uuid.UUID, credential *apitypes.WebAuthnResponse) (refused bool, err error) {
	if s.webauthn == nil {
		return false, errInvalidPasskey
	}
	raw, err := credentialBytes(credential)
	if err != nil {
		return false, err
	}
	parsed, err := protocol.ParseCredentialRequestResponseBytes(raw)
	if err != nil {
		return false, errInvalidPasskey
	}
	c, session, err := s.useChallenge(ctx, q, challengeID, passkeyPurposeOut)
	if err != nil {
		return false, err
	}
	if c.UserID == nil || *c.UserID != user.ID {
		return false, errInvalidPasskey
	}
	who, err := loadPasskeyUser(ctx, q, user)
	if err != nil {
		return false, err
	}
	cred, err := s.webauthn.ValidateLogin(who, session, parsed)
	if err != nil {
		s.logFor(ctx).Info("passkey check refused", "err", err)
		return true, nil
	}
	if err := s.passkeyUsed(ctx, q, who, cred); err != nil {
		if errors.Is(err, errInvalidPasskey) {
			return true, nil
		}
		return false, err
	}
	return false, nil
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
