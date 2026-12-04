// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

package schema

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/santhosh-tekuri/jsonschema/v6"
	"github.com/santhosh-tekuri/jsonschema/v6/kind"
	"golang.org/x/text/language"
	"golang.org/x/text/message"
)

var englishPrinter = message.NewPrinter(language.English)

type Subject struct {
	Kind string `json:"kind"`
	ID   string `json:"id"`
}

type Attachment struct {
	ID        string `json:"id"`
	MediaType string `json:"media_type"`
	Name      string `json:"name,omitempty"`
	SizeBytes *int64 `json:"size_bytes,omitempty"`
	SHA256    string `json:"sha256,omitempty"`
}

// Event is the envelope (schema/events/envelope.json). Payload numbers are json.Number.
type Event struct {
	ID            string         `json:"id"`
	FarmID        string         `json:"farm_id"`
	Type          string         `json:"type"`
	SchemaVersion int            `json:"schema_version"`
	OccurredAt    string         `json:"occurred_at"`
	RecordedAt    string         `json:"recorded_at"`
	DeviceID      string         `json:"device_id"`
	Author        string         `json:"author"`
	Subjects      []Subject      `json:"subjects"`
	Payload       map[string]any `json:"payload"`
	Attachments   []Attachment   `json:"attachments,omitempty"`
}

// DecodeEvent reads an event, keeping payload numbers exact.
func DecodeEvent(raw []byte) (*Event, error) {
	d := json.NewDecoder(bytes.NewReader(raw))
	d.UseNumber()
	var e Event
	if err := d.Decode(&e); err != nil {
		return nil, err
	}
	return &e, nil
}

// Issue is one reason an event is invalid. Codes match packages/core/src/validation.ts.
type Issue struct {
	Code    string `json:"code"`
	Message string `json:"message"`
	Path    string `json:"path,omitempty"`
}

// Lookup finds an event of the same farm's log by id.
type Lookup func(id string) (*Event, bool)

// Validate checks one raw event against the envelope, its type's payload schema and the rules
// both the app and the server apply (ADR 0009). On success it returns the decoded event.
// Module rules that only the app applies (species, identifier formats, field requirements) are
// not checked here: the server is never stricter than the device.
func (r *Registry) Validate(raw []byte, lookup Lookup) (*Event, []Issue) {
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(raw))
	if err != nil {
		return nil, []Issue{{Code: "invalid_envelope", Message: "not JSON: " + err.Error()}}
	}
	if err := r.envelope.Validate(doc); err != nil {
		return nil, schemaIssues(err, "", "invalid_envelope")
	}
	ev, err := DecodeEvent(raw)
	if err != nil {
		return nil, []Issue{{Code: "invalid_envelope", Message: err.Error()}}
	}
	info := r.EventType(ev.Type)
	if info == nil {
		return ev, []Issue{{Code: "unknown_event_type", Message: "Unknown or disabled event type " + ev.Type, Path: "/type"}}
	}
	if ev.SchemaVersion > info.SchemaVersion {
		return ev, []Issue{{Code: "newer_schema_version", Message: fmt.Sprintf("%s v%d is newer than this server supports (v%d)", ev.Type, ev.SchemaVersion, info.SchemaVersion), Path: "/schema_version"}}
	}

	var issues []Issue
	payloadDoc := doc.(map[string]any)["payload"]
	issues = append(issues, r.validatePayloadDoc(info, payloadDoc, "/payload")...)
	issues = append(issues, checkSubjects(ev, info)...)
	if len(ev.Subjects) > 0 {
		for _, field := range info.RequiredForKind[ev.Subjects[0].Kind] {
			if !IsPresent(ev.Payload[field]) {
				issues = append(issues, Issue{Code: "missing_field", Message: fmt.Sprintf("/payload/%s is required for a %s", field, ev.Subjects[0].Kind), Path: "/payload/" + field})
			}
		}
	}
	if len(issues) > 0 {
		return ev, issues
	}
	return ev, r.checkDomain(ev, lookup)
}

func (r *Registry) validatePayloadDoc(info *EventType, payload any, prefix string) []Issue {
	if err := info.schema.Validate(payload); err != nil {
		return schemaIssues(err, prefix, "invalid_payload")
	}
	return nil
}

