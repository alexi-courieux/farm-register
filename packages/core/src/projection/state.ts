// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Current state computed from the event log. Always rebuildable; never edited directly. */

export interface Identifier {
  scheme: string;
  value: string;
  carrier?: string;
  assigned_at: string;
  /** Set when a later identification replaced it (lost tag). */
  replaced_at?: string;
}

export type AnimalStatus = 'present' | 'away' | 'exited' | 'stillborn';

export interface AnimalState {
  kind: 'animal';
  id: string;
  species: string;
  sex: 'female' | 'male' | 'unknown';
  birth_date?: string;
  breed?: string;
  name?: string;
  dam_id?: string;
  sire_id?: string;
  origin?: string;
  registered_at: string;
  status: AnimalStatus;
  exit?: { cause: string; at: string; party_id?: string };
  /** Earlier exits of an animal that came back (bought back, found), oldest first. */
  past_exits: { cause: string; at: string; party_id?: string; returned_at: string }[];
  identifiers: Identifier[];
  group_ids: string[];
  offspring_ids: string[];
  birth_weight_kg?: number;
  /** Number of kiddings or calvings (one birth event each). */
  parturitions: number;
  last_parturition_at?: string;
  breeding?: { at: string; method: string; sire_id?: string; sire_ref?: string; expected_due_date?: string };
  pregnancy?: { at: string; result: string; foetus_count?: number; expected_due_date?: string };
  weaned_at?: string;
  dried_off_at?: string;
  weight?: { kg: number; at: string };
  treatment_count: number;
  /** Latest withdrawal end dates over all treatments (YYYY-MM-DD). */
  withdrawal: { meat_until?: string; milk_until?: string };
  /** Latest vaccination per disease (or product when no disease is given). */
  vaccinations: Record<string, { at: string; product_name: string; next_due_on?: string }>;
  attributes: Record<string, unknown>;
  /** Effective events about this animal, in replay order (the timeline). */
  event_ids: string[];
}

export interface GroupState {
  kind: 'group';
  id: string;
  name: string;
  registered_at: string;
  member_ids: string[];
  event_ids: string[];
}

export interface PartyState {
  kind: 'party';
  id: string;
  name: string;
  roles: string[];
  holding_number?: string;
  address?: Record<string, string>;
  phone?: string;
  email?: string;
  notes?: string;
  event_ids: string[];
}

export type SubjectState = AnimalState | GroupState | PartyState;

/** A row of the generic module_records table, written by declarative projections. */
export interface ModuleRecord {
  module_id: string;
  kind: string;
  id: string;
  subject?: string;
  data: Record<string, unknown>;
}

/** Something odd in the log, shown for review. Events are never dropped for it. */
export interface ProjectionIssue {
  event_id: string;
  code:
    | 'target_not_found'
    | 'cannot_correct_correction'
    | 'unknown_subject'
    | 'already_registered'
    | 'event_after_exit'
    | 'dam_not_female'
    | 'duplicate_identifier';
  subject_id?: string;
}

export interface ProjectionState {
  subjects: Map<string, SubjectState>;
  /** Keyed `<module_id>/<kind>/<id>`. */
  records: Map<string, ModuleRecord>;
  issues: ProjectionIssue[];
  /** Events whose type is unknown or belongs to a disabled module: kept in the log, not projected. */
  ignored_event_ids: string[];
  /** Original event id → id of the correction applied to it. */
  corrected_by: Map<string, string>;
  /**
   * Reminders marked done for the whole farm (core.reminder_done, ADR 0012): key → the scope the
   * mark declared. A mark counts only if that is the scope the reminder needs (`isReminderDone`).
   */
  reminders_done: Map<string, string>;
}

export function recordKey(moduleId: string, kind: string, id: string): string {
  return `${moduleId}/${kind}/${id}`;
}
