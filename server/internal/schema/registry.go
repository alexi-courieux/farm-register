// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Package schema knows every event type a farm can record, from the same JSON files the app
// uses (copied into generated/ by `pnpm codegen`), and validates events against them (ADR 0009).
package schema

import (
	"bytes"
	"embed"
	"encoding/json"
	"fmt"
	"io/fs"
	"path"
	"regexp"
	"sort"
	"strings"

	"github.com/santhosh-tekuri/jsonschema/v6"
)

//go:embed generated
var files embed.FS

const (
	defsURL     = "urn:farm-register:schema:defs"
	envelopeURL = "urn:farm-register:schema:envelope"
)

// ScopeRule is the user scope an event type needs, which may depend on one payload field.
// In JSON it is either a scope name or {scope, when}. Scope "$target" means the scope of the
// event a correction or void targets.
type ScopeRule struct {
	Scope string      `json:"scope"`
	When  []ScopeWhen `json:"when,omitempty"`
}

type ScopeWhen struct {
	Field string `json:"field"`
	In    []any  `json:"in"`
	Scope string `json:"scope"`
}

func (r *ScopeRule) UnmarshalJSON(b []byte) error {
	var s string
	if err := json.Unmarshal(b, &s); err == nil {
		*r = ScopeRule{Scope: s}
		return nil
	}
	type plain ScopeRule
	return json.Unmarshal(b, (*plain)(r))
}

type Bound struct {
	Min *int `json:"min,omitempty"`
	Max *int `json:"max,omitempty"`
}

// SubjectRules says which subjects an event accepts. Kinds not listed are rejected.
type SubjectRules struct {
	Kinds map[string]Bound `json:"kinds"`
	Min   *int             `json:"min,omitempty"`
	Max   *int             `json:"max,omitempty"`
}

// EventType is everything the server knows about one event type, core or module.
type EventType struct {
	Type            string
	ModuleID        string
	SchemaVersion   int
	Subjects        SubjectRules
	Scope           ScopeRule
	RequiredForKind map[string][]string
	schema          *jsonschema.Schema
}

// Permissions is schema/permissions.json.
type Permissions struct {
	Scopes     map[string]string    `json:"scopes"`
	Roles      map[string][]string  `json:"roles"`
	EventTypes map[string]ScopeRule `json:"event_types"`
}

// ModuleEvent is one event type a module declares (EventTypeDefinition in module-sdk).
type ModuleEvent struct {
	Schema        json.RawMessage `json:"schema"`
	SchemaVersion int             `json:"schemaVersion"`
	Scope         ScopeRule       `json:"scope"`
	Subjects      SubjectRules    `json:"subjects"`
}

// Module is the declarative part of a module manifest the server uses. It never runs module code.
type Module struct {
	ID         string                 `json:"id"`
	Version    string                 `json:"version"`
	APIVersion int                    `json:"apiVersion"`
	DependsOn  []string               `json:"dependsOn,omitempty"`
	Scopes     map[string]string      `json:"scopes,omitempty"`
	Events     map[string]ModuleEvent `json:"events,omitempty"`
}

// SupportedAPIVersions are the module contract versions this server accepts (MODULE_API_VERSION in module-sdk).
var SupportedAPIVersions = []int{0}

// Registry holds the event types of core plus a farm's enabled modules. Safe for concurrent use.
type Registry struct {
	Permissions Permissions
	types       map[string]*EventType
	envelope    *jsonschema.Schema
	scopes      map[string]bool
}

var moduleID = regexp.MustCompile(`^[a-z][a-z0-9_]*$`)

func readJSON(name string) (any, []byte, error) {
	b, err := files.ReadFile(path.Join("generated", name))
	if err != nil {
		return nil, nil, err
	}
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(b))
	return doc, b, err
}

func newCompiler() *jsonschema.Compiler {
	c := jsonschema.NewCompiler()
	c.DefaultDraft(jsonschema.Draft2020)
	c.AssertFormat()
	return c
}

