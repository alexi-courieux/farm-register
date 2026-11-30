// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api_test

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/fxamacker/cbor/v2"
	"github.com/google/uuid"

	"github.com/alexi-courieux/farm-register/server/internal/config"
	"github.com/alexi-courieux/farm-register/server/internal/store/storetest"
)

// authenticator is a software passkey: what a phone or a browser does, minus the fingerprint.
type authenticator struct {
	t          *testing.T
	key        *ecdsa.PrivateKey
	credID     []byte
	userHandle []byte
	counter    uint32
	rpID       string
	origin     string
}

func newAuthenticator(t *testing.T) *authenticator {
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	id := make([]byte, 16)
	_, _ = rand.Read(id)
	return &authenticator{t: t, key: key, credID: id, rpID: "localhost", origin: "http://localhost"}
}

var b64 = base64.RawURLEncoding

func publicKeyOptions(t *testing.T, options any) map[string]any {
	t.Helper()
	pk, ok := options.(map[string]any)["publicKey"].(map[string]any)
	if !ok {
		t.Fatalf("no publicKey in options: %v", options)
	}
	return pk
}

func (a *authenticator) authData(attested bool) []byte {
	rp := sha256.Sum256([]byte(a.rpID))
	flags := byte(0x01 | 0x04) // user present, user verified
	if attested {
		flags |= 0x40
	}
	out := append([]byte{}, rp[:]...)
	out = append(out, flags)
	out = binary.BigEndian.AppendUint32(out, a.counter)
	if attested {
		out = append(out, make([]byte, 16)...) // AAGUID
		out = binary.BigEndian.AppendUint16(out, uint16(len(a.credID)))
		out = append(out, a.credID...)
		x := a.key.PublicKey.X.FillBytes(make([]byte, 32))
		y := a.key.PublicKey.Y.FillBytes(make([]byte, 32))
		cose, err := cbor.Marshal(map[int]any{1: 2, 3: -7, -1: 1, -2: x, -3: y})
		if err != nil {
			a.t.Fatal(err)
		}
		out = append(out, cose...)
	}
	return out
}

func (a *authenticator) clientData(kind string, pk map[string]any) []byte {
	b, _ := json.Marshal(map[string]any{"type": kind, "challenge": pk["challenge"], "origin": a.origin, "crossOrigin": false})
	return b
}

// create answers navigator.credentials.create().
func (a *authenticator) create(options any) map[string]any {
	pk := publicKeyOptions(a.t, options)
	handle, err := b64.DecodeString(pk["user"].(map[string]any)["id"].(string))
	if err != nil {
		a.t.Fatal(err)
	}
	a.userHandle = handle
	att, err := cbor.Marshal(map[string]any{"fmt": "none", "attStmt": map[string]any{}, "authData": a.authData(true)})
	if err != nil {
		a.t.Fatal(err)
	}
	return map[string]any{
		"id": b64.EncodeToString(a.credID), "rawId": b64.EncodeToString(a.credID), "type": "public-key",
		"response": map[string]any{
			"clientDataJSON":    b64.EncodeToString(a.clientData("webauthn.create", pk)),
			"attestationObject": b64.EncodeToString(att),
			"transports":        []string{"internal"},
		},
		"clientExtensionResults": map[string]any{},
	}
}

// get answers navigator.credentials.get().
func (a *authenticator) get(options any) map[string]any {
	pk := publicKeyOptions(a.t, options)
	a.counter++
	auth := a.authData(false)
	cd := a.clientData("webauthn.get", pk)
	cdHash := sha256.Sum256(cd)
	digest := sha256.Sum256(append(append([]byte{}, auth...), cdHash[:]...))
	sig, err := ecdsa.SignASN1(rand.Reader, a.key, digest[:])
	if err != nil {
		a.t.Fatal(err)
	}
	return map[string]any{
		"id": b64.EncodeToString(a.credID), "rawId": b64.EncodeToString(a.credID), "type": "public-key",
		"response": map[string]any{
			"clientDataJSON":    b64.EncodeToString(cd),
			"authenticatorData": b64.EncodeToString(auth),
			"signature":         b64.EncodeToString(sig),
			"userHandle":        b64.EncodeToString(a.userHandle),
		},
		"clientExtensionResults": map[string]any{},
	}
}

