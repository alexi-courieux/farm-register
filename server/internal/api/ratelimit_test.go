// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/alexi-courieux/farm-register/server/internal/config"
	"github.com/alexi-courieux/farm-register/server/internal/store/storetest"
)

func expectLimited(t *testing.T, res response, retryAfter string) {
	t.Helper()
	if res.status != http.StatusTooManyRequests {
		t.Fatalf("status %d %s, want 429", res.status, res.body)
	}
	if got := res.header.Get("Retry-After"); got != retryAfter {
		t.Errorf("Retry-After %q, want %q", got, retryAfter)
	}
}

func TestWrongTokensAreLimitedPerAddress(t *testing.T) {
	h := newHarness(t, "open")
	owner := h.signIn("owner@example.org", "phone-1", nil)
	for i := range 30 {
		if res := h.request("GET", "/v1/me", "fr_guessed-token", nil, ""); res.status != 401 {
			t.Fatalf("wrong token %d: %d", i+1, res.status)
		}
	}
	expectLimited(t, h.request("GET", "/v1/me", "fr_guessed-token", nil, ""), "10")
	// A valid token from the same address (a farm's internet box) still gets through.
	if res := owner.do("GET", "/v1/me", nil); res.status != 200 {
		t.Errorf("valid token from the same address: %d", res.status)
	}
	h.advance(10 * time.Second)
	if res := h.request("GET", "/v1/me", "fr_guessed-token", nil, ""); res.status != 401 {
		t.Errorf("10s later: %d", res.status)
	}
}

func TestCodesAreLimitedPerEmail(t *testing.T) {
	h := newHarnessWith(t, storetest.New(t), config.Config{Signup: "open", MaxAttachmentBytes: 1 << 20, TrustProxy: true, RateLimitScale: 1})
	start := func(email, from string) response {
		return h.requestWith("POST", "/v1/auth/email/start", map[string]any{"email": email}, map[string]string{"X-Forwarded-For": from})
	}
	for i := range 5 {
		if res := start("a@example.org", "203.0.113.7"); res.status != 202 {
			t.Fatalf("code %d: %d %s", i+1, res.status, res.body)
		}
	}
	expectLimited(t, start("A@example.org ", "203.0.113.7"), "180")
	if res := start("b@example.org", "203.0.113.7"); res.status != 202 {
		t.Errorf("another email: %d", res.status)
	}
	// Someone else asking codes for a@ doesn't block its owner, at another address...
	if res := start("a@example.org", "198.51.100.1"); res.status != 202 {
		t.Errorf("the owner, elsewhere: %d", res.status)
	}
	// ...but a mailbox gets at most 20 codes at once, from however many addresses.
	for i := range 14 {
		start("a@example.org", fmt.Sprintf("198.51.100.%d", 10+i))
	}
	expectLimited(t, start("a@example.org", "198.51.100.200"), "360")
}

func TestForwardedAddresses(t *testing.T) {
	h := newHarnessWith(t, storetest.New(t), config.Config{Signup: "open", MaxAttachmentBytes: 1 << 20, TrustProxy: true, RateLimitScale: 1})
	code := func(headers map[string]string, lines ...string) int {
		req, _ := http.NewRequest("POST", h.url+"/v1/auth/email/start", strings.NewReader(`{"email":"a@example.org"}`))
		for _, l := range lines {
			req.Header.Add("X-Forwarded-For", l)
		}
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode
	}
	for range 5 {
		code(nil, "203.0.113.7")
	}
	// The same client, whatever the proxy adds (a port) or the client sent before it.
	for _, lines := range [][]string{{"203.0.113.7:51234"}, {"[::ffff:203.0.113.7]:443"}, {"1.2.3.4", "9.9.9.9, 203.0.113.7"}} {
		if got := code(nil, lines...); got != 429 {
			t.Errorf("X-Forwarded-For %q: %d, want 429", lines, got)
		}
	}
}

func TestRetryAfterIsReadableCrossOrigin(t *testing.T) {
	h := newHarness(t, "open")
	req, _ := http.NewRequest("GET", h.url+"/v1/info", nil)
	req.Header.Set("Origin", "capacitor://localhost")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if got := res.Header.Get("Access-Control-Expose-Headers"); !strings.Contains(got, "Retry-After") {
		t.Errorf("exposed headers %q: the apps can't read Retry-After", got)
	}
}

func TestExportsAreLimitedPerAccount(t *testing.T) {
	h := newHarness(t, "open")
	owner := h.signIn("owner@example.org", "phone-1", nil)
	farm := owner.createFarm("Les Chênes")
	for i := range 10 {
		if res := owner.do("GET", "/v1/farms/"+farm+"/export.ndjson", nil); res.status != 200 {
			t.Fatalf("export %d: %d", i+1, res.status)
		}
	}
	res := owner.do("GET", "/v1/farms/"+farm+"/export.ndjson", nil)
	expectLimited(t, res, "120")
	if l := h.accessLine(res.header.Get("X-Request-Id")); l["limit"] != "bulk" || l["level"] != "WARN" {
		t.Errorf("access line: %v", l)
	}
	// Other requests aren't held up.
	if res := owner.do("GET", "/v1/farms/"+farm, nil); res.status != 200 {
		t.Errorf("reading the farm after: %d", res.status)
	}
}

func TestRequestsAreLimitedPerAddress(t *testing.T) {
	h := newHarnessWith(t, storetest.New(t), config.Config{Signup: "open", MaxAttachmentBytes: 1 << 20, TrustProxy: true, RateLimitScale: 1})
	from := func(addr string) *http.Response {
		req, _ := http.NewRequest("GET", h.url+"/v1/info", nil)
		req.Header.Set("X-Forwarded-For", addr)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		_, _ = io.Copy(io.Discard, res.Body)
		res.Body.Close()
		return res
	}
	for i := range 300 {
		// One household's IPv6 addresses count together (its /64).
		addr := "2001:db8:1:2::1"
		if i%2 == 1 {
			addr = "2001:db8:1:2:ffff::7"
		}
		if res := from(addr); res.StatusCode != 200 {
			t.Fatalf("request %d: %d", i+1, res.StatusCode)
		}
	}
	if res := from("2001:db8:1:2::99"); res.StatusCode != 429 || res.Header.Get("Retry-After") != "1" {
		t.Errorf("past the burst: %d, Retry-After %q", res.StatusCode, res.Header.Get("Retry-After"))
	}
	if res := from("203.0.113.7"); res.StatusCode != 200 {
		t.Errorf("another address: %d", res.StatusCode)
	}
	// Not the web app's files, nor the health check.
	req, _ := http.NewRequest("GET", h.url+"/healthz", nil)
	req.Header.Set("X-Forwarded-For", "2001:db8:1:2::1")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != 200 {
		t.Errorf("health check: %d", res.StatusCode)
	}
}

// requestWith sends a JSON body with extra headers (a proxy's X-Forwarded-For).
func (h *harness) requestWith(method, path string, body any, headers map[string]string) response {
	h.t.Helper()
	j, _ := json.Marshal(body)
	req, _ := http.NewRequest(method, h.url+path, bytes.NewReader(j))
	req.Header.Set("Content-Type", "application/json")
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		h.t.Fatal(err)
	}
	defer res.Body.Close()
	b, _ := io.ReadAll(res.Body)
	return response{status: res.StatusCode, body: b, header: res.Header}
}
