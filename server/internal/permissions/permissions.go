// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// Package permissions applies the permission model (ADR 0005) exactly as packages/core does:
// the cases in schema/testdata/permissions.json run against both.
package permissions

import (
	"encoding/json"
	"slices"
	"time"

	"github.com/alexi-courieux/farm-register/server/internal/schema"
)

// Membership is a person's access to one farm during one period.
type Membership struct {
	Role string
	// Scopes replaces the role's scopes when not nil (custom access).
	Scopes []string
	// Access is valid from ValidFrom (inclusive) to ValidUntil (exclusive), until RevokedAt.
	ValidFrom  *time.Time
	ValidUntil *time.Time
	RevokedAt  *time.Time
}

// ScopesOf returns the member's scopes: the custom ones, or the role's.
func ScopesOf(m Membership, roles map[string][]string) []string {
	if m.Scopes != nil {
		return m.Scopes
	}
	return roles[m.Role]
}

// IsActiveAt reports whether the membership was active at t.
func IsActiveAt(m Membership, t time.Time) bool {
	if m.ValidFrom != nil && t.Before(*m.ValidFrom) {
		return false
	}
	if m.ValidUntil != nil && !t.Before(*m.ValidUntil) {
		return false
	}
	if m.RevokedAt != nil && !t.Before(*m.RevokedAt) {
		return false
	}
	return true
}

// ParseTime reads an ISO 8601 date-time with an offset, as the envelope requires.
func ParseTime(s string) (time.Time, bool) {
	t, err := time.Parse(time.RFC3339Nano, s)
	return t, err == nil
}

// Can reports whether the member may use scope at the instant at (an ISO date-time).
func Can(m Membership, scope, at string, roles map[string][]string) bool {
	t, ok := ParseTime(at)
	return ok && IsActiveAt(m, t) && slices.Contains(ScopesOf(m, roles), scope)
}

// Reasons an event is not authorized. They match packages/core/src/permissions.ts.
const (
	UnknownEventType   = "unknown_event_type"
	TargetNotFound     = "target_not_found"
	NotAMember         = "not_a_member"
	InactiveMembership = "inactive_membership"
	MissingScope       = "missing_scope"
)

// RequiredScope returns the scope needed to record an event of this type and payload, or a reason
// it can't be known. Corrections and voids need the scope of their target, as it was recorded.
func RequiredScope(typ string, payload map[string]any, reg *schema.Registry, lookup schema.Lookup) (scope string, reason string) {
	info := reg.EventType(typ)
	if info == nil {
		return "", UnknownEventType
	}
	if info.Scope.Scope == "$target" {
		id, _ := payload["target_event_id"].(string)
		var target *schema.Event
		if lookup != nil {
			target, _ = lookup(id)
		}
		if target == nil || target.Type == typ {
			return "", TargetNotFound
		}
		return RequiredScope(target.Type, target.Payload, reg, lookup)
	}
	for _, rule := range info.Scope.When {
		value := schema.GetPath(payload, rule.Field)
		for _, candidate := range rule.In {
			if jsonEqual(value, candidate) {
				return rule.Scope, ""
			}
		}
	}
	return info.Scope.Scope, ""
}

// Authorization is the outcome of AuthorizeEvent. Scope is set whenever it could be resolved.
type Authorization struct {
	OK     bool   `json:"ok"`
	Reason string `json:"reason,omitempty"`
	Scope  string `json:"scope,omitempty"`
}

// AuthorizeEvent reports whether member (nil: no membership) may have recorded the event, checked
// at its occurred_at, as the server does on push.
func AuthorizeEvent(ev *schema.Event, member *Membership, reg *schema.Registry, lookup schema.Lookup, roles map[string][]string) Authorization {
	scope, reason := RequiredScope(ev.Type, ev.Payload, reg, lookup)
	if reason != "" {
		return Authorization{Reason: reason}
	}
	if member == nil {
		return Authorization{Reason: NotAMember, Scope: scope}
	}
	if roles == nil {
		roles = reg.Roles()
	}
	t, ok := ParseTime(ev.OccurredAt)
	if !ok || !IsActiveAt(*member, t) {
		return Authorization{Reason: InactiveMembership, Scope: scope}
	}
	if !slices.Contains(ScopesOf(*member, roles), scope) {
		return Authorization{Reason: MissingScope, Scope: scope}
	}
	return Authorization{OK: true, Scope: scope}
}

// jsonEqual compares two JSON scalars, whichever way their numbers were decoded.
func jsonEqual(a, b any) bool {
	na, aNum := number(a)
	nb, bNum := number(b)
	if aNum || bNum {
		return aNum && bNum && na == nb
	}
	return a == b
}

func number(v any) (float64, bool) {
	switch x := v.(type) {
	case json.Number:
		f, err := x.Float64()
		return f, err == nil
	case float64:
		return x, true
	case int:
		return float64(x), true
	}
	return 0, false
}