// NewRegistry builds the registry for core and the given modules. It reports every problem at once.
func NewRegistry(modules []Module) (*Registry, error) {
	c := newCompiler()
	r := &Registry{types: map[string]*EventType{}}

	defs, _, err := readJSON("defs.json")
	if err != nil {
		return nil, err
	}
	env, _, err := readJSON("envelope.json")
	if err != nil {
		return nil, err
	}
	_, permBytes, err := readJSON("permissions.json")
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(permBytes, &r.Permissions); err != nil {
		return nil, fmt.Errorf("permissions.json: %w", err)
	}
	if err := c.AddResource(defsURL, defs); err != nil {
		return nil, err
	}
	if err := c.AddResource(envelopeURL, env); err != nil {
		return nil, err
	}
	if r.envelope, err = c.Compile(envelopeURL); err != nil {
		return nil, fmt.Errorf("envelope: %w", err)
	}

	entries, err := fs.ReadDir(files, "generated/core")
	if err != nil {
		return nil, err
	}
	for _, e := range entries {
		doc, raw, err := readJSON("core/" + e.Name())
		if err != nil {
			return nil, err
		}
		var meta struct {
			ID              string              `json:"$id"`
			Type            string              `json:"x-event-type"`
			Version         int                 `json:"x-schema-version"`
			Subjects        SubjectRules        `json:"x-subjects"`
			RequiredForKind map[string][]string `json:"x-required-for-kind"`
		}
		if err := json.Unmarshal(raw, &meta); err != nil {
			return nil, fmt.Errorf("%s: %w", e.Name(), err)
		}
		if err := c.AddResource(meta.ID, doc); err != nil {
			return nil, err
		}
		sch, err := c.Compile(meta.ID)
		if err != nil {
			return nil, fmt.Errorf("%s: %w", meta.Type, err)
		}
		r.types[meta.Type] = &EventType{
			Type: meta.Type, ModuleID: "core", SchemaVersion: meta.Version, Subjects: meta.Subjects,
			Scope: r.Permissions.EventTypes[meta.Type], RequiredForKind: meta.RequiredForKind, schema: sch,
		}
	}

	r.scopes = map[string]bool{}
	for s := range r.Permissions.Scopes {
		r.scopes[s] = true
	}
	var problems []string
	seen := map[string]bool{}
	for _, m := range modules {
		if !moduleID.MatchString(m.ID) || m.ID == "core" {
			problems = append(problems, fmt.Sprintf("%q: invalid module id", m.ID))
			continue
		}
		if seen[m.ID] {
			problems = append(problems, m.ID+": listed twice")
			continue
		}
		seen[m.ID] = true
		if !containsInt(SupportedAPIVersions, m.APIVersion) {
			problems = append(problems, fmt.Sprintf("%s: apiVersion %d is not supported", m.ID, m.APIVersion))
			continue
		}
		scopes := map[string]bool{}
		for s := range r.Permissions.Scopes {
			scopes[s] = true
		}
		for s := range m.Scopes {
			if !strings.HasPrefix(s, m.ID+".") {
				problems = append(problems, fmt.Sprintf("%s: scope %s must start with %s.", m.ID, s, m.ID))
			}
			scopes[s] = true
			r.scopes[s] = true
		}
		for typ, def := range m.Events {
			if !strings.HasPrefix(typ, m.ID+".") || !moduleID.MatchString(strings.TrimPrefix(typ, m.ID+".")) {
				problems = append(problems, fmt.Sprintf("%s: event type %s must be %s.<event>", m.ID, typ, m.ID))
				continue
			}
			for _, s := range append([]string{def.Scope.Scope}, scopesOfWhen(def.Scope.When)...) {
				if !scopes[s] {
					problems = append(problems, fmt.Sprintf("%s: unknown scope %s", typ, s))
				}
			}
			var doc map[string]any
			if err := json.Unmarshal(def.Schema, &doc); err != nil {
				problems = append(problems, fmt.Sprintf("%s: schema: %v", typ, err))
				continue
			}
			// Without its $id, so a module schema can't clash with another one or with core (as in the app).
			delete(doc, "$id")
			stripped, _ := json.Marshal(doc)
			parsed, _ := jsonschema.UnmarshalJSON(bytes.NewReader(stripped))
			url := "urn:farm-register:module-event:" + typ
			if err := c.AddResource(url, parsed); err != nil {
				problems = append(problems, fmt.Sprintf("%s: %v", typ, err))
				continue
			}
			sch, err := c.Compile(url)
			if err != nil {
				problems = append(problems, fmt.Sprintf("%s: %v", typ, err))
				continue
			}
			r.types[typ] = &EventType{Type: typ, ModuleID: m.ID, SchemaVersion: def.SchemaVersion, Subjects: def.Subjects, Scope: def.Scope, schema: sch}
		}
	}
	for _, m := range modules {
		for _, dep := range m.DependsOn {
			if !seen[dep] {
				problems = append(problems, fmt.Sprintf("%s: depends on %s, which is not enabled", m.ID, dep))
			}
		}
	}
	if len(problems) > 0 {
		sort.Strings(problems)
		return nil, fmt.Errorf("invalid modules:\n- %s", strings.Join(problems, "\n- "))
	}
	return r, nil
}

func scopesOfWhen(when []ScopeWhen) []string {
	out := make([]string, 0, len(when))
	for _, w := range when {
		out = append(out, w.Scope)
	}
	return out
}

func containsInt(list []int, v int) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

// EventType returns the event type, or nil if no enabled module provides it.
func (r *Registry) EventType(typ string) *EventType { return r.types[typ] }

// KnownScope reports whether a scope exists: a core one or one an enabled module declares.
func (r *Registry) KnownScope(scope string) bool { return r.scopes[scope] }

// Roles are the default scopes of each role.
func (r *Registry) Roles() map[string][]string { return r.Permissions.Roles }
