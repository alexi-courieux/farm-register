// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { defineModule, MODULE_API_VERSION, type ModuleManifest } from '@farm-register/module-sdk';
import { describe, expect, it } from 'vitest';
import type { FarmEvent } from './events.ts';
import { project } from './projection/index.ts';
import { createRegistry, RegistryError } from './registry.ts';
import { PERMISSIONS } from './generated/schemas.ts';
import { evaluateReminders, groupReminders, isReminderDone, REMINDER_DONE_SCOPES, reminderDoneScope, type Reminder } from './reminders.ts';
import { animal, builtInRegistry, ev, expectValid, shuffled, uid } from './test/helpers.ts';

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

const vaccinate = (id: string) => ev('core.vaccination', { at: '2025-01-10', subjects: [animal(id)], payload: { product_name: 'V', disease: 'enterotoxaemia', next_due_on: '2025-07-10' } });

describe('reminders marked done for the whole farm (core.reminder_done, ADR 0012)', () => {
  const registry = builtInRegistry();
  const herd = [reg(DOE), reg(BUCK, 'male'), vaccinate(DOE), vaccinate(BUCK)];
  const boosters = remindersOn(herd, '2025-07-08');
  const done = (keys: string[], extra: { id?: string; at?: string } = {}) =>
    ev('core.reminder_done', { at: extra.at ?? '2025-07-08T09:00:00Z', ...(extra.id ? { id: extra.id } : {}), subjects: [animal(DOE)], payload: { reminders: keys.map((key) => ({ key, due: '2025-07-10' })), scope: 'health.write' } });

  it('projects the keys marked done', () => {
    const doeKey = boosters.find((r) => r.animal_id === DOE)!.key;
    const log = [...herd, done([doeKey])];
    expectValid(registry, log);
    const state = project(log, registry);
    expect([...state.reminders_done]).toEqual([[doeKey, 'health.write']]);
    expect(boosters.filter((x) => isReminderDone(state.reminders_done, x)).map((x) => x.animal_id)).toEqual([DOE]);
    // On the animal's timeline, like any entry about it.
    expect((state.subjects.get(DOE) as { event_ids: string[] }).event_ids).toContain(log.at(-1)!.id);
  });

  it('shows the reminder again once the mark is struck out', () => {
    const mark = done([boosters[0]!.key], { id: uid(90) });
    const log = [...herd, mark, ev('core.void', { at: '2025-07-08T09:05:00Z', subjects: [animal(DOE)], payload: { target_event_id: uid(90), reason: 'Not done yet' } })];
    expectValid(registry, log);
    expect(project(log, registry).reminders_done.size).toBe(0);
  });

  it('follows a correction of the keys, and any arrival order', () => {
    const [a, b] = boosters.map((r) => r.key);
    const log = [...herd, done([a!], { id: uid(91) }), ev('core.correction', { at: '2025-07-08T09:10:00Z', subjects: [animal(DOE)], payload: { target_event_id: uid(91), changes: { payload: { reminders: [{ key: b, due: '2025-07-10' }], scope: 'health.write' } }, reason: 'Wrong animal' } })];
    expectValid(registry, log);
    for (const seed of [1, 2, 3]) expect([...project(shuffled(log, seed), registry).reminders_done.keys()]).toEqual([b]);
  });

  it('may be about an animal that left (an exit still has to be notified)', () => {
    const log = [...herd, ev('core.exit', { at: '2025-07-01', subjects: [animal(DOE)], payload: { cause: 'death' } }), done(['fr/notify_exit/x/2025-07-08'])];
    expect(project(log, registry).issues.filter((i) => i.code === 'event_after_exit')).toEqual([]);
  });

  it("needs the reminder's write scope, or register.write for reminders anyone sees", () => {
    expect(reminderDoneScope('health.write')).toBe('health.write');
    expect(reminderDoneScope('exports.run')).toBe('register.write');
    expect(reminderDoneScope('register.read')).toBe('register.write');
    expect(reminderDoneScope('dairy.custom')).toBe('register.write');
  });
});

const r = (n: number, due: string, extra: Partial<Reminder> = {}): Reminder => ({
  key: `core/booster/${uid(n)}/enterotoxaemia/${due}`,
  moduleId: 'core',
  rule: 'booster',
  title: 'reminders.core.booster',
  params: { what: 'enterotoxaemia' },
  due,
  status: 'upcoming',
  animal_id: uid(n),
  scope: 'health.write',
  group: { title: 'reminders.group.booster', record: 'core.vaccination' },
  ...extra,
});