func newPasskeyHarness(t *testing.T, cfg config.Config) *harness {
	t.Helper()
	cfg.Signup = "open"
	cfg.MaxAttachmentBytes = 1 << 20
	cfg.RemovedFarmDays = 30
	cfg.RateLimitScale = 1
	if cfg.PublicURL == "" {
		cfg.PublicURL = "http://localhost"
	}
	return newHarnessWith(t, storetest.New(t), cfg)
}

// addPasskey has c add a's passkey to their account.
func addPasskey(c *client, a *authenticator, name string) map[string]any {
	c.h.t.Helper()
	res := c.do("POST", "/v1/me/passkeys/start", nil)
	if res.status != http.StatusOK {
		c.h.t.Fatalf("passkey start: %d %s", res.status, res.body)
	}
	ch := res.json(c.h.t)
	res = c.do("POST", "/v1/me/passkeys", map[string]any{"challenge_id": ch["challenge_id"], "credential": a.create(ch["options"]), "name": name})
	if res.status != http.StatusCreated {
		c.h.t.Fatalf("passkey add: %d %s", res.status, res.body)
	}
	return res.json(c.h.t)
}

// passkeySignIn signs in with a's passkey on a device; returns the response.
func passkeySignIn(h *harness, a *authenticator, deviceID string) response {
	h.t.Helper()
	res := h.request("POST", "/v1/auth/passkey/start", "", nil, "")
	if res.status != http.StatusOK {
		h.t.Fatalf("sign-in start: %d %s", res.status, res.body)
	}
	ch := res.json(h.t)
	return h.request("POST", "/v1/auth/passkey/verify", "", map[string]any{
		"challenge_id": ch["challenge_id"], "credential": a.get(ch["options"]),
		"device": map[string]any{"id": deviceID, "platform": "web"},
	}, "")
}

func TestPasskeySignIn(t *testing.T) {
	h := newPasskeyHarness(t, config.Config{})
	info := h.request("GET", "/v1/info", "", nil, "").json(t)
	if !strings.Contains(strings.Join(toStrings(info["sign_in"]), ","), "passkey") {
		t.Fatalf("info doesn't list passkeys: %v", info)
	}
	ana := h.signIn("ana@example.org", "phone-1", nil)
	a := newAuthenticator(t)
	key := addPasskey(ana, a, "My phone")
	if key["name"] != "My phone" {
		t.Fatalf("passkey: %v", key)
	}
	if list := ana.do("GET", "/v1/me/passkeys", nil).list(t); len(list) != 1 {
		t.Fatalf("passkeys: %v", list)
	}

	res := passkeySignIn(h, a, "laptop-1")
	if res.status != http.StatusOK {
		t.Fatalf("passkey sign-in: %d %s", res.status, res.body)
	}
	sess := res.json(t)
	if sess["user"].(map[string]any)["id"] != ana.userID {
		t.Fatalf("signed in as someone else: %v", sess)
	}
	me := h.request("GET", "/v1/me", sess["token"].(string), nil, "")
	if me.status != http.StatusOK {
		t.Fatalf("the new token doesn't work: %d %s", me.status, me.body)
	}
	if list := ana.do("GET", "/v1/me/passkeys", nil).list(t); list[0].(map[string]any)["last_used_at"] == nil {
		t.Fatalf("last use not kept: %v", list)
	}

	// Removed: it no longer signs anyone in.
	if res := ana.do("DELETE", "/v1/me/passkeys/"+key["id"].(string), nil); res.status != http.StatusNoContent {
		t.Fatalf("remove: %d %s", res.status, res.body)
	}
	if res := passkeySignIn(h, a, "laptop-2"); res.status != http.StatusBadRequest || res.errorCode() != "invalid_passkey" {
		t.Fatalf("a removed passkey signed in: %d %s", res.status, res.body)
	}
}