// validatePayload validates a payload decoded with UseNumber (as in Event.Payload).
func (r *Registry) validatePayload(typ string, payload any, prefix string) []Issue {
	info := r.EventType(typ)
	if info == nil {
		return []Issue{{Code: "unknown_event_type", Message: "Unknown event type " + typ}}
	}
	b, err := json.Marshal(payload)
	if err != nil {
		return []Issue{{Code: "invalid_payload", Message: err.Error(), Path: prefix}}
	}
	doc, err := jsonschema.UnmarshalJSON(bytes.NewReader(b))
	if err != nil {
		return []Issue{{Code: "invalid_payload", Message: err.Error(), Path: prefix}}
	}
	return r.validatePayloadDoc(info, doc, prefix)
}

func schemaIssues(err error, prefix, code string) []Issue {
	var ve *jsonschema.ValidationError
	if !errors.As(err, &ve) {
		return []Issue{{Code: code, Message: err.Error(), Path: prefix}}
	}
	var out []Issue
	for _, leaf := range leaves(ve) {
		ptr := prefix
		if len(leaf.InstanceLocation) > 0 {
			ptr += "/" + strings.Join(leaf.InstanceLocation, "/")
		}
		// A missing property is reported on its parent object: point at each property, as the app does.
		if req, ok := leaf.ErrorKind.(*kind.Required); ok {
			for _, name := range req.Missing {
				out = append(out, Issue{Code: code, Message: fmt.Sprintf("%s/%s is required", ptr, name), Path: ptr + "/" + name})
			}
			continue
		}
		out = append(out, Issue{Code: code, Message: fmt.Sprintf("%s %s", orSlash(ptr), leaf.ErrorKind.LocalizedString(englishPrinter)), Path: ptr})
	}
	if len(out) == 0 {
		out = []Issue{{Code: code, Message: ve.Error(), Path: prefix}}
	}
	return out
}

func leaves(ve *jsonschema.ValidationError) []*jsonschema.ValidationError {
	if len(ve.Causes) == 0 {
		return []*jsonschema.ValidationError{ve}
	}
	var out []*jsonschema.ValidationError
	for _, c := range ve.Causes {
		out = append(out, leaves(c)...)
	}
	return out
}

func orSlash(p string) string {
	if p == "" {
		return "/"
	}
	return p
}

func checkSubjects(ev *Event, info *EventType) []Issue {
	var issues []Issue
	rules := info.Subjects
	counts := map[string]int{}
	ids := map[string]bool{}
	var order []string
	for _, s := range ev.Subjects {
		if counts[s.Kind] == 0 {
			order = append(order, s.Kind)
		}
		counts[s.Kind]++
		if ids[s.ID] {
			issues = append(issues, Issue{Code: "duplicate_subject", Message: "Subject " + s.ID + " is listed twice", Path: "/subjects"})
		}
		ids[s.ID] = true
	}
	// A correction or void carries the subjects of the event it targets, whatever their kind
	// (a stock item, a kind a plugin declares), so the schema's core kinds don't limit it.
	anyKind := info.Type == "core.correction" || info.Type == "core.void"
	for _, kind := range order {
		if _, ok := rules.Kinds[kind]; !ok && !anyKind {
			issues = append(issues, Issue{Code: "subject_kind_not_allowed", Message: fmt.Sprintf("%s does not accept subjects of kind %s", info.Type, kind), Path: "/subjects"})
		}
	}
	for kind, b := range rules.Kinds {
		n := counts[kind]
		if b.Min != nil && n < *b.Min {
			issues = append(issues, Issue{Code: "too_few_subjects", Message: fmt.Sprintf("%s needs at least %d %s subject(s)", info.Type, *b.Min, kind), Path: "/subjects"})
		}
		if b.Max != nil && n > *b.Max {
			issues = append(issues, Issue{Code: "too_many_subjects", Message: fmt.Sprintf("%s accepts at most %d %s subject(s)", info.Type, *b.Max, kind), Path: "/subjects"})
		}
	}
	total := len(ev.Subjects)
	if rules.Min != nil && total < *rules.Min {
		issues = append(issues, Issue{Code: "too_few_subjects", Message: fmt.Sprintf("%s needs at least %d subject(s)", info.Type, *rules.Min), Path: "/subjects"})
	}
	if rules.Max != nil && total > *rules.Max {
		issues = append(issues, Issue{Code: "too_many_subjects", Message: fmt.Sprintf("%s accepts at most %d subject(s)", info.Type, *rules.Max), Path: "/subjects"})
	}
	return issues
}

