// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api_test

import (
	"net/http"
	"strings"
	"testing"

	"github.com/alexi-courieux/farm-register/server/internal/config"
)

func TestLegalPages(t *testing.T) {
	h := newPasskeyHarness(t, config.Config{})
	for _, path := range []string{"/privacy", "/delete-account"} {
		if res := h.request("GET", path, "", nil, ""); res.status != http.StatusNotFound {
			t.Fatalf("%s without a contact address: %d", path, res.status)
		}
	}
	h = newPasskeyHarness(t, config.Config{ContactEmail: "farm@example.org", OperatorName: "Example Farm Co", RemovedFarmDays: 30})
	for path, want := range map[string]string{
		"/privacy":                "Privacy policy",
		"/privacy?lang=fr":        "Politique de confidentialité",
		"/delete-account":         "Delete my account",
		"/delete-account?lang=fr": "Supprimer mon compte",
	} {
		res := h.request("GET", path, "", nil, "")
		body := string(res.body)
		if res.status != http.StatusOK || !strings.Contains(body, want) {
			t.Fatalf("%s: %d, misses %q", path, res.status, want)
		}
		for _, w := range []string{"farm@example.org", "Example Farm Co"} {
			if !strings.Contains(body, w) {
				t.Fatalf("%s misses %q", path, w)
			}
		}
	}
	if body := string(h.request("GET", "/privacy", "", nil, "").body); !strings.Contains(body, "30 days") {
		t.Fatalf("retention days missing: %s", body)
	}
}
