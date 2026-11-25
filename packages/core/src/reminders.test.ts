// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { defineModule, MODULE_API_VERSION, type ModuleManifest } from '@farm-register/module-sdk';
import { describe, expect, it } from 'vitest';
import type { FarmEvent } from './events.ts';
import { project } from './projection/index.ts';
import { createRegistry, RegistryError } from './registry.ts';
import { evaluateReminders } from './reminders.ts';
import { animal, builtInRegistry, ev, uid } from './test/helpers.ts';

const DOE = uid(1);
const BUCK = uid(2);
const KID = uid(3);

const reg = (id: string, sex = 'female', extra: Record<string, unknown> = {}) => ev('core.subject_registered', { at: '2025-01-01', subjects: [animal(id)], payload: { species: 'goat', sex, ...extra } });

function remindersOn(log: FarmEvent[], today: string, extra: readonly ModuleManifest[] = []) {
  const registry = builtInRegistry(extra);
  return evaluateReminders(project(log, registry), log, registry, today);
}

const fr = (log: FarmEvent[], today: string) =>
  remindersOn(log, today)
    .filter((r) => r.moduleId === 'fr')
    .map((r) => [r.rule, r.due, r.animal_id]);

describe('reminders', () => {
  it('reminds of a withdrawal ending in the last 3 days before it ends', () => {
    const log = [reg(DOE), ev('core.treatment', { at: '2025-03-01', subjects: [animal(DOE)], payload: { product_name: 'X', milk_withdrawal_until: '2025-03-10' } })];
    expect(remindersOn(log, '2025-03-06')).toEqual([]);
    expect(remindersOn(log, '2025-03-07')).toMatchObject([{ rule: 'milk_withdrawal_ends', due: '2025-03-10', status: 'upcoming', animal_id: DOE }]);
    expect(remindersOn(log, '2025-03-10')[0]?.status).toBe('due');
    expect(remindersOn(log, '2025-03-11')).toEqual([]);
  });

  it('reminds of a vaccine booster, and keeps showing it a while when overdue', () => {
    const log = [reg(DOE), ev('core.vaccination', { at: '2025-01-10', subjects: [animal(DOE)], payload: { product_name: 'V', disease: 'enterotoxaemia', next_due_on: '2025-07-10' } })];
    const r = remindersOn(log, '2025-07-20');
    expect(r).toMatchObject([{ rule: 'booster', params: { what: 'enterotoxaemia' }, status: 'overdue', scope: 'health.write' }]);
    expect(remindersOn(log, '2025-08-20')).toEqual([]);
  });

  it('expects a birth from the breeding (gestation length), then from a newer pregnancy check', () => {
    const bred = [reg(DOE), reg(BUCK, 'male'), ev('core.breeding', { at: '2025-01-01', subjects: [animal(DOE)], payload: { method: 'natural', sire_id: BUCK } })];
    // Goats: 150 days.
    expect(remindersOn(bred, '2025-05-25')).toMatchObject([{ rule: 'expected_birth', due: '2025-05-31' }]);

    const checked = [...bred, ev('core.pregnancy_check', { at: '2025-02-15', subjects: [animal(DOE)], payload: { result: 'pregnant', expected_due_date: '2025-06-05' } })];
    expect(remindersOn(checked, '2025-05-25')).toMatchObject([{ rule: 'expected_birth', due: '2025-06-05' }]);

    const empty = [...bred, ev('core.pregnancy_check', { at: '2025-02-15', subjects: [animal(DOE)], payload: { result: 'not_pregnant' } })];
    expect(remindersOn(empty, '2025-05-25')).toEqual([]);
  });

  it('stops expecting a birth once it happened, and forgets animals that left', () => {
    const bred = [reg(DOE), ev('core.breeding', { at: '2025-01-01', subjects: [animal(DOE)], payload: { method: 'ai' } })];
    const born = [...bred, ev('core.birth', { at: '2025-05-20', subjects: [animal(DOE), animal(KID)], payload: { dam_id: DOE, offspring: [{ id: KID, sex: 'female' }] } })];
    expect(remindersOn(born, '2025-05-25').filter((r) => r.rule === 'expected_birth')).toEqual([]);
    const sold = [...bred, ev('core.exit', { at: '2025-03-01', subjects: [animal(DOE)], payload: { cause: 'sale' } })];
    expect(remindersOn(sold, '2025-05-25')).toEqual([]);
  });

  it('follows corrections and voids of the events it reads', () => {
    const treatment = ev('core.treatment', { at: '2025-03-01', subjects: [animal(DOE)], payload: { product_name: 'X', meat_withdrawal_until: '2025-03-10' } });
    const voided = [reg(DOE), treatment, ev('core.void', { at: '2025-03-02', subjects: [animal(DOE)], payload: { target_event_id: treatment.id, reason: 'typo' } })];
    expect(remindersOn(voided, '2025-03-09')).toEqual([]);
  });

  describe('module rules', () => {
    const test = defineModule({
      id: 'toy',
      version: '1.0.0',
      apiVersion: MODULE_API_VERSION,
      name: 'module.name',
      dependsOn: ['goat'],
      reads: ['core.birth'],
      reminders: [
        { id: 'weaning', title: 'reminder.weaning', from: { animal: 'birth_date' }, offsetDays: 60, window: { before: 7, after: 30 }, species: ['goat'], where: [{ path: 'weaned_at', exists: false }], scope: 'register.write' },
        { id: 'notify_birth', title: 'reminder.notify_birth', from: { event: 'core.birth' }, offsetDays: 7, window: { before: 7, after: 3 }, scope: 'register.write', source: 'https://example.org' },
      ],
    });

    it('reads a date from each animal in the herd, with conditions', () => {
      const log = [reg(KID, 'female', { birth_date: '2025-01-01' })];
      const toy = (l: FarmEvent[]) => remindersOn(l, '2025-02-25', [test]).filter((r) => r.moduleId === 'toy');
      expect(toy(log)).toMatchObject([{ rule: 'weaning', due: '2025-03-02', animal_id: KID }]);
      const weaned = [...log, ev('core.weaning', { at: '2025-02-20', subjects: [animal(KID)] })];
      expect(toy(weaned)).toEqual([]);
      // The goat module has its own weaning prompt, at 8 weeks.
      expect(remindersOn(log, '2025-02-25').map((r) => [r.moduleId, r.rule, r.due])).toEqual([['goat', 'weaning', '2025-02-26']]);
    });

    it('reads a deadline from each event of a type, about its first animal', () => {
      const birth = ev('core.birth', { at: '2025-05-20', subjects: [animal(DOE), animal(KID)], payload: { dam_id: DOE, offspring: [{ id: KID, sex: 'female' }] } });
      const r = remindersOn([reg(DOE), birth], '2025-05-21', [test]).filter((x) => x.rule === 'notify_birth');
      expect(r).toMatchObject([{ due: '2025-05-27', animal_id: DOE, event_id: birth.id, source: 'https://example.org' }]);
      expect(remindersOn([reg(DOE), birth], '2025-05-31', [test]).filter((x) => x.rule === 'notify_birth')).toEqual([]);
    });

    it('refuses rules on events the module does not read, or unknown scopes', () => {
      const bad = defineModule({ ...test, id: 'bad', reads: [], reminders: [{ ...test.reminders[1], scope: 'nope.write' }] });
      expect(() => createRegistry([...builtInRegistry().modules, bad])).toThrow(RegistryError);
    });
  });

  describe('fr notification deadlines', () => {
    const COW = uid(20);

    it('asks to notify goat movements and sales within 7 days, not deaths (the rendering company does)', () => {
      const out = ev('core.movement', { at: '2025-05-01', subjects: [animal(DOE)], payload: { direction: 'out', reason: 'pasture' } });
      expect(fr([reg(DOE), out], '2025-05-03')).toEqual([['goat_exit', '2025-05-08', DOE]]);
      const death = ev('core.exit', { at: '2025-05-01', subjects: [animal(DOE)], payload: { cause: 'death' } });
      expect(fr([reg(DOE), death], '2025-05-03')).toEqual([]);
      const sale = ev('core.exit', { at: '2025-05-01', subjects: [animal(DOE)], payload: { cause: 'sale' } });
      expect(fr([reg(DOE), sale], '2025-05-03')).toEqual([['goat_exit_final', '2025-05-08', DOE]]);
    });

    it('asks to notify every cattle exit, deaths included, even though the animal has left', () => {
      const cow = ev('core.subject_registered', { at: '2025-01-01', subjects: [animal(COW)], payload: { species: 'cattle', sex: 'female' } });
      const death = ev('core.exit', { at: '2025-05-01', subjects: [animal(COW)], payload: { cause: 'death' } });
      expect(fr([cow, death], '2025-05-10')).toEqual([['cattle_exit_final', '2025-05-08', COW]]);
      expect(fr([cow, death], '2025-05-23')).toEqual([]);
    });
  });
});
