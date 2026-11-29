// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api_test

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/alexi-courieux/farm-register/server/internal/config"
	"github.com/alexi-courieux/farm-register/server/internal/store/storetest"
)

// accessLine waits for the access log line of one request (it is written as the answer goes out).
func (h *harness) accessLine(requestID string) map[string]any {
	h.t.Helper()
	for range 100 {
		for _, l := range h.logs.lines() {
			if l["msg"] == "request" && l["request_id"] == requestID {
				return l
			}
		}
		time.Sleep(10 * time.Millisecond)
	}
	h.t.Fatalf("no access log line for request %s in:\n%s", requestID, h.logs)
	return nil
}

func TestAccessLogNamesRequestAndWhoAsked(t *testing.T) {
	h := newHarness(t, "open")
	owner := h.signIn("owner@example.org", "phone-1", nil)
	farm := owner.createFarm("Les Chênes")

	res := owner.do("GET", "/v1/farms/"+farm, nil)
	id := res.header.Get("X-Request-Id")
	if res.status != http.StatusOK || id == "" {
		t.Fatalf("got %d, request id %q", res.status, id)
	}
	l := h.accessLine(id)
	want := map[string]any{"level": "INFO", "method": "GET", "route": "GET /v1/farms/{farmId}", "status": float64(200), "user_id": owner.userID, "farm_id": farm, "platform": "android"}
	for k, v := range want {
		if l[k] != v {
			t.Errorf("%s: got %v, want %v", k, l[k], v)
		}
	}
	if l["device_id"] == nil || l["duration_ms"] == nil {
		t.Errorf("device_id or duration_ms missing: %v", l)
	}
	if _, ok := l["ip"]; ok {
		t.Errorf("an ordinary request logs no client address: %v", l)
	}
}

func TestSecurityAnswersAreWarnings(t *testing.T) {
	h := newHarness(t, "open")
	owner := h.signIn("owner@example.org", "phone-1", nil)
	farm := owner.createFarm("Les Chênes")
	stranger := h.signIn("stranger@example.org", "phone-2", nil)

	// A wrong sign-in code.
	start := h.request("POST", "/v1/auth/email/start", "", map[string]any{"email": "owner@example.org"}, "")
	res := h.request("POST", "/v1/auth/email/verify", "", map[string]any{"login_id": start.json(t)["login_id"], "code": "00000000", "device": map[string]any{"id": "phone-3"}}, "")
	l := h.accessLine(res.header.Get("X-Request-Id"))
	if l["level"] != "WARN" || l["code"] != "invalid_code" || l["ip"] == nil {
		t.Errorf("wrong code: %v", l)
	}

	// A token the server doesn't know (or no longer does): a signed-out phone syncing until it
	// learns, an ordinary answer without the farmer's address.
	res = h.request("GET", "/v1/me", "frt_not-a-token", nil, "")
	l = h.accessLine(res.header.Get("X-Request-Id"))
	if l["level"] != "INFO" || l["code"] != "unauthenticated" || l["ip"] != nil {
		t.Errorf("unknown token: %v", l)
	}

	// A member without the scope.
	vet := h.invite(owner, farm, "vet@example.org", "vet", nil)
	res = vet.do("GET", "/v1/farms/"+farm+"/audit", nil)
	l = h.accessLine(res.header.Get("X-Request-Id"))
	if res.status != http.StatusForbidden || l["level"] != "WARN" || l["code"] != "forbidden" || l["farm_id"] != farm {
		t.Errorf("forbidden: %d %v", res.status, l)
	}
	// Someone else's farm answers not found, and logs a warning with the ID asked for, not as
	// an access to that farm.
	res = stranger.do("GET", "/v1/farms/"+farm, nil)
	l = h.accessLine(res.header.Get("X-Request-Id"))
	if l["level"] != "WARN" || l["code"] != "not_found" || l["requested_farm_id"] != farm || l["farm_id"] != nil {
		t.Errorf("stranger: %v", l)
	}

	// Never an email address or a token in the log.
	logs := h.logs.String()
	for _, secret := range []string{"owner@example.org", "vet@example.org", owner.token, vet.token} {
		if strings.Contains(logs, secret) {
			t.Errorf("the log holds %q", secret)
		}
	}
}