describe('reminder marks (ADR 0012)', () => {
  it('keeps the key format: it is stored in core.reminder_done entries', () => {
    const log = [reg(DOE), ev('core.vaccination', { at: '2025-01-10', subjects: [animal(DOE)], payload: { product_name: 'V', disease: 'enterotoxaemia', next_due_on: '2025-07-10' } })];
    expect(remindersOn(log, '2025-07-08').map((x) => x.key)).toEqual([`core/booster/${DOE}/enterotoxaemia/2025-07-10`]);
  });

  it('ignores a mark that claims another scope than the reminder needs', () => {
    const birth = { key: 'core/expected_birth/a//2025-07-10', scope: 'register.read' };
    expect(isReminderDone(new Map([[birth.key, 'health.write']]), birth)).toBe(false);
    expect(isReminderDone(new Map([[birth.key, 'register.write']]), birth)).toBe(true);
  });

  it('names the same scopes in the schema and in the permission rules', () => {
    const rule = PERMISSIONS.event_types['core.reminder_done'] as unknown as { scope: string; when: { scope: string }[] };
    expect([rule.scope, ...rule.when.map((x) => x.scope)].toSorted()).toEqual([...REMINDER_DONE_SCOPES].toSorted());
  });
});

describe('grouping reminders', () => {

  it('groups the same reminder for several animals within the same week', () => {
    const groups = groupReminders([r(1, '2025-07-10'), r(2, '2025-07-12', { status: 'overdue' }), r(3, '2025-07-16'), r(4, '2025-07-17')]);
    expect(groups.map((g) => g.reminders.map((x) => x.animal_id))).toEqual([[uid(1), uid(2), uid(3)], [uid(4)]]);
    expect(groups[0]).toMatchObject({ due: '2025-07-10', last_due: '2025-07-16', status: 'overdue' });
  });

  it('groups withdrawal ends only on the same day (their date matters per animal), and ignores case in what', () => {
    const meat = (n: number, due: string) => r(n, due, { rule: 'meat_withdrawal_ends', params: {}, key: `core/meat_withdrawal_ends/${uid(n)}//${due}`, group: { title: 't', sameDay: true } });
    expect(groupReminders([meat(1, '2025-07-10'), meat(2, '2025-07-11')]).map((g) => g.reminders.length)).toEqual([1, 1]);
    expect(groupReminders([meat(1, '2025-07-10'), meat(2, '2025-07-10'), meat(3, '2025-07-11')]).map((g) => g.reminders.length)).toEqual([2, 1]);
    const upper = r(2, '2025-07-11', { params: { what: 'Enterotoxaemia ' } });
    expect(groupReminders([r(1, '2025-07-10'), upper]).map((g) => g.reminders.length)).toEqual([2]);
  });

  it('keeps apart different rules, diseases, and reminders without an animal', () => {
    const other = r(2, '2025-07-10', { params: { what: 'q_fever' }, key: 'core/booster/b/q_fever/2025-07-10' });
    const birth = r(3, '2025-07-10', { rule: 'expected_birth', params: {}, key: 'core/expected_birth/c//2025-07-10' });
    const reprint = r(4, '2025-07-10', { rule: 'reprint', animal_id: undefined, group: undefined, key: 'fr/export/register/2025-07-10' });
    const reprint2 = { ...reprint, key: 'fr/export/other/2025-07-10' };
    expect(groupReminders([r(1, '2025-07-10'), other, birth, reprint, reprint2]).map((g) => g.reminders.length)).toEqual([1, 1, 1, 1, 1]);
  });
});

describe('grouping from the rules (module contract)', () => {
  it("gives a kidding season's weanings and the core reminders their grouping", () => {
    const kids = [1, 2, 3].map((n) => reg(uid(40 + n), 'female', { birth_date: `2025-03-0${n}` }));
    const weanings = remindersOn(kids, '2025-04-28').filter((x) => x.rule === 'weaning');
    expect(weanings.map((x) => x.group)).toEqual([0, 1, 2].map(() => ({ title: 'reminder.group.weaning', record: 'core.weaning' })));
    expect(groupReminders(weanings).map((g) => g.reminders.length)).toEqual([3]);
  });

  it("leads French notifications with their deadline", () => {
    const registry = builtInRegistry();
    expect(registry.reminders.filter((x) => x.moduleId === 'fr').every((x) => x.group?.deadline === true)).toBe(true);
  });

  it('refuses a grouping that records an unknown event type', () => {
    const bad = defineModule({ id: 'bad', name: 'Bad', version: '1.0.0', apiVersion: MODULE_API_VERSION, reminders: [{ id: 'x', title: 'x', from: { animal: 'birth_date' }, window: { before: 1, after: 1 }, scope: 'register.write', group: { title: 'x', record: 'core.nothing' } }] });
    expect(() => builtInRegistry([bad])).toThrow(RegistryError);
  });
});
