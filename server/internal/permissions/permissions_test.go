// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package permissions

import (
	"encoding/json"
	"os"
	"testing"
	"time"

	"github.com/alexi-courieux/farm-register/server/internal/schema"
)

type fixtureMember struct {
	Role       string   `json:"role"`
	Scopes     []string `json:"scopes"`
	ValidFrom  string   `json:"valid_from"`
	ValidUntil string   `json:"valid_until"`
	RevokedAt  string   `json:"revoked_at"`
}

func (f *fixtureMember) toMembership(t *testing.T) *Membership {
	if f == nil {
		return nil
	}
	parse := func(s string) *time.Time {
		if s == "" {
			return nil
		}
		v, ok := ParseTime(s)
		if !ok {
			t.Fatalf("bad time %q", s)
		}
		return &v
	}
	return &Membership{Role: f.Role, Scopes: f.Scopes, ValidFrom: parse(f.ValidFrom), ValidUntil: parse(f.ValidUntil), RevokedAt: parse(f.RevokedAt)}
}

// The cases the TS kernel runs too (packages/core/src/shared-fixtures.test.ts).
func TestSharedPermissionCases(t *testing.T) {
	raw, err := os.ReadFile("../../../schema/testdata/permissions.json")
	if err != nil {
		t.Fatal(err)
	}
	var data struct {
		Examples map[string]json.RawMessage `json:"examples"`
		Matrix   map[string]map[string]bool `json:"matrix"`
		Log      map[string]json.RawMessage `json:"log"`
		Cases    []struct {
			Name   string          `json:"name"`
			Member *fixtureMember  `json:"member"`
			Event  json.RawMessage `json:"event"`
			Expect Authorization   `json:"expect"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(raw, &data); err != nil {
		t.Fatal(err)
	}
	reg, err := schema.NewRegistry(nil)
	if err != nil {
		t.Fatal(err)
	}
	decode := func(b []byte) *schema.Event {
		e, err := schema.DecodeEvent(b)
		if err != nil {
			t.Fatal(err)
		}
		return e
	}
	lookup := func(id string) (*schema.Event, bool) {
		b, ok := data.Log[id]
		if !ok {
			return nil, false
		}
		return decode(b), true
	}

	for role, row := range data.Matrix {
		for name, allowed := range row {
			t.Run(role+" "+name, func(t *testing.T) {
				got := AuthorizeEvent(decode(data.Examples[name]), &Membership{Role: role}, reg, lookup, nil)
				if got.OK != allowed {
					t.Errorf("got %+v, want ok=%v", got, allowed)
				}
			})
		}
	}
	if len(data.Matrix) != len(reg.Roles()) {
		t.Errorf("the matrix covers %d roles, permissions.json has %d", len(data.Matrix), len(reg.Roles()))
	}
	for _, c := range data.Cases {
		t.Run(c.Name, func(t *testing.T) {
			got := AuthorizeEvent(decode(c.Event), c.Member.toMembership(t), reg, lookup, nil)
			if got != c.Expect {
				t.Errorf("got %+v, want %+v", got, c.Expect)
			}
		})
	}
}

func TestCan(t *testing.T) {
	roles := map[string][]string{"owner": {"members.manage"}}
	if !Can(Membership{Role: "owner"}, "members.manage", "2025-06-01T10:00:00Z", roles) {
		t.Error("owner should manage members")
	}
	if Can(Membership{Role: "owner"}, "members.manage", "not a date", roles) {
		t.Error("an invalid date never grants access")
	}
}
