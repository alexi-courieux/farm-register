// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package api_test

import (
	"encoding/json"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestSignInWithEmailCode(t *testing.T) {
	h := newHarness(t, "invite")

	// The first account of a new server is its administrator: no invitation needed.
	owner := h.signIn("Owner@Example.org", "phone-1", map[string]any{"display_name": "Alex"})
	me := owner.do("GET", "/v1/me", nil).json(t)
	if me["user"].(map[string]any)["email"] != "owner@example.org" || len(me["farms"].([]any)) != 0 {
		t.Errorf("me: %v", me)
	}

	// Without a token, or with a signed-out one: 401.
	if res := h.request("GET", "/v1/me", "", nil, ""); res.status != 401 {
		t.Errorf("no token: %d", res.status)
	}

	// Invitation-only server: a stranger gets the same answer, but no code is sent.
	res := h.request("POST", "/v1/auth/email/start", "", map[string]any{"email": "stranger@example.org"}, "")
	if res.status != http.StatusAccepted {
		t.Fatalf("stranger start: %d", res.status)
	}
	if _, sent := h.waitMail("stranger@example.org", 0); sent {
		t.Error("a code was sent to someone who can't sign up")
	}

	// Five wrong codes and the login is dead, even with the right code after.
	before := h.mail.Count("owner@example.org")
	res = h.request("POST", "/v1/auth/email/start", "", map[string]any{"email": "owner@example.org", "language": "fr"}, "")
	loginID := res.json(t)["login_id"]
	msg, _ := h.waitMail("owner@example.org", before)
	if !strings.Contains(msg.Subject, "code de connexion") {
		t.Errorf("French email expected: %q", msg.Subject)
	}
	code := codePattern.FindString(msg.Body)
	device := map[string]any{"id": "phone-2"}
	for range 5 {
		res = h.request("POST", "/v1/auth/email/verify", "", map[string]any{"login_id": loginID, "code": "00000000", "device": device}, "")
		if res.status != 400 || res.errorCode() != "invalid_code" {
			t.Fatalf("wrong code: %d %s", res.status, res.body)
		}
	}
	res = h.request("POST", "/v1/auth/email/verify", "", map[string]any{"login_id": loginID, "code": code, "device": device}, "")
	if res.status != 400 {
		t.Errorf("the right code after 5 wrong ones should fail: %d", res.status)
	}

	// Signing out a lost phone from another device: the phone is told, so it deletes its farms.
	laptop := h.signIn("owner@example.org", "laptop-1", nil)
	devices := laptop.do("GET", "/v1/me/devices", nil)
	var list []map[string]any
	if err := json.Unmarshal(devices.body, &list); err != nil || devices.status != 200 {
		t.Fatalf("devices: %d %s", devices.status, devices.body)
	}
	var phoneID string
	for _, d := range list {
		if d["client_device_id"] == "phone-1" {
			phoneID, _ = d["id"].(string)
		}
	}
	if phoneID == "" {
		t.Fatalf("phone-1 not listed: %s", devices.body)
	}
	// Without a fresh code (a stolen laptop), it is refused.
	if res := laptop.do("DELETE", "/v1/me/devices/"+phoneID, nil); res.status != 403 || res.errorCode() != "code_required" {
		t.Fatalf("sign out without a code: %d %s", res.status, res.body)
	}
	// A sign-in code can't sign a device out.
	before = h.mail.Count("owner@example.org")
	start := h.request("POST", "/v1/auth/email/start", "", map[string]any{"email": "owner@example.org"}, "")
	msg, _ = h.waitMail("owner@example.org", before)
	if res := laptop.do("DELETE", "/v1/me/devices/"+phoneID, map[string]any{"login_id": start.json(t)["login_id"], "code": codePattern.FindString(msg.Body)}); res.status != 400 || res.errorCode() != "invalid_code" {
		t.Fatalf("sign out with a sign-in code: %d %s", res.status, res.body)
	}
	// Nobody gets a sign-out code for an address without an account.
	h.request("POST", "/v1/auth/email/start", "", map[string]any{"email": "nobody@example.org", "purpose": "sign_out_device"}, "")
	if _, sent := h.waitMail("nobody@example.org", 0); sent {
		t.Error("a sign-out code was sent to an address without an account")
	}
	if res := h.request("POST", "/v1/auth/email/start", "", map[string]any{"email": "owner@example.org", "purpose": "steal"}, ""); res.status != 400 {
		t.Errorf("unknown purpose: %d", res.status)
	}
	// The sign-out code has its own email, and can't sign anyone in.
	before = h.mail.Count("owner@example.org")
	start = h.request("POST", "/v1/auth/email/start", "", map[string]any{"email": "owner@example.org", "purpose": "sign_out_device"}, "")
	msg, _ = h.waitMail("owner@example.org", before)
	if !strings.Contains(msg.Subject, "sign out a device") || !strings.Contains(msg.HTML, "Sign-out code") {
		t.Errorf("sign-out code email expected: %q", msg.Subject)
	}
	body := map[string]any{"login_id": start.json(t)["login_id"], "code": codePattern.FindString(msg.Body)}
	if res := h.request("POST", "/v1/auth/email/verify", "", map[string]any{"login_id": body["login_id"], "code": body["code"], "device": device}, ""); res.status != 400 || res.errorCode() != "invalid_code" {
		t.Fatalf("sign in with a sign-out code: %d %s", res.status, res.body)
	}
	if res := laptop.do("DELETE", "/v1/me/devices/"+phoneID, map[string]any{"login_id": body["login_id"], "code": "00000000"}); res.status != 400 || res.errorCode() != "invalid_code" {
		t.Fatalf("sign out with a wrong code: %d %s", res.status, res.body)
	}
	before = h.mail.Count("owner@example.org")
	if res := laptop.do("DELETE", "/v1/me/devices/"+phoneID, body); res.status != 204 {
		t.Fatalf("sign out phone: %d %s", res.status, res.body)
	}
	if notice, sent := h.waitMail("owner@example.org", before); !sent || !strings.Contains(notice.Subject, "signed out") {
		t.Errorf("no sign-out notice: %+v", notice)
	}
	if res := owner.do("GET", "/v1/me", nil); res.status != 401 || res.errorCode() != "device_signed_out" {
		t.Errorf("signed-out phone: %d %s", res.status, res.body)
	}

	// An unknown token is only "sign in again".
	stranger := &client{h: laptop.h, token: "not-a-token"}
	if res := stranger.do("GET", "/v1/me", nil); res.status != 401 || res.errorCode() != "unauthenticated" {
		t.Errorf("unknown token: %d %s", res.status, res.body)
	}

	// Logging out kills the token.
	if res := laptop.do("POST", "/v1/auth/logout", nil); res.status != 204 {
		t.Fatalf("logout: %d", res.status)
	}
	// A device's own logout keeps its data: "sign in again", not "delete".
	if res := laptop.do("GET", "/v1/me", nil); res.status != 401 || res.errorCode() != "unauthenticated" {
		t.Errorf("after logout: %d %s", res.status, res.body)
	}
}

func TestInvitedPersonCanSignUp(t *testing.T) {
	h := newHarness(t, "invite")
	owner := h.signIn("owner@example.org", "phone-1", nil)
	farm := owner.createFarm("Les Chèvres")

	// By email: the invited address may create an account.
	vet := h.invite(owner, farm, "vet@example.org", "vet", nil)
	if vet.do("GET", "/v1/farms/"+farm, nil).json(t)["role"] != "vet" {
		t.Error("the vet should see the farm")
	}

	// By link (no email): the token lets anyone sign up once.
	res := owner.do("POST", "/v1/farms/"+farm+"/invitations", map[string]any{"role": "viewer"})
	token := res.json(t)["token"].(string)
	viewer := h.signIn("inspector@example.org", "laptop", map[string]any{"invitation": token})
	if res := viewer.do("POST", "/v1/invitations/accept", map[string]any{"token": token}); res.status != 200 {
		t.Fatalf("accept: %d %s", res.status, res.body)
	}
	// Used once only.
	other := h.signIn("owner@example.org", "phone-3", nil)
	if res := other.do("POST", "/v1/invitations/accept", map[string]any{"token": token}); res.status != 404 {
		t.Errorf("second use: %d %s", res.status, res.body)
	}
	// An invitation for one address can't be taken by another account.
	res = owner.do("POST", "/v1/farms/"+farm+"/invitations", map[string]any{"role": "employee", "email": "emp@example.org"})
	token = res.json(t)["token"].(string)
	if res := viewer.do("POST", "/v1/invitations/accept", map[string]any{"token": token}); res.status != 403 || res.errorCode() != "wrong_account" {
		t.Errorf("wrong account: %d %s", res.status, res.body)
	}
	// An owner accepting an invitation to their own farm doesn't demote themselves.
	res = owner.do("POST", "/v1/farms/"+farm+"/invitations", map[string]any{"role": "viewer"})
	token = res.json(t)["token"].(string)
	if res := owner.do("POST", "/v1/invitations/accept", map[string]any{"token": token}); res.status != 409 {
		t.Errorf("owner accepting own invitation: %d %s", res.status, res.body)
	}

	audit := owner.do("GET", "/v1/farms/"+farm+"/audit", nil).json(t)
	actions := []string{}
	for _, e := range audit["entries"].([]any) {
		actions = append(actions, e.(map[string]any)["action"].(string))
	}
	if !strings.Contains(strings.Join(actions, ","), "invitation.accepted") || actions[len(actions)-1] != "farm.created" {
		t.Errorf("audit: %v", actions)
	}
}

func TestPushAndPull(t *testing.T) {
	h := newHarness(t, "open")
	owner := h.signIn("owner@example.org", "phone-1", nil)
	farm := owner.createFarm("Ferme du Bois")
	at := h.now().Add(-time.Hour)

	kid := "00000000-0000-7000-8000-0000000000bb"
	reg := registration(owner, farm, goat, at)
	birth := owner.event(farm, "core.birth", at.Add(time.Minute), []map[string]string{{"kind": "animal", "id": goat}, {"kind": "animal", "id": kid}},
		map[string]any{"dam_id": goat, "offspring": []any{map[string]any{"id": kid, "sex": "male"}}})
	results := owner.push(farm, reg, birth)
	expectStatus(t, results, "accepted", "accepted")
	if results[0].Seq != 1 || results[1].Seq != 2 {
		t.Errorf("seqs: %+v", results)
	}

	// A retried push is harmless; the same id with other content is refused.
	changed := map[string]any{}
	for k, v := range reg {
		changed[k] = v
	}
	changed["payload"] = map[string]any{"species": "goat", "sex": "male"}
	wrongFarm := registration(owner, uuid.Must(uuid.NewV7()).String(), "00000000-0000-7000-8000-0000000000cc", at)
	invalid := owner.event(farm, "core.weighing", at, animal(goat), map[string]any{"weight_kg": "heavy"})
	missingTarget := owner.event(farm, "core.void", at, animal(goat), map[string]any{"target_event_id": uuid.Must(uuid.NewV7()).String(), "reason": "Typing error"})
	results = owner.push(farm, reg, changed, wrongFarm, invalid, missingTarget)
	expectStatus(t, results, "duplicate", "rejected:id_conflict", "rejected:wrong_farm", "rejected:invalid", "rejected:invalid")
	if len(results[3].Issues) == 0 || results[3].Issues[0].Code != "invalid_payload" {
		t.Errorf("issues: %+v", results[3].Issues)
	}

	// A correction in the same push as what it corrects: in order, it finds its target.
	weigh := owner.event(farm, "core.weighing", at, animal(goat), map[string]any{"weight_kg": 50})
	fix := owner.event(farm, "core.correction", at.Add(time.Minute), animal(goat), map[string]any{"target_event_id": weigh["id"], "reason": "Typing error", "changes": map[string]any{"payload": map[string]any{"weight_kg": 55}}})
	expectStatus(t, owner.push(farm, weigh, fix), "accepted", "accepted")

	// Pull in pages.
	res := owner.do("GET", "/v1/farms/"+farm+"/events?since=0&limit=3", nil)
	var page struct {
		Events []struct {
			Seq   int64
			Event map[string]any
		}
		LastSeq int64 `json:"last_seq"`
		More    bool
	}
	if err := json.Unmarshal(res.body, &page); err != nil {
		t.Fatal(err)
	}
	if len(page.Events) != 3 || !page.More || page.LastSeq != 3 {
		t.Fatalf("first page: %+v", page)
	}
	// The pulled event is the one pushed, field for field.
	var want map[string]any
	b, _ := json.Marshal(reg)
	_ = json.Unmarshal(b, &want)
	if !reflect.DeepEqual(page.Events[0].Event, want) {
		t.Errorf("pulled %v, pushed %v", page.Events[0].Event, want)
	}
	res = owner.do("GET", "/v1/farms/"+farm+"/events?since=3", nil)
	page.Events = nil
	_ = json.Unmarshal(res.body, &page)
	if len(page.Events) != 1 || page.More || page.LastSeq != 4 {
		t.Errorf("second page: %+v", page)
	}
}

func TestPermissionsOnPush(t *testing.T) {
	h := newHarness(t, "open")
	owner := h.signIn("owner@example.org", "phone-1", nil)
	farm := owner.createFarm("Ferme")
	start := h.now()
	expectStatus(t, owner.push(farm, registration(owner, farm, goat, start.Add(-time.Hour))), "accepted")
	sale := owner.event(farm, "core.exit", start.Add(-30*time.Minute), animal(goat), map[string]any{"cause": "sale"})
	expectStatus(t, owner.push(farm, sale), "accepted")

	// An employee records a death but not a sale, even offline: the sale is rejected on sync.
	emp := h.invite(owner, farm, "emp@example.org", "employee", nil)
	empSale := emp.event(farm, "core.exit", h.now(), animal(goat), map[string]any{"cause": "sale"})
	death := emp.event(farm, "core.exit", h.now(), animal(goat), map[string]any{"cause": "death"})
	results := emp.push(farm, empSale, death)
	expectStatus(t, results, "rejected:missing_scope", "accepted")
	if results[0].Scope != "sales.write" {
		t.Errorf("scope: %q", results[0].Scope)
	}
	// Nor void the owner's sale.
	voidSale := emp.event(farm, "core.void", h.now(), animal(goat), map[string]any{"target_event_id": sale["id"], "reason": "Typing error"})
	expectStatus(t, emp.push(farm, voidSale), "rejected:missing_scope")

	// Nobody records in someone else's name: the employee can't push the owner's sale.
	expectStatus(t, emp.push(farm, owner.event(farm, "core.exit", h.now(), animal(goat), map[string]any{"cause": "sale"})), "rejected:author_mismatch")

	// A vet for one week: a prescription during the visit is accepted, even synced after it.
	visitEnd := h.now().Add(7 * 24 * time.Hour)
	vet := h.invite(owner, farm, "vet@example.org", "vet", map[string]any{"valid_until": visitEnd.Format(time.RFC3339)})
	during := vet.event(farm, "core.treatment", h.now().Add(time.Hour), animal(goat), map[string]any{"product_name": "Oxytetracycline"})
	weighing := vet.event(farm, "core.weighing", h.now().Add(time.Hour), animal(goat), map[string]any{"weight_kg": 50})
	h.advance(10 * 24 * time.Hour)
	after := vet.event(farm, "core.treatment", h.now(), animal(goat), map[string]any{"product_name": "Late"})
	expectStatus(t, vet.push(farm, during, weighing, after), "accepted", "rejected:missing_scope", "rejected:inactive_membership")

	// After the visit the vet can no longer read the farm.
	if res := vet.do("GET", "/v1/farms/"+farm+"/events", nil); res.status != 403 || res.errorCode() != "farm_access_expired" {
		t.Errorf("expired vet reading: %d %s", res.status, res.body)
	}
	me := vet.do("GET", "/v1/me", nil).json(t)
	if len(me["farms"].([]any)) != 0 {
		t.Errorf("an expired vet still lists the farm: %v", me)
	}
	// Up to 30 days after the visit the vet can still sync it; after that, not even backdated.
	h.advance(26 * 24 * time.Hour) // 3 + 26 = 29 days after the end
	expectStatus(t, vet.push(farm, vet.event(farm, "core.treatment", visitEnd.Add(-time.Hour), animal(goat), map[string]any{"product_name": "Synced late"})), "accepted")
	h.advance(2 * 24 * time.Hour) // 31 days
	late := map[string]any{"events": []any{vet.event(farm, "core.treatment", visitEnd.Add(-2*time.Hour), animal(goat), map[string]any{"product_name": "Too late"})}}
	if res := vet.do("POST", "/v1/farms/"+farm+"/events", late); res.status != 403 || res.errorCode() != "farm_access_expired" {
		t.Errorf("push 31 days after the visit: %d %s", res.status, res.body)
	}

	// The employee is removed: no more access, and their device should wipe the farm.
	if res := owner.do("DELETE", "/v1/farms/"+farm+"/members/"+emp.userID, nil); res.status != 204 {
		t.Fatalf("remove: %d %s", res.status, res.body)
	}
	for _, path := range []string{"/v1/farms/" + farm, "/v1/farms/" + farm + "/events"} {
		if res := emp.do("GET", path, nil); res.status != 403 || res.errorCode() != "farm_access_revoked" {
			t.Errorf("revoked GET %s: %d %s", path, res.status, res.body)
		}
	}
	res := emp.do("POST", "/v1/farms/"+farm+"/events", map[string]any{"events": []any{emp.event(farm, "core.note", h.now(), animal(goat), map[string]any{"text": "x"})}})
	if res.status != 403 || res.errorCode() != "farm_access_revoked" {
		t.Errorf("revoked push: %d %s", res.status, res.body)
	}
}

func TestMemberManagement(t *testing.T) {
	h := newHarness(t, "open")
	owner := h.signIn("owner@example.org", "phone-1", nil)
	farm := owner.createFarm("Ferme")
	emp := h.invite(owner, farm, "emp@example.org", "employee", nil)

	// The only owner can't leave or step down.
	if res := owner.do("DELETE", "/v1/farms/"+farm+"/members/"+owner.userID, nil); res.status != 409 || res.errorCode() != "last_owner" {
		t.Errorf("last owner leaving: %d %s", res.status, res.body)
	}
	if res := owner.do("PUT", "/v1/farms/"+farm+"/members/"+owner.userID, map[string]any{"role": "employee"}); res.status != 409 {
		t.Errorf("last owner stepping down: %d %s", res.status, res.body)
	}

	// An employee doesn't manage members.
	if res := emp.do("POST", "/v1/farms/"+farm+"/invitations", map[string]any{"role": "owner"}); res.status != 403 {
		t.Errorf("employee inviting: %d", res.status)
	}

	// A helper with members.manage but not sales can't hand out sales (or make themselves owner).
	helperScopes := []string{"register.read", "register.write", "members.manage"}
	res := owner.do("PUT", "/v1/farms/"+farm+"/members/"+emp.userID, map[string]any{"role": "employee", "scopes": helperScopes})
	if res.status != 200 {
		t.Fatalf("custom scopes: %d %s", res.status, res.body)
	}
	if res := emp.do("PUT", "/v1/farms/"+farm+"/members/"+emp.userID, map[string]any{"role": "owner"}); res.status != 403 {
		t.Errorf("self-promotion: %d %s", res.status, res.body)
	}
	if res := emp.do("POST", "/v1/farms/"+farm+"/invitations", map[string]any{"role": "employee", "scopes": []string{"sales.write"}}); res.status != 403 {
		t.Errorf("granting a scope one lacks: %d %s", res.status, res.body)
	}
	if res := owner.do("PUT", "/v1/farms/"+farm+"/members/"+emp.userID, map[string]any{"role": "employee", "scopes": []string{"cheese.write"}}); res.status != 400 {
		t.Errorf("unknown scope: %d %s", res.status, res.body)
	}

	// Changing a role keeps the history: two periods for the employee.
	members := owner.do("GET", "/v1/farms/"+farm+"/members", nil).list(t)
	periods := 0
	for _, m := range members {
		if m.(map[string]any)["user_id"] == emp.userID {
			periods++
		}
	}
	if periods != 2 {
		t.Errorf("employee periods: %d in %v", periods, members)
	}

	// With a second owner, the first can step down.
	if res := owner.do("PUT", "/v1/farms/"+farm+"/members/"+emp.userID, map[string]any{"role": "owner"}); res.status != 200 {
		t.Fatalf("promote: %d %s", res.status, res.body)
	}
	if res := owner.do("PUT", "/v1/farms/"+farm+"/members/"+owner.userID, map[string]any{"role": "employee"}); res.status != 200 {
		t.Errorf("step down with another owner: %d %s", res.status, res.body)
	}
}

func TestFarmsAreIsolated(t *testing.T) {
	h := newHarness(t, "open")
	alice := h.signIn("alice@example.org", "a", nil)
	bob := h.signIn("bob@example.org", "b", nil)
	farmA := alice.createFarm("A")
	farmB := bob.createFarm("B")
	expectStatus(t, bob.push(farmB, registration(bob, farmB, goat, h.now())), "accepted")

	for _, path := range []string{"", "/events", "/members", "/export.ndjson", "/attachments/" + goat} {
		if res := alice.do("GET", "/v1/farms/"+farmB+path, nil); res.status != 404 {
			t.Errorf("alice GET farm B%s: %d", path, res.status)
		}
	}
	if res := alice.do("POST", "/v1/farms/"+farmB+"/events", map[string]any{"events": []any{}}); res.status != 404 {
		t.Errorf("alice push to farm B: %d", res.status)
	}
	// An event of farm B pushed to farm A is refused, and farm A's log stays empty.
	expectStatus(t, alice.push(farmA, registration(alice, farmB, goat, h.now())), "rejected:wrong_farm")
	// Claiming farm B's id for a new farm fails.
	if res := alice.do("POST", "/v1/farms", map[string]any{"id": farmB, "name": "Mine"}); res.status != 409 {
		t.Errorf("taking farm B's id: %d", res.status)
	}
	// A device the owner shut out can't reach the farm.
	emp := h.invite(alice, farmA, "emp@example.org", "employee", nil)
	devices := alice.do("GET", "/v1/farms/"+farmA+"/devices", nil).list(t)
	var empDevice string
	for _, d := range devices {
		if d.(map[string]any)["user_id"] == emp.userID {
			empDevice = d.(map[string]any)["id"].(string)
		}
	}
	if res := alice.do("PUT", "/v1/farms/"+farmA+"/devices/"+empDevice+"/block", nil); res.status != 204 {
		t.Fatalf("block: %d %s", res.status, res.body)
	}
	if res := emp.do("GET", "/v1/farms/"+farmA, nil); res.status != 403 || res.errorCode() != "farm_access_revoked" {
		t.Errorf("blocked device: %d %s", res.status, res.body)
	}
}

func TestModulesAndAttachments(t *testing.T) {
	h := newHarness(t, "open")
	owner := h.signIn("owner@example.org", "phone-1", nil)
	farm := owner.createFarm("Ferme")
	viewer := h.invite(owner, farm, "viewer@example.org", "viewer", nil)

	dairy := map[string]any{
		"id": "dairy", "version": "0.1.0", "apiVersion": 0, "name": "module.dairy",
		"events": map[string]any{
			"dairy.milk_recorded": map[string]any{
				"schema":        map[string]any{"type": "object", "required": []string{"litres"}, "additionalProperties": false, "properties": map[string]any{"litres": map[string]any{"type": "number", "minimum": 0}}},
				"schemaVersion": 1,
				"scope":         "production.write",
				"subjects":      map[string]any{"kinds": map[string]any{"animal": map[string]any{}}},
			},
		},
	}
	if res := viewer.do("PUT", "/v1/farms/"+farm+"/modules/dairy", map[string]any{"version": "0.1.0", "manifest": dairy}); res.status != 403 {
		t.Errorf("viewer registering a module: %d", res.status)
	}
	milk := owner.event(farm, "dairy.milk_recorded", h.now(), animal(goat), map[string]any{"litres": 3.2})
	expectStatus(t, owner.push(farm, milk), "rejected:invalid")
	if res := owner.do("PUT", "/v1/farms/"+farm+"/modules/dairy", map[string]any{"version": "0.1.0", "manifest": dairy}); res.status != 200 {
		t.Fatalf("register dairy: %d %s", res.status, res.body)
	}
	expectStatus(t, owner.push(farm, milk), "accepted")
	broken := map[string]any{"id": "cheese", "version": "0.1.0", "apiVersion": 0, "dependsOn": []string{"lots"}}
	if res := owner.do("PUT", "/v1/farms/"+farm+"/modules/cheese", map[string]any{"version": "0.1.0", "manifest": broken}); res.status != 400 || !strings.Contains(string(res.body), "lots") {
		t.Errorf("missing dependency: %d %s", res.status, res.body)
	}

	// Attachments: immutable, read by anyone in the farm, written by people who record.
	id := uuid.Must(uuid.NewV7()).String()
	path := "/v1/farms/" + farm + "/attachments/" + id
	photo := []byte("\xff\xd8\xff prescription photo")
	if res := h.request("PUT", path, viewer.token, photo, "image/jpeg"); res.status != 403 {
		t.Errorf("viewer upload: %d", res.status)
	}
	if res := h.request("PUT", path, owner.token, photo, "image/jpeg"); res.status != 201 {
		t.Fatalf("upload: %d %s", res.status, res.body)
	}
	if res := h.request("PUT", path, owner.token, photo, "image/jpeg"); res.status != 200 {
		t.Errorf("same bytes again: %d", res.status)
	}
	if res := h.request("PUT", path, owner.token, []byte("other"), "image/jpeg"); res.status != 409 {
		t.Errorf("other bytes: %d", res.status)
	}
	if res := h.request("PUT", "/v1/farms/"+farm+"/attachments/"+uuid.Must(uuid.NewV7()).String(), owner.token, make([]byte, 2<<20), "image/jpeg"); res.status != 413 {
		t.Errorf("too large: %d", res.status)
	}
	res := viewer.do("GET", path, nil)
	if res.status != 200 || string(res.body) != string(photo) {
		t.Errorf("download: %d %q", res.status, res.body)
	}
}

func TestExportAndImport(t *testing.T) {
	h := newHarness(t, "open")
	owner := h.signIn("owner@example.org", "phone-1", nil)
	farm := owner.createFarm("Ferme")
	at := h.now().Add(-time.Hour)
	weigh := owner.event(farm, "core.weighing", at, animal(goat), map[string]any{"weight_kg": 50})
	expectStatus(t, owner.push(farm, registration(owner, farm, goat, at), weigh,
		owner.event(farm, "core.void", at, animal(goat), map[string]any{"target_event_id": weigh["id"], "reason": "Typing error"})),
		"accepted", "accepted", "accepted")
	viewer := h.invite(owner, farm, "viewer@example.org", "viewer", nil)
	vet := h.invite(owner, farm, "vet@example.org", "vet", nil)
	if res := vet.do("GET", "/v1/farms/"+farm+"/export.ndjson", nil); res.status != 403 {
		t.Errorf("vet export: %d", res.status)
	}
	res := viewer.do("GET", "/v1/farms/"+farm+"/export.ndjson", nil)
	lines := strings.Split(strings.TrimSpace(string(res.body)), "\n")
	if res.status != 200 || len(lines) != 3 {
		t.Fatalf("export: %d %d lines", res.status, len(lines))
	}

	// Move the farm to another server: same farm id, the log loaded as it was.
	other := newHarness(t, "open")
	newOwner := other.signIn("owner@example.org", "phone-1", nil)
	if res := newOwner.do("POST", "/v1/farms", map[string]any{"id": farm, "name": "Ferme"}); res.status != 201 {
		t.Fatalf("create on the new server: %d %s", res.status, res.body)
	}
	importIt := func() []pushResult {
		res := other.request("POST", "/v1/farms/"+farm+"/import.ndjson", newOwner.token, res.body, "application/x-ndjson")
		if res.status != 200 {
			t.Fatalf("import: %d %s", res.status, res.body)
		}
		var out struct{ Results []pushResult }
		_ = json.Unmarshal(res.body, &out)
		return out.Results
	}
	expectStatus(t, importIt(), "accepted", "accepted", "accepted")
	expectStatus(t, importIt(), "duplicate", "duplicate", "duplicate")
}

// Fixes from the security review of the server.
func TestAbuseLimits(t *testing.T) {
	h := newHarness(t, "open")
	owner := h.signIn("owner@example.org", "phone-1", nil)
	farm := owner.createFarm("Ferme")

	// Someone given members.manage (and every scope but owning) can't touch the owner.
	all := []string{"register.read", "register.write", "health.write", "movement.write", "sales.write", "production.write", "exports.run", "members.manage", "farm.settings"}
	helper := h.invite(owner, farm, "helper@example.org", "employee", map[string]any{"scopes": all})
	second := h.invite(owner, farm, "second@example.org", "owner", nil)
	for _, try := range []struct{ method, path string }{
		{"DELETE", "/v1/farms/" + farm + "/members/" + second.userID},
		{"PUT", "/v1/farms/" + farm + "/members/" + second.userID},
	} {
		if res := helper.do(try.method, try.path, map[string]any{"role": "viewer"}); res.status != 403 {
			t.Errorf("helper %s an owner: %d %s", try.method, res.status, res.body)
		}
	}
	devices := owner.do("GET", "/v1/farms/"+farm+"/devices", nil).list(t)
	for _, d := range devices {
		dev := d.(map[string]any)
		if _, seen := dev["last_seen_at"]; seen {
			t.Error("the farm's device list shows activity elsewhere")
		}
		if dev["user_id"] == second.userID {
			if res := helper.do("PUT", "/v1/farms/"+farm+"/devices/"+dev["id"].(string)+"/block", nil); res.status != 403 {
				t.Errorf("helper blocking an owner's device: %d", res.status)
			}
		}
	}
	// ...nor import a log under other people's names: that takes a full owner.
	if res := h.request("POST", "/v1/farms/"+farm+"/import.ndjson", helper.token, "", "application/x-ndjson"); res.status != 403 {
		t.Errorf("helper import: %d %s", res.status, res.body)
	}

	// Email addresses only for those who manage members.
	viewer := h.invite(owner, farm, "viewer@example.org", "viewer", nil)
	for _, m := range viewer.do("GET", "/v1/farms/"+farm+"/members", nil).list(t) {
		p := m.(map[string]any)
		if p["user_id"] != viewer.userID && p["email"] != "" {
			t.Errorf("a viewer sees %v", p["email"])
		}
	}

	// An event with a NUL character is refused on its own; the rest of the batch goes in.
	nul := owner.event(farm, "core.note", h.now(), animal(goat), map[string]any{"text": "a\u0000b"})
	expectStatus(t, owner.push(farm, nul, registration(owner, farm, goat, h.now())), "rejected:invalid", "accepted")

	// Invitations are capped per person per day.
	var last response
	for range 30 {
		last = owner.do("POST", "/v1/farms/"+farm+"/invitations", map[string]any{"role": "viewer"})
	}
	if last.status != 429 {
		t.Errorf("invitation 34 of the day: %d", last.status)
	}
}
