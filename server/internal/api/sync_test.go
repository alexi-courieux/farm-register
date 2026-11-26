// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api_test

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func TestFarmSettings(t *testing.T) {
	h := newHarness(t, "open")
	owner := h.signIn("owner@example.org", "phone-1", nil)
	id := uuid.Must(uuid.NewV7()).String()
	res := owner.do("POST", "/v1/farms", map[string]any{"id": id, "name": "Ferme", "settings": map[string]any{"country": "fr", "holding_number": "12345678"}})
	if res.status != 201 {
		t.Fatalf("create with settings: %d %s", res.status, res.body)
	}
	got := owner.do("GET", "/v1/farms/"+id, nil).json(t)
	settings := got["farm"].(map[string]any)["settings"].(map[string]any)
	if settings["holding_number"] != "12345678" {
		t.Errorf("settings: %v", settings)
	}

	// Settings alone, name alone, neither.
	if res := owner.do("PATCH", "/v1/farms/"+id, map[string]any{"settings": map[string]any{"country": "fr", "holder": "Alex"}}); res.status != 200 {
		t.Errorf("patch settings: %d %s", res.status, res.body)
	}
	if res := owner.do("PATCH", "/v1/farms/"+id, map[string]any{"name": "La Ferme"}); res.status != 200 {
		t.Errorf("patch name: %d %s", res.status, res.body)
	}
	if res := owner.do("PATCH", "/v1/farms/"+id, map[string]any{}); res.status != 400 {
		t.Errorf("empty patch: %d", res.status)
	}
	if res := owner.do("PATCH", "/v1/farms/"+id, map[string]any{"settings": []int{1}}); res.status != 400 {
		t.Errorf("settings not an object: %d", res.status)
	}
	if res := owner.do("PATCH", "/v1/farms/"+id, map[string]any{"settings": map[string]any{"x": strings.Repeat("a", 17<<10)}}); res.status != 400 {
		t.Errorf("settings too large: %d", res.status)
	}
	got = owner.do("GET", "/v1/farms/"+id, nil).json(t)
	farm := got["farm"].(map[string]any)
	if farm["name"] != "La Ferme" || farm["settings"].(map[string]any)["holder"] != "Alex" {
		t.Errorf("after patches: %v", farm)
	}

	// An employee reads them but can't change them.
	emp := h.invite(owner, id, "emp@example.org", "employee", nil)
	if res := emp.do("GET", "/v1/farms/"+id, nil); res.status != 200 || !strings.Contains(string(res.body), "holder") {
		t.Errorf("employee reading settings: %d %s", res.status, res.body)
	}
	if res := emp.do("PATCH", "/v1/farms/"+id, map[string]any{"settings": map[string]any{}}); res.status != 403 {
		t.Errorf("employee changing settings: %d", res.status)
	}
}

func TestAuthorDirectory(t *testing.T) {
	h := newHarness(t, "open")
	owner := h.signIn("owner@example.org", "phone-1", nil)
	farm := owner.createFarm("Ferme")
	emp := h.invite(owner, farm, "emp@example.org", "employee", nil)
	stranger := h.signIn("stranger@example.org", "phone-x", nil)
	marie := uuid.Must(uuid.NewV7()).String()

	// A profile is named, then linked to the account it became.
	if res := owner.do("PUT", "/v1/farms/"+farm+"/authors/"+marie, map[string]any{"name": "Marie"}); res.status != 200 {
		t.Fatalf("name a profile: %d %s", res.status, res.body)
	}
	res := owner.do("PUT", "/v1/farms/"+farm+"/authors/"+marie, map[string]any{"name": "Marie", "user_id": emp.userID})
	if res.status != 200 || res.json(t)["user_id"] != emp.userID {
		t.Fatalf("link a profile: %d %s", res.status, res.body)
	}

	// Everyone in the farm reads the directory; only managers write it.
	list := emp.do("GET", "/v1/farms/"+farm+"/authors", nil).list(t)
	if len(list) != 1 || list[0].(map[string]any)["name"] != "Marie" {
		t.Errorf("directory: %v", list)
	}
	if res := emp.do("PUT", "/v1/farms/"+farm+"/authors/"+marie, map[string]any{"name": "Someone else"}); res.status != 403 {
		t.Errorf("employee writing the directory: %d", res.status)
	}

	// An account's id isn't a profile, and a profile links only to a member.
	if res := owner.do("PUT", "/v1/farms/"+farm+"/authors/"+emp.userID, map[string]any{"name": "Fake"}); res.status != 409 || res.errorCode() != "is_an_account" {
		t.Errorf("renaming an account: %d %s", res.status, res.body)
	}
	other := uuid.Must(uuid.NewV7()).String()
	if res := owner.do("PUT", "/v1/farms/"+farm+"/authors/"+other, map[string]any{"name": "X", "user_id": stranger.userID}); res.status != 400 || res.errorCode() != "not_a_member" {
		t.Errorf("linking to a non-member: %d %s", res.status, res.body)
	}

	// Another farm doesn't see this farm's directory.
	farmB := stranger.createFarm("B")
	if list := stranger.do("GET", "/v1/farms/"+farmB+"/authors", nil).list(t); len(list) != 0 {
		t.Errorf("other farm's directory: %v", list)
	}

	// The link is in the audit log.
	var audit struct {
		Entries []struct {
			Action  string
			Target  string
			Details map[string]any
		}
	}
	if err := json.Unmarshal(owner.do("GET", "/v1/farms/"+farm+"/audit", nil).body, &audit); err != nil {
		t.Fatal(err)
	}
	linked := false
	for _, e := range audit.Entries {
		if e.Action == "author.set" && e.Target == marie && e.Details["linked_to"] == emp.userID {
			linked = true
		}
	}
	if !linked {
		t.Errorf("no audit entry for the link: %+v", audit.Entries)
	}
}
