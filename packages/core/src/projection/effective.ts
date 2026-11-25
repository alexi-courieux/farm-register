// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Applies corrections and voids to the raw log. The log itself never changes:
 * this builds the view projections replay.
 *
 * - A void cancels its target. Voiding a void or a correction cancels that one instead.
 * - A correction replaces the payload, occurred_at and/or subjects of its target.
 *   When an event has several active corrections, the latest recorded one wins
 *   (by recorded_at, then id); corrections don't stack.
 * - Corrections of corrections are refused at validation; here they are reported.
 */
import { compareEvents, type FarmEvent, type SubjectRef } from '../events.ts';
import type { ProjectionIssue } from './state.ts';

const META = new Set(['core.correction', 'core.void']);

interface CorrectionChanges {
  payload?: Record<string, unknown>;
  occurred_at?: string;
  subjects?: SubjectRef[];
}

function byRecorded(a: FarmEvent, b: FarmEvent): number {
  const ta = Date.parse(a.recorded_at);
  const tb = Date.parse(b.recorded_at);
  if (ta !== tb) return ta - tb;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function effectiveEvents(log: readonly FarmEvent[]): { events: FarmEvent[]; issues: ProjectionIssue[]; correctedBy: Map<string, string> } {
  const issues: ProjectionIssue[] = [];
  const byId = new Map(log.map((e) => [e.id, e]));
  const voidsByTarget = new Map<string, FarmEvent[]>();
  const corrections: FarmEvent[] = [];

  for (const e of log) {
    if (e.type === 'core.void' || e.type === 'core.correction') {
      const target = e.payload['target_event_id'] as string;
      if (!byId.has(target)) {
        issues.push({ event_id: e.id, code: 'target_not_found' });
        continue;
      }
      if (e.type === 'core.void') voidsByTarget.set(target, [...(voidsByTarget.get(target) ?? []), e]);
      else corrections.push(e);
    }
  }

  const voidedMemo = new Map<string, boolean>();
  const isVoided = (id: string, depth = 0): boolean => {
    const cached = voidedMemo.get(id);
    if (cached !== undefined) return cached;
    // An event is voided if at least one void targeting it is itself not voided.
    const result = depth < 50 && (voidsByTarget.get(id) ?? []).some((v) => !isVoided(v.id, depth + 1));
    voidedMemo.set(id, result);
    return result;
  };

  const latestCorrection = new Map<string, FarmEvent>();
  for (const c of corrections.toSorted(byRecorded)) {
    if (isVoided(c.id)) continue;
    const targetId = c.payload['target_event_id'] as string;
    const target = byId.get(targetId) as FarmEvent;
    if (META.has(target.type)) {
      issues.push({ event_id: c.id, code: 'cannot_correct_correction' });
      continue;
    }
    latestCorrection.set(targetId, c);
  }

  const events: FarmEvent[] = [];
  const correctedBy = new Map<string, string>();
  for (const e of log) {
    if (META.has(e.type) || isVoided(e.id)) continue;
    const c = latestCorrection.get(e.id);
    if (!c) {
      events.push(e);
      continue;
    }
    const changes = c.payload['changes'] as CorrectionChanges;
    correctedBy.set(e.id, c.id);
    events.push({
      ...e,
      payload: changes.payload ?? e.payload,
      occurred_at: changes.occurred_at ?? e.occurred_at,
      subjects: changes.subjects ?? e.subjects,
    });
  }
  return { events: events.toSorted(compareEvents), issues, correctedBy };
}
