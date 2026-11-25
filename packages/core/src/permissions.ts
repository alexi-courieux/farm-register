// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Permission model (docs/adr/0005-permission-model.md). Pure functions, so the app
 * (offline) and the server apply exactly the same rules.
 */
import type { FarmEvent } from './events.ts';
import { PERMISSIONS } from './generated/schemas.ts';
import { getPath } from './paths.ts';
import type { Registry } from './registry.ts';

export type Role = keyof typeof PERMISSIONS.roles;
export const ROLES = Object.keys(PERMISSIONS.roles) as Role[];

/** Default scopes of each role. A farm owner can adjust them (pass `roles` to `can`). */
export const DEFAULT_ROLES: Readonly<Record<string, readonly string[]>> = PERMISSIONS.roles;

/** A person's access to one farm. */
export interface Membership {
  role: string;
  /** Replaces the role's scopes when set (custom access). */
  scopes?: readonly string[];
  /** ISO date-times. Access is valid from valid_from (inclusive) to valid_until (exclusive). */
  valid_from?: string;
  valid_until?: string;
  revoked_at?: string;
}

export function scopesOf(member: Membership, roles: Readonly<Record<string, readonly string[]>> = DEFAULT_ROLES): readonly string[] {
  return member.scopes ?? roles[member.role] ?? [];
}

/** Whether the membership was active at `at` (an ISO date-time). */
export function isActiveAt(member: Membership, at: string): boolean {
  const t = Date.parse(at);
  if (Number.isNaN(t)) return false;
  if (member.valid_from && t < Date.parse(member.valid_from)) return false;
  if (member.valid_until && t >= Date.parse(member.valid_until)) return false;
  if (member.revoked_at && t >= Date.parse(member.revoked_at)) return false;
  return true;
}

/** Can this member use `scope` at time `at`? */
export function can(
  member: Membership,
  scope: string,
  at: string,
  roles: Readonly<Record<string, readonly string[]>> = DEFAULT_ROLES,
): boolean {
  return isActiveAt(member, at) && scopesOf(member, roles).includes(scope);
}

export type ScopeResolution = { ok: true; scope: string } | { ok: false; reason: 'unknown_event_type' | 'target_not_found' };

/**
 * The scope needed to record `event`. For corrections and voids it is the scope of
 * the target event (as it was recorded), so a vet can correct a treatment but not a sale.
 */
export function requiredScope(
  event: Pick<FarmEvent, 'type' | 'payload'>,
  registry: Registry,
  getEvent: (id: string) => Pick<FarmEvent, 'type' | 'payload'> | undefined = () => undefined,
): ScopeResolution {
  const info = registry.eventType(event.type);
  if (!info) return { ok: false, reason: 'unknown_event_type' };
  if (info.scope.scope === '$target') {
    const targetId = event.payload['target_event_id'];
    const target = typeof targetId === 'string' ? getEvent(targetId) : undefined;
    if (!target || target.type === event.type) return { ok: false, reason: 'target_not_found' };
    return requiredScope(target, registry, getEvent);
  }
  for (const rule of info.scope.when ?? []) {
    if (rule.in.includes(getPath(event.payload, rule.field) as never)) return { ok: true, scope: rule.scope };
  }
  return { ok: true, scope: info.scope.scope };
}

export type Authorization =
  | { ok: true; scope: string }
  | { ok: false; reason: 'unknown_event_type' | 'target_not_found' | 'not_a_member' | 'inactive_membership' | 'missing_scope'; scope?: string };

/** Whether `member` may have recorded `event`, checked at its occurred_at (as the server does). */
export function authorizeEvent(
  event: Pick<FarmEvent, 'type' | 'payload' | 'occurred_at'>,
  member: Membership | undefined,
  registry: Registry,
  options: { getEvent?: (id: string) => Pick<FarmEvent, 'type' | 'payload'> | undefined; roles?: Readonly<Record<string, readonly string[]>> } = {},
): Authorization {
  const resolved = requiredScope(event, registry, options.getEvent);
  if (!resolved.ok) return resolved;
  if (!member) return { ok: false, reason: 'not_a_member', scope: resolved.scope };
  if (!isActiveAt(member, event.occurred_at)) return { ok: false, reason: 'inactive_membership', scope: resolved.scope };
  if (!scopesOf(member, options.roles).includes(resolved.scope)) return { ok: false, reason: 'missing_scope', scope: resolved.scope };
  return { ok: true, scope: resolved.scope };
}