// birthSubjectsMatch: a birth's subjects are exactly its dam and every offspring, once each.
func birthSubjectsMatch(payload map[string]any, subjects []Subject) bool {
	dam, _ := payload["dam_id"].(string)
	expected := map[string]bool{dam: true}
	offspring, _ := payload["offspring"].([]any)
	for _, o := range offspring {
		m, _ := o.(map[string]any)
		id, _ := m["id"].(string)
		expected[id] = true
	}
	actual := map[string]bool{}
	for _, s := range subjects {
		actual[s.ID] = true
	}
	if len(expected) != len(offspring)+1 || len(actual) != len(subjects) || len(actual) != len(expected) {
		return false
	}
	for id := range expected {
		if !actual[id] {
			return false
		}
	}
	return true
}

func (r *Registry) checkDomain(ev *Event, lookup Lookup) []Issue {
	var issues []Issue
	p := ev.Payload
	if ev.Type == "core.birth" && !birthSubjectsMatch(p, ev.Subjects) {
		issues = append(issues, Issue{Code: "birth_subjects_mismatch", Message: "Subjects must be the dam and every offspring, once each", Path: "/subjects"})
	}
	if ev.Type == "core.correction" || ev.Type == "core.void" {
		targetID, _ := p["target_event_id"].(string)
		var target *Event
		if lookup != nil {
			target, _ = lookup(targetID)
		}
		switch {
		case target == nil:
			issues = append(issues, Issue{Code: "target_not_found", Message: "The event to correct or void is not in the log", Path: "/payload/target_event_id"})
		case ev.Type == "core.correction" && (target.Type == "core.correction" || target.Type == "core.void"):
			issues = append(issues, Issue{Code: "cannot_correct_correction", Message: "Correct the original event instead, or void this correction", Path: "/payload/target_event_id"})
		case ev.Type == "core.correction":
			changes, _ := p["changes"].(map[string]any)
			newPayload, hasPayload := changes["payload"]
			if hasPayload {
				payloadIssues := r.validatePayload(target.Type, newPayload, "/payload/changes/payload")
				issues = append(issues, payloadIssues...)
				if len(payloadIssues) == 0 && target.Type == "core.birth" {
					subjects := target.Subjects
					if raw, ok := changes["subjects"]; ok {
						subjects = decodeSubjects(raw)
					}
					np, _ := newPayload.(map[string]any)
					if !birthSubjectsMatch(np, subjects) {
						issues = append(issues, Issue{Code: "birth_subjects_mismatch", Message: "Subjects must be the dam and every offspring, once each", Path: "/payload/changes/subjects"})
					}
				}
			}
		}
	}
	return issues
}

func decodeSubjects(raw any) []Subject {
	b, _ := json.Marshal(raw)
	var out []Subject
	_ = json.Unmarshal(b, &out)
	return out
}

// IsPresent: not missing, not an empty string, not an empty list (isPresent in packages/core).
func IsPresent(v any) bool {
	switch x := v.(type) {
	case nil:
		return false
	case string:
		return strings.TrimSpace(x) != ""
	case []any:
		return len(x) > 0
	}
	return true
}

// GetPath reads a dot path from a decoded JSON value (getPath in packages/core).
func GetPath(v any, path string) any {
	cur := v
	for _, part := range strings.Split(path, ".") {
		switch x := cur.(type) {
		case nil:
			return nil
		case []any:
			if part != "length" {
				return nil
			}
			cur = json.Number(fmt.Sprint(len(x)))
		case map[string]any:
			cur = x[part]
		default:
			return nil
		}
	}
	return cur
}
