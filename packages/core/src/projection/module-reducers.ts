// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Runs modules' declarative projections, writing to module_records. */
import type { DeclarativeProjection, ProjectionOp, ValueRef } from '@farm-register/module-sdk';
import type { FarmEvent } from '../events.ts';
import { getPath } from '../paths.ts';
import { recordKey, type ProjectionState } from './state.ts';

function resolve(ref: ValueRef, event: FarmEvent): unknown {
  return 'literal' in ref ? ref.literal : getPath(event, ref.path);
}

function recordIds(p: DeclarativeProjection, event: FarmEvent): { id: string; subject?: string }[] {
  const key = p.record.key;
  if (key === 'event') return [{ id: event.id }];
  if (key === 'subject') {
    return event.subjects.filter((s) => !p.record.subjectKind || s.kind === p.record.subjectKind).map((s) => ({ id: s.id, subject: s.id }));
  }
  if ('paths' in key) {
    // The first value names the subject and must be there; a later one missing is null (an item's stock without a lot number).
    // With `subjectKind`, the entry's subject of that kind leads, wherever it is in the list.
    const lead = p.record.subjectKind ? [event.subjects.find((s) => s.kind === p.record.subjectKind)?.id ?? null] : [];
    const values = [...lead, ...key.paths.map((path) => {
      const v = getPath(event, path);
      return typeof v === 'string' && v !== '' ? v : null;
    })];
    if (typeof values[0] !== 'string') return [];
    // JSON keeps the parts apart whatever they contain (a lot number with a slash).
    return [{ id: JSON.stringify(values), subject: values[0] as string }];
  }
  const value = getPath(event, key.path);
  return typeof value === 'string' ? [{ id: value, subject: value }] : [];
}

function applyOp(data: Record<string, unknown>, op: ProjectionOp, event: FarmEvent): void {
  switch (op.op) {
    case 'set':
      data[op.field] = resolve(op.value, event);
      return;
    case 'append': {
      const list = Array.isArray(data[op.field]) ? (data[op.field] as unknown[]) : [];
      list.push(resolve(op.value, event));
      data[op.field] = list;
      return;
    }
    case 'count':
      data[op.field] = (typeof data[op.field] === 'number' ? (data[op.field] as number) : 0) + 1;
      return;
    case 'sum':
    case 'min':
    case 'max': {
      const raw = resolve(op.value, event);
      const v = op.op === 'sum' && typeof raw === 'number' ? raw * (op.factor ?? 1) : raw;
      if (typeof v !== 'number' || Number.isNaN(v)) return;
      const current = data[op.field];
      if (typeof current !== 'number') data[op.field] = v;
      // Rounded to 9 decimals: 2.5 + 3.1 + 2.8 is 8.4, not 8.399999999999999.
      else if (op.op === 'sum') data[op.field] = Math.round((current + v) * 1e9) / 1e9;
      else data[op.field] = op.op === 'min' ? Math.min(current, v) : Math.max(current, v);
      return;
    }
  }
}

export function applyModuleProjections(
  state: ProjectionState,
  event: FarmEvent,
  projections: readonly (DeclarativeProjection & { moduleId: string })[],
): void {
  for (const p of projections) {
    if (!p.on.includes(event.type)) continue;
    // With `each`, once per element of the list, which the paths read as `element.<field>`.
    const list = p.each ? getPath(event, p.each) : undefined;
    const views: FarmEvent[] = p.each ? (Array.isArray(list) ? list.map((element) => ({ ...event, element }) as FarmEvent) : []) : [event];
    for (const view of views) applyOne(state, view, p);
  }
}

function applyOne(state: ProjectionState, event: FarmEvent, p: DeclarativeProjection & { moduleId: string }): void {
  for (const { id, subject } of recordIds(p, event)) {
    if (p.species) {
      const s = subject ? state.subjects.get(subject) : undefined;
      if (s?.kind !== 'animal' || !p.species.includes(s.species)) continue;
    }
    const key = recordKey(p.moduleId, p.record.kind, id);
    let record = state.records.get(key);
    if (!record) {
      record = { module_id: p.moduleId, kind: p.record.kind, id, ...(subject ? { subject } : {}), data: {} };
      state.records.set(key, record);
    }
    for (const op of p.ops) applyOp(record.data, op, event);
  }
}