func TestPasskeyRefusals(t *testing.T) {
	h := newPasskeyHarness(t, config.Config{})
	ana := h.signIn("ana@example.org", "phone-1", nil)
	a := newAuthenticator(t)
	addPasskey(ana, a, "")

	t.Run("a challenge works once", func(t *testing.T) {
		ch := h.request("POST", "/v1/auth/passkey/start", "", nil, "").json(t)
		body := map[string]any{"challenge_id": ch["challenge_id"], "credential": a.get(ch["options"]), "device": map[string]any{"id": "d1"}}
		if res := h.request("POST", "/v1/auth/passkey/verify", "", body, ""); res.status != http.StatusOK {
			t.Fatalf("first: %d %s", res.status, res.body)
		}
		if res := h.request("POST", "/v1/auth/passkey/verify", "", body, ""); res.errorCode() != "invalid_passkey" {
			t.Fatalf("replayed: %d %s", res.status, res.body)
		}
	})

	t.Run("another site's answer", func(t *testing.T) {
		evil := *a
		evil.origin = "https://evil.example"
		if res := passkeySignIn(h, &evil, "d2"); res.errorCode() != "invalid_passkey" {
			t.Fatalf("wrong origin accepted: %d %s", res.status, res.body)
		}
		a.counter = evil.counter
	})

	t.Run("a user handle that isn't the passkey's account", func(t *testing.T) {
		bob := h.signIn("bob@example.org", "phone-b", nil)
		forged := *a
		forged.userHandle = mustUUIDBytes(t, bob.userID)
		if res := passkeySignIn(h, &forged, "d3"); res.errorCode() != "invalid_passkey" {
			t.Fatalf("forged handle accepted: %d %s", res.status, res.body)
		}
		a.counter = forged.counter
	})

	t.Run("a counter going backwards (a copied authenticator)", func(t *testing.T) {
		if res := passkeySignIn(h, a, "d4"); res.status != http.StatusOK {
			t.Fatalf("sign-in: %d %s", res.status, res.body)
		}
		a.counter -= 3
		if res := passkeySignIn(h, a, "d5"); res.errorCode() != "invalid_passkey" {
			t.Fatalf("cloned passkey accepted: %d %s", res.status, res.body)
		}
	})

	t.Run("someone else's add-passkey challenge", func(t *testing.T) {
		bob := h.signIn("bob2@example.org", "phone-b2", nil)
		ch := ana.do("POST", "/v1/me/passkeys/start", nil).json(t)
		res := bob.do("POST", "/v1/me/passkeys", map[string]any{"challenge_id": ch["challenge_id"], "credential": newAuthenticator(t).create(ch["options"])})
		if res.errorCode() != "invalid_passkey" {
			t.Fatalf("bob used ana's challenge: %d %s", res.status, res.body)
		}
	})

	t.Run("the same passkey twice", func(t *testing.T) {
		ch := ana.do("POST", "/v1/me/passkeys/start", nil).json(t)
		res := ana.do("POST", "/v1/me/passkeys", map[string]any{"challenge_id": ch["challenge_id"], "credential": a.create(ch["options"])})
		if res.status != http.StatusConflict {
			t.Fatalf("added twice: %d %s", res.status, res.body)
		}
	})
}

