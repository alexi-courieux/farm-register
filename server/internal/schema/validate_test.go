// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package schema

import (
	"encoding/json"
	"os"
	"reflect"
	"sort"
	"strings"
	"testing"
)

// The cases the TS kernel runs too (packages/core/src/shared-fixtures.test.ts).
func TestSharedValidationCases(t *testing.T) {
	raw, err := os.ReadFile("../../../schema/testdata/validation.json")
	if err != nil {
		t.Fatal(err)
	}
	var data struct {
		Base  map[string]json.RawMessage `json:"base"`
		Log   []json.RawMessage          `json:"log"`
		Cases []struct {
			Name   string                     `json:"name"`
			Event  map[string]json.RawMessage `json:"event"`
			Expect struct {
				OK    bool     `json:"ok"`
				Codes []string `json:"codes"`
				Paths []string `json:"paths"`
			} `json:"expect"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(raw, &data); err != nil {
		t.Fatal(err)
	}
	reg, err := NewRegistry(nil)
	if err != nil {
		t.Fatal(err)
	}
	log := map[string]*Event{}
	for _, b := range data.Log {
		e, err := DecodeEvent(b)
		if err != nil {
			t.Fatal(err)
		}
		log[e.ID] = e
	}
	lookup := func(id string) (*Event, bool) { e, ok := log[id]; return e, ok }

	for _, c := range data.Cases {
		t.Run(c.Name, func(t *testing.T) {
			merged := map[string]json.RawMessage{}
			for k, v := range data.Base {
				merged[k] = v
			}
			for k, v := range c.Event {
				merged[k] = v
			}
			b, _ := json.Marshal(merged)
			_, issues := reg.Validate(b, lookup)
			seen := map[string]bool{}
			codes := []string{}
			for _, i := range issues {
				if !seen[i.Code] {
					seen[i.Code] = true
					codes = append(codes, i.Code)
				}
			}
			sort.Strings(codes)
			if (len(issues) == 0) != c.Expect.OK || !reflect.DeepEqual(codes, c.Expect.Codes) {
				t.Errorf("got codes %v, want %v; issues: %+v", codes, c.Expect.Codes, issues)
			}
			if c.Expect.Paths != nil {
				paths := []string{}
				for _, i := range issues {
					paths = append(paths, i.Path)
				}
				sort.Strings(paths)
				if !reflect.DeepEqual(paths, c.Expect.Paths) {
					t.Errorf("got paths %v, want %v", paths, c.Expect.Paths)
				}
			}
		})
	}
}

func TestModuleEventTypes(t *testing.T) {
	dairy := Module{
		ID: "dairy", Version: "0.1.0", APIVersion: 0,
		Events: map[string]ModuleEvent{
			"dairy.milk_recorded": {
				Schema:        json.RawMessage(`{"$id":"urn:x","type":"object","required":["litres"],"properties":{"litres":{"type":"number","minimum":0}},"additionalProperties":false}`),
				SchemaVersion: 1,
				Scope:         ScopeRule{Scope: "production.write"},
				Subjects:      SubjectRules{Kinds: map[string]Bound{"animal": {}}},
			},
		},
	}
	reg, err := NewRegistry([]Module{dairy})
	if err != nil {
		t.Fatal(err)
	}
	ev := `{"id":"00000000-0000-7000-8000-000000000100","farm_id":"0190f000-0000-7000-8000-00000000f000","type":"dairy.milk_recorded","schema_version":1,"occurred_at":"2025-06-01T06:00:00Z","recorded_at":"2025-06-01T06:00:00Z","device_id":"d","author":"a","subjects":[{"kind":"animal","id":"00000000-0000-7000-8000-000000000001"}],"payload":{"litres":%s}}`
	if _, issues := reg.Validate([]byte(strings.Replace(ev, "%s", "3.5", 1)), nil); len(issues) > 0 {
		t.Errorf("valid milk record rejected: %+v", issues)
	}
	if _, issues := reg.Validate([]byte(strings.Replace(ev, "%s", "-1", 1)), nil); len(issues) != 1 || issues[0].Code != "invalid_payload" {
		t.Errorf("negative litres: %+v", issues)
	}

	bad := []Module{
		{ID: "core", APIVersion: 0},
		{ID: "cheese", APIVersion: 9},
		{ID: "lots", APIVersion: 0, DependsOn: []string{"dairy"}, Events: map[string]ModuleEvent{"other.x": {Schema: json.RawMessage(`{}`), Scope: ScopeRule{Scope: "register.write"}}}},
	}
	_, err = NewRegistry(bad)
	if err == nil {
		t.Fatal("expected problems")
	}
	for _, want := range []string{`"core": invalid module id`, "cheese: apiVersion 9", "lots: event type other.x", "lots: depends on dairy"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("missing problem %q in:\n%v", want, err)
		}
	}
}
