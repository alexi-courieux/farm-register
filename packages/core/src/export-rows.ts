// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Generic export sections for modules (roadmap Phase 7b): rows from the events a module adds
 * (`rows: 'events'`) or from its records (`rows: 'records'`), so a module declares its exports
 * as data and the core knows nothing about stock, milk or cheese. Fields are documented on
 * `ExportSection` in `packages/module-sdk`. The same rules as the register: corrected rows say
 * so, struck-out events stay, marked, and nothing is erased.
 */
import type { ExportSection } from '@farm-register/module-sdk';
import { dateOf, type FarmEvent } from './events.ts';
import { effectiveEvents } from './projection/effective.ts';
import { project } from './projection/index.ts';
import type { ModuleRecord, ProjectionState } from './projection/state.ts';
import type { Registry } from './registry.ts';
import type { RegisterOptions, RegisterRow } from './register.ts';

const META = new Set(['core.correction', 'core.void']);

/** Scalars as they are, nested objects as `parent_child`, lists of scalars joined with commas. */
function flatten(prefix: string, value: unknown, out: RegisterRow): void {
  if (value === null || value === undefined) return;
  if (Array.isArray(value)) {
    if (value.every((v) => typeof v !== 'object' || v === null)) out[prefix] = value.join(', ');
    return;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) flatten(`${prefix}_${k}`, v, out);
    return;
  }
  out[prefix] = typeof value === 'boolean' ? (value ? 'yes' : '') : (value as string | number);
}

/** The name of a contact, group or record (a product) by id. */
function nameOf(id: unknown, state: ProjectionState): string | undefined {
  if (typeof id !== 'string') return undefined;
  const s = state.subjects.get(id);
  if (s && s.kind !== 'animal') return s.name;
  for (const r of state.records.values()) if (r.id === id && typeof r.data['name'] === 'string') return r.data['name'];
  return undefined;
}

/** The fields of the record that has this id (a product's record for a product's subject), as `<kind>_<field>`. */
function recordFields(state: ProjectionState, kind: string, id: string, out: RegisterRow): void {
  for (const r of state.records.values()) {
    if (r.kind !== kind || r.id !== id) continue;
    for (const [k, v] of Object.entries(r.data)) if (typeof v === 'string' || typeof v === 'number') out[`${kind}_${k}`] = v;
  }
}

const rowName = (r: RegisterRow) => String(r['item_name'] ?? r['name'] ?? '');

export function sectionRows(section: ExportSection, moduleId: string, log: readonly FarmEvent[], registry: Registry, options: RegisterOptions): RegisterRow[] {
  const rows = section.rows === 'events' ? eventRows(section, log, registry, options) : section.rows === 'records' ? recordRows(section, moduleId, log, registry, options) : [];
  return (section.where ?? []).reduce((kept, f) => kept.filter((r) => f.in.includes(String(r[f.field] ?? ''))), rows);
}

function eventRows(section: ExportSection, log: readonly FarmEvent[], registry: Registry, options: RegisterOptions): RegisterRow[] {
  const types = new Set(section.events);
  const { events: effective } = effectiveEvents(log);
  const state = project(log, registry);
  const effectiveIds = new Set(effective.map((e) => e.id));
  const correctionReason = new Map<string, string>();
  const voidReason = new Map<string, string>();
  for (const e of log) {
    const target = e.payload['target_event_id'];
    if (typeof target !== 'string') continue;
    if (e.type === 'core.correction') correctionReason.set(target, String(e.payload['reason'] ?? ''));
    if (e.type === 'core.void') voidReason.set(target, String(e.payload['reason'] ?? ''));
  }
  const voided = log.filter((e) => types.has(e.type) && !META.has(e.type) && !effectiveIds.has(e.id) && voidReason.has(e.id));
  return [...effective.filter((e) => types.has(e.type)).map((e) => ({ e, voided: false })), ...voided.map((e) => ({ e, voided: true }))]
    .filter(({ e }) => dateOf(e.occurred_at) <= options.to && (!options.from || dateOf(e.occurred_at) >= options.from))
    .toSorted((a, b) => a.e.occurred_at.localeCompare(b.e.occurred_at) || a.e.id.localeCompare(b.e.id))
    .map(({ e, voided: isVoided }) => {
      const row: RegisterRow = { date: dateOf(e.occurred_at), type: e.type };
      for (const [k, v] of Object.entries(e.payload)) flatten(k, v, row);
      for (const k of Object.keys(row)) {
        if (!k.endsWith('_id')) continue;
        const name = nameOf(row[k], state);
        if (name) row[`${k.slice(0, -3)}_name`] = name;
      }
      for (const s of e.subjects) {
        if (s.kind === 'animal') continue;
        if (s.kind === 'group') row['group_name'] = nameOf(s.id, state);
        else recordFields(state, s.kind, s.id, row);
      }
      row['reason_note'] = isVoided ? voidReason.get(e.id) : correctionReason.get(e.id);
      row['voided'] = isVoided ? 'yes' : undefined;
      return row;
    });
}

function recordRows(section: ExportSection, moduleId: string, log: readonly FarmEvent[], registry: Registry, options: RegisterOptions): RegisterRow[] {
  // The state on the last day of the period, like the inventory.
  const state = project(
    log.filter((e) => dateOf(e.occurred_at) <= options.to || META.has(e.type)),
    registry,
  );
  const own = [...state.records.values()].filter((r: ModuleRecord) => r.module_id === moduleId && r.kind === section.records);
  const rows = own.map((r) => {
    const row: RegisterRow = { id: r.id };
    for (const [k, v] of Object.entries(r.data)) if (typeof v === 'string' || typeof v === 'number') row[k] = v;
    if (r.subject) {
      for (const other of state.records.values()) {
        if (other.module_id !== moduleId || other.id !== r.subject || other.kind === r.kind) continue;
        for (const [k, v] of Object.entries(other.data)) if (typeof v === 'string' || typeof v === 'number') row[`${other.kind}_${k}`] = v;
      }
    }
    return row;
  });
  return rows.toSorted((a, b) => rowName(a).localeCompare(rowName(b)) || String(a['lot_number'] ?? '').localeCompare(String(b['lot_number'] ?? '')) || String(a['id']).localeCompare(String(b['id'])));
}
