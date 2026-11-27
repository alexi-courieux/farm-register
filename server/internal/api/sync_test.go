// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api_test

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/alexi-courieux/farm-register/server/internal/store"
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
	if res := owner.do("PATCH", "/v1/farms/"+id, map[string]any{"settings": map[string]any{"address": strings.Repeat("a", 17<<10)}}); res.status != 400 {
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

func TestImportCantForgeAMember(t *testing.T) {
	h := newHarness(t, "open")
	owner := h.signIn("owner@example.org", "phone-1", nil)
	farm := owner.createFarm("Ferme")
	vet := h.invite(owner, farm, "vet@example.org", "vet", nil)
	at := time.Now().Add(-time.Hour)

	// A device profile's event (no account) and the owner's own: accepted.
	profile := uuid.Must(uuid.NewV7()).String()
	byProfile := owner.event(farm, "core.subject_registered", at, animal(goat), map[string]any{"species": "goat", "sex": "female"})
	byProfile["author"] = profile
	// One claiming to be the vet's: refused, only the vet can send it.
	forged := owner.event(farm, "core.note", at, animal(goat), map[string]any{"text": "fake"})
	forged["author"] = vet.userID
	lines := ""
	for _, e := range []map[string]any{byProfile, owner.event(farm, "core.note", at, animal(goat), map[string]any{"text": "mine"}), forged} {
		b, _ := json.Marshal(e)
		lines += string(b) + "\n"
	}
	res := h.request("POST", "/v1/farms/"+farm+"/import.ndjson", owner.token, lines, "application/x-ndjson")
	if res.status != 200 {
		t.Fatalf("import: %d %s", res.status, res.body)
	}
	var out struct{ Results []pushResult }
	if err := json.Unmarshal(res.body, &out); err != nil {
		t.Fatal(err)
	}
	expectStatus(t, out.Results, "accepted", "accepted", "rejected:author_is_account")
}

func TestAuthorLinksArePermanent(t *testing.T) {
	h := newHarness(t, "open")
	owner := h.signIn("owner@example.org", "phone-1", nil)
	farm := owner.createFarm("Ferme")
	a := h.invite(owner, farm, "a@example.org", "employee", nil)
	b := h.invite(owner, farm, "b@example.org", "employee", nil)
	profile := uuid.Must(uuid.NewV7()).String()
	if res := owner.do("PUT", "/v1/farms/"+farm+"/authors/"+profile, map[string]any{"name": "Marie", "user_id": a.userID}); res.status != 200 {
		t.Fatalf("link: %d %s", res.status, res.body)
	}
	for _, body := range []map[string]any{{"name": "Marie", "user_id": b.userID}, {"name": "Marie"}} {
		if res := owner.do("PUT", "/v1/farms/"+farm+"/authors/"+profile, body); res.status != 409 || res.errorCode() != "already_linked" {
			t.Errorf("changing a link %v: %d %s", body, res.status, res.body)
		}
	}
	// Renaming keeps the link and the old name is in the audit log.
	if res := owner.do("PUT", "/v1/farms/"+farm+"/authors/"+profile, map[string]any{"name": "Marie D.", "user_id": a.userID}); res.status != 200 {
		t.Fatalf("rename: %d %s", res.status, res.body)
	}
	if !strings.Contains(string(owner.do("GET", "/v1/farms/"+farm+"/audit", nil).body), `"previous_name":"Marie"`) {
		t.Error("the previous name isn't in the audit log")
	}
}

func TestFarmSettingsAreClosed(t *testing.T) {
	h := newHarness(t, "open")
	owner := h.signIn("owner@example.org", "phone-1", nil)
	farm := owner.createFarm("Ferme")
	for _, bad := range []map[string]any{{"favourite_colour": "blue"}, {"country": "france"}, {"holder": 12}} {
		if res := owner.do("PATCH", "/v1/farms/"+farm, map[string]any{"settings": bad}); res.status != 400 {
			t.Errorf("settings %v: %d", bad, res.status)
		}
	}
}

func TestOwnerRemovesTheFarmFromTheServer(t *testing.T) {
	h := newHarness(t, "open")
	owner := h.signIn("owner@example.org", "phone-1", nil)
	farm := owner.createFarm("Ferme")
	other := owner.createFarm("Autre")
	emp := h.invite(owner, farm, "emp@example.org", "employee", nil)
	expectStatus(t, owner.push(farm, registration(owner, farm, goat, time.Now().Add(-time.Hour))), "accepted")
	expectStatus(t, owner.push(other, registration(owner, other, goat, time.Now().Add(-time.Hour))), "accepted")
	fileID := uuid.Must(uuid.NewV7()).String()
	if res := h.request("PUT", "/v1/farms/"+farm+"/attachments/"+fileID, owner.token, "photo", "image/jpeg"); res.status != 201 {
		t.Fatalf("upload: %d %s", res.status, res.body)
	}

	// Not an employee, and not without the farm's name.
	if res := emp.do("DELETE", "/v1/farms/"+farm, map[string]any{"confirm_name": "Ferme"}); res.status != 403 {
		t.Errorf("employee removing the farm: %d", res.status)
	}
	if res := owner.do("DELETE", "/v1/farms/"+farm, map[string]any{"confirm_name": "ferme"}); res.status != 400 || res.errorCode() != "confirm_name_mismatch" {
		t.Errorf("wrong name: %d %s", res.status, res.body)
	}
	if res := owner.do("DELETE", "/v1/farms/"+farm, map[string]any{"confirm_name": "Ferme"}); res.status != 204 {
		t.Fatalf("remove: %d %s", res.status, res.body)
	}

	// Gone for everyone; the owner's other farm is untouched.
	for _, c := range []*client{owner, emp} {
		if res := c.do("GET", "/v1/farms/"+farm, nil); res.status != 404 {
			t.Errorf("farm still reachable: %d", res.status)
		}
	}
	if res := owner.do("GET", "/v1/farms/"+farm+"/attachments/"+fileID, nil); res.status != 404 {
		t.Errorf("file still reachable: %d", res.status)
	}
	var pulled struct{ Events []any }
	if err := json.Unmarshal(owner.do("GET", "/v1/farms/"+other+"/events", nil).body, &pulled); err != nil || len(pulled.Events) != 1 {
		t.Errorf("other farm's log: %v %v", pulled, err)
	}
	// Kept for support, out of reach; an employee can't take its id, its owner puts it online afresh.
	if res := emp.do("POST", "/v1/farms", map[string]any{"id": farm, "name": "Ferme"}); res.status != 409 {
		t.Errorf("someone else taking a removed farm's id: %d", res.status)
	}
	if res := owner.do("POST", "/v1/farms", map[string]any{"id": farm, "name": "Ferme"}); res.status != 201 {
		t.Errorf("put back online: %d %s", res.status, res.body)
	}
	var fresh struct{ Events []any }
	if err := json.Unmarshal(owner.do("GET", "/v1/farms/"+farm+"/events", nil).body, &fresh); err != nil || len(fresh.Events) != 0 {
		t.Errorf("the farm put online again starts empty: %v %v", fresh, err)
	}
}

func TestRemovedFarmIsKeptThenErased(t *testing.T) {
	h := newHarness(t, "open")
	ctx := context.Background()
	owner := h.signIn("owner@example.org", "phone-1", nil)
	farm := owner.createFarm("Ferme")
	expectStatus(t, owner.push(farm, registration(owner, farm, goat, time.Now().Add(-time.Hour))), "accepted")
	if res := owner.do("DELETE", "/v1/farms/"+farm, map[string]any{"confirm_name": "Ferme"}); res.status != 204 {
		t.Fatalf("remove: %d %s", res.status, res.body)
	}
	listed := func() []store.RemovedFarm {
		var farms []store.RemovedFarm
		if err := h.store.Tx(ctx, func(q store.Q) error {
			var err error
			farms, err = q.RemovedFarms(ctx)
			return err
		}); err != nil {
			t.Fatal(err)
		}
		return farms
	}
	if got := listed(); len(got) != 1 || got[0].RemovedBy != "owner@example.org" || got[0].Events != 1 {
		t.Fatalf("kept for support: %+v", got)
	}

	// Support restores it after a mistake: everything is back, as it was.
	id := uuid.MustParse(farm)
	if err := h.store.Tx(ctx, func(q store.Q) error { return q.RestoreFarm(ctx, id) }); err != nil {
		t.Fatal(err)
	}
	var pulled struct{ Events []any }
	if err := json.Unmarshal(owner.do("GET", "/v1/farms/"+farm+"/events", nil).body, &pulled); err != nil || len(pulled.Events) != 1 {
		t.Fatalf("restored log: %v %v", pulled, err)
	}

	// Removed again: nothing is erased before 30 days, everything after.
	if res := owner.do("DELETE", "/v1/farms/"+farm, map[string]any{"confirm_name": "Ferme"}); res.status != 204 {
		t.Fatalf("remove again: %d", res.status)
	}
	h.advance(29 * 24 * time.Hour)
	if n, err := h.srv.PurgeDue(ctx); err != nil || n != 0 {
		t.Fatalf("purged too early: %d %v", n, err)
	}
	h.advance(2 * 24 * time.Hour)
	if n, err := h.srv.PurgeDue(ctx); err != nil || n != 1 {
		t.Fatalf("purge after 30 days: %d %v", n, err)
	}
	if got := listed(); len(got) != 0 {
		t.Errorf("still kept: %+v", got)
	}
}