func TestPasskeySignsOutAnotherDevice(t *testing.T) {
	h := newPasskeyHarness(t, config.Config{})
	ana := h.signIn("ana@example.org", "phone-1", nil)
	lost := h.signIn("ana@example.org", "lost-phone", nil)
	a := newAuthenticator(t)
	addPasskey(ana, a, "")
	var lostID string
	for _, d := range ana.do("GET", "/v1/me/devices", nil).list(t) {
		if d.(map[string]any)["client_device_id"] == "lost-phone" {
			lostID = d.(map[string]any)["id"].(string)
		}
	}

	// Someone else's passkey can't confirm it's ana.
	bob := h.signIn("bob@example.org", "phone-b", nil)
	b := newAuthenticator(t)
	addPasskey(bob, b, "")
	ch := ana.do("POST", "/v1/me/passkeys/check", nil).json(t)
	if res := ana.do("DELETE", "/v1/me/devices/"+lostID, map[string]any{"challenge_id": ch["challenge_id"], "credential": b.get(ch["options"])}); res.errorCode() != "invalid_passkey" {
		t.Fatalf("bob's passkey signed ana's device out: %d %s", res.status, res.body)
	}

	ch = ana.do("POST", "/v1/me/passkeys/check", nil).json(t)
	if res := ana.do("DELETE", "/v1/me/devices/"+lostID, map[string]any{"challenge_id": ch["challenge_id"], "credential": a.get(ch["options"])}); res.status != http.StatusNoContent {
		t.Fatalf("sign out with a passkey: %d %s", res.status, res.body)
	}
	if res := lost.do("GET", "/v1/me", nil); res.status != http.StatusUnauthorized || res.errorCode() != "device_signed_out" {
		t.Fatalf("lost phone still signed in: %d %s", res.status, res.body)
	}
	// Without a passkey or a code: still refused.
	if res := ana.do("DELETE", "/v1/me/devices/"+lostID, map[string]any{}); res.errorCode() != "code_required" {
		t.Fatalf("no proof: %d %s", res.status, res.body)
	}
}

func TestPasskeysNeedAPublicURL(t *testing.T) {
	h := newPasskeyHarness(t, config.Config{PublicURL: "http://farm.example.org"})
	if res := h.request("POST", "/v1/auth/passkey/start", "", nil, ""); res.status != http.StatusServiceUnavailable {
		t.Fatalf("passkeys over plain http: %d %s", res.status, res.body)
	}
	info := h.request("GET", "/v1/info", "", nil, "").json(t)
	if strings.Contains(strings.Join(toStrings(info["sign_in"]), ","), "passkey") {
		t.Fatalf("info lists passkeys: %v", info)
	}
}

func TestAssetLinks(t *testing.T) {
	h := newPasskeyHarness(t, config.Config{})
	if res := h.request("GET", "/.well-known/assetlinks.json", "", nil, ""); res.status != http.StatusNotFound {
		t.Fatalf("without fingerprints: %d", res.status)
	}
	fp := sha256.Sum256([]byte("release key"))
	h = newPasskeyHarness(t, config.Config{AndroidCertSHA256: [][]byte{fp[:]}})
	res := h.request("GET", "/.well-known/assetlinks.json", "", nil, "")
	if res.status != http.StatusOK {
		t.Fatalf("assetlinks: %d", res.status)
	}
	body := string(res.body)
	for _, want := range []string{"delegate_permission/common.get_login_creds", "com.alexicourieux.farmregister.app", strings.ToUpper(strings.Join(pairs(fp[:]), ":"))} {
		if !strings.Contains(body, want) {
			t.Fatalf("assetlinks misses %q: %s", want, body)
		}
	}
}

func pairs(b []byte) []string {
	out := make([]string, len(b))
	for i, c := range b {
		out[i] = strings.ToUpper(hex.EncodeToString([]byte{c}))
	}
	return out
}

func toStrings(v any) []string {
	var out []string
	for _, x := range v.([]any) {
		out = append(out, x.(string))
	}
	return out
}

func mustUUIDBytes(t *testing.T, s string) []byte {
	t.Helper()
	u := uuid.MustParse(s)
	return u[:]
}