func TestPushOutcomeIsLogged(t *testing.T) {
	h := newHarness(t, "open")
	owner := h.signIn("owner@example.org", "phone-1", nil)
	farm := owner.createFarm("Les Chênes")
	other := owner.createFarm("Other")
	at := h.now().Add(-time.Hour)

	ok := registration(owner, farm, "00000000-0000-7000-8000-000000000001", at)
	wrong := registration(owner, other, "00000000-0000-7000-8000-000000000002", at)
	res := owner.do("POST", "/v1/farms/"+farm+"/events", map[string]any{"events": []any{ok, wrong}})
	l := h.accessLine(res.header.Get("X-Request-Id"))
	if l["level"] != "WARN" || l["accepted"] != float64(1) || l["rejected"] != float64(1) {
		t.Fatalf("push: %v", l)
	}
	if reasons, _ := l["reasons"].(map[string]any); reasons["wrong_farm"] != float64(1) {
		t.Errorf("reasons: %v", l["reasons"])
	}
	if strings.Contains(h.logs.String(), `"species"`) {
		t.Error("an event payload is in the log")
	}

	// All accepted (here, duplicates): an ordinary line.
	res = owner.do("POST", "/v1/farms/"+farm+"/events", map[string]any{"events": []any{ok}})
	if l = h.accessLine(res.header.Get("X-Request-Id")); l["level"] != "INFO" || l["duplicate"] != float64(1) {
		t.Errorf("duplicate push: %v", l)
	}
}

func TestRequestIDFromClientIsNotTrusted(t *testing.T) {
	h := newHarness(t, "open")
	req, _ := http.NewRequest("GET", h.url+"/v1/info", nil)
	req.Header.Set("X-Request-Id", "forged-id")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if got := res.Header.Get("X-Request-Id"); got == "" || got == "forged-id" {
		t.Errorf("request id %q: the server names requests itself", got)
	}
}

func TestProxyRequestIDIsLoggedBeside(t *testing.T) {
	h := newHarnessWith(t, storetest.New(t), config.Config{Signup: "open", MaxAttachmentBytes: 1 << 20, TrustProxy: true})
	for _, tc := range []struct{ sent, want string }{
		{"proxy-123", "proxy-123"},
		{strings.Repeat("a", 200), ""},
		{"a b", ""},
	} {
		req, _ := http.NewRequest("GET", h.url+"/v1/info", nil)
		req.Header.Set("X-Request-Id", tc.sent)
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		id := res.Header.Get("X-Request-Id")
		if id == tc.sent {
			t.Errorf("the server took %q as its own request id", tc.sent)
		}
		l := h.accessLine(id)
		if got, _ := l["upstream_request_id"].(string); got != tc.want {
			t.Errorf("sent %q: upstream_request_id %q, want %q", tc.sent, got, tc.want)
		}
	}
}

func TestSecurityWarningsPerAddressAreCapped(t *testing.T) {
	h := newHarness(t, "open")
	owner := h.signIn("owner@example.org", "phone-1", nil)
	farm := owner.createFarm("Les Chênes")
	vet := h.invite(owner, farm, "vet@example.org", "vet", nil)
	for range 105 {
		vet.do("GET", "/v1/farms/"+farm+"/audit", nil)
	}
	warnings, leftOut := 0, 0
	for range 100 {
		warnings, leftOut = 0, 0
		for _, l := range h.logs.lines() {
			if l["level"] == "WARN" && l["code"] == "forbidden" {
				warnings++
			}
			if l["msg"] == "more security warnings from this address are left out" {
				leftOut++
			}
		}
		if leftOut > 0 {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if warnings != 100 || leftOut != 1 {
		t.Errorf("%d warnings and %d left-out notices, want 100 and 1", warnings, leftOut)
	}
}
