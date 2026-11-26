// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The events behind "Register an animal". An animal with a known mother and birth date is
 * recorded as her birth (`core.birth`), whatever the origin picked, so her kiddings/calvings
 * count it; if she already gave birth that day, the animal joins that birth as one more newborn
 * (a `core.correction`, as when a twin is added later). Any other animal is a plain
 * `core.subject_registered`.
 */
import { dateOf, effectiveEvents, type FarmEvent } from '@farm-register/core';
import type { EventDraft } from '@/data/farm-store';

export interface RegistrationForm {
  species: string;
  sex: string;
  birth_date: string;
  breed: string;
  name: string;
  origin: string;
  dam: string;
  sire: string;
}

/**
 * The breed to suggest for a young: its mother's, unless the father is known to be of another
 * breed, then the species' crossbred breed (none if the species has no such breed).
 */
export function suggestedBreed(damBreed: string | undefined, sireBreed: string | undefined, breeds: readonly { id: string; crossbred?: boolean }[]): string | undefined {
  if (!damBreed) return undefined;
  if (!sireBreed || sireBreed === damBreed) return damBreed;
  return breeds.find((b) => b.crossbred)?.id;
}

export type RegistrationPlan =
  | { ok: true; drafts: EventDraft[]; /** Where payload fields of the new animal sit, for mapping errors back to the form. */ fieldPath: string }
  | { ok: false; code: 'sire_mismatch'; birth: FarmEvent };

/**
 * @param at when the registration is recorded (ISO date-time).
 * @param birthAt when the birth happened (ISO date-time on `form.birth_date`).
 * @param correctionReason the note kept on the existing birth when the animal joins it.
 */
export function registrationDrafts(form: RegistrationForm, id: string, log: readonly FarmEvent[], at: string, birthAt: string, correctionReason: string): RegistrationPlan {
  const subjects = [{ kind: 'animal', id }];
  const name = form.name.trim();

  if (!form.dam || !form.birth_date) {
    const payload = Object.fromEntries(
      Object.entries({ species: form.species, sex: form.sex, birth_date: form.birth_date, breed: form.breed, name, origin: form.origin, dam_id: form.dam, sire_id: form.sire }).filter(([, v]) => v),
    );
    return { ok: true, fieldPath: '/payload/', drafts: [{ type: 'core.subject_registered', occurred_at: at, subjects, payload }] };
  }

  const newborn = { id, sex: form.sex || 'unknown', ...(name ? { name } : {}), ...(form.breed ? { breed: form.breed } : {}) };
  const existing = effectiveEvents(log).events.find((e) => e.type === 'core.birth' && e.payload['dam_id'] === form.dam && dateOf(e.occurred_at) === form.birth_date);

  if (!existing) {
    return {
      ok: true,
      fieldPath: '/payload/offspring/0/',
      drafts: [{ type: 'core.birth', occurred_at: birthAt, subjects: [{ kind: 'animal', id: form.dam }, ...subjects], payload: { dam_id: form.dam, ...(form.sire ? { sire_id: form.sire } : {}), offspring: [newborn] } }],
    };
  }

  // Same mother, same day: one more newborn of that birth. Its father is the birth's father.
  const sire = existing.payload['sire_id'] as string | undefined;
  if (form.sire && sire && form.sire !== sire) return { ok: false, code: 'sire_mismatch', birth: existing };
  const offspring = [...(existing.payload['offspring'] as Record<string, unknown>[]), newborn];
  const payload = { ...existing.payload, ...(form.sire && !sire ? { sire_id: form.sire } : {}), offspring };
  const changedSubjects = [...existing.subjects, ...subjects];
  return {
    ok: true,
    fieldPath: `/payload/changes/payload/offspring/${offspring.length - 1}/`,
    drafts: [{ type: 'core.correction', occurred_at: at, subjects: changedSubjects, payload: { target_event_id: existing.id, reason: correctionReason, changes: { payload, subjects: changedSubjects } } }],
  };
}
