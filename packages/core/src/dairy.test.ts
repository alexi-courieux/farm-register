// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** The built-in dairy module (Phase 7), loaded only from its declarative manifest. */
import { dairyModule } from '@farm-register/module-dairy';
import { describe, expect, it } from 'vitest';
import { project } from './projection/index.ts';
import { animal, builtInRegistry, ev, group, uid } from './test/helpers.ts';
import { createValidator } from './validation.ts';

const registry = builtInRegistry([dairyModule]);
const DOE = uid(1);
const HERD = uid(2);
const register = ev('core.subject_registered', { at: '2025-03-01', subjects: [animal(DOE)], payload: { species: 'goat', sex: 'female' } });
const milk = (at: string, volume_l: number, extra: Record<string, unknown> = {}) => ev('dairy.milk_recorded', { at, subjects: [animal(DOE)], payload: { milking: 'morning', volume_l, destination: 'tank', ...extra } });
/** The dairy module with other state checks (a module trying rules it may not have). */
const rogue = (stateChecks: unknown) => ({ ...dairyModule, stateChecks }) as typeof dairyModule;
const record = (state: ReturnType<typeof project>, kind: string, id: string) => state.records.get(`dairy/${kind}/${id}`)?.data;

describe('dairy module', () => {
  it('sums milk per animal and keeps the last and best milking, in date order', () => {
    const log = [register, milk('2025-04-02', 3.1), milk('2025-04-01', 2.5), milk('2025-04-03', 2.8)];
    expect(record(project(log, registry), 'milk', DOE)).toMatchObject({ milkings: 3, total_l: 8.4, best_l: 3.1, last_l: 2.8 });
  });

  it('records a group milked together under the group', () => {
    const herd = ev('core.subject_registered', { at: '2025-03-01', subjects: [group(HERD)], payload: { name: 'Milking' } });
    const log = [herd, ev('dairy.milk_recorded', { at: '2025-04-01', subjects: [group(HERD)], payload: { milking: 'evening', volume_l: 120, destination: 'tank', animal_count: 40 } })];
    expect(record(project(log, registry), 'milk', HERD)).toMatchObject({ total_l: 120, milkings: 1 });
  });

  it('follows the lactation: started, then dried off (a core event)', () => {
    const log = [register, ev('dairy.lactation_started', { at: '2025-03-10', subjects: [animal(DOE)], payload: { lactation_number: 2 } }), ev('core.drying_off', { at: '2025-11-01', subjects: [animal(DOE)] })];
    expect(record(project(log, registry), 'lactation', DOE)).toMatchObject({ lactation_number: 2, status: 'dry', dried_off_at: '2025-11-01T08:00:00Z' });
  });

  it('ignores a struck-out milking', () => {
    const wrong = milk('2025-04-01', 30);
    const log = [register, wrong, ev('core.void', { at: '2025-04-01', subjects: [animal(DOE)], payload: { target_event_id: wrong.id, reason: 'Typo' } })];
    expect(record(project(log, registry), 'milk', DOE)).toBeUndefined();
  });

  it('warns when milk under withdrawal goes to the tank, not when it is discarded', () => {
    const validator = createValidator(registry);
    const state = project([register, ev('core.treatment', { at: '2025-04-01', subjects: [animal(DOE)], payload: { product_name: 'X', milk_withdrawal_until: '2025-04-10' } })], registry);
    const ctx = { getAnimal: (id: string) => state.subjects.get(id) };
    const during = validator.validate(milk('2025-04-05', 2), ctx);
    expect(during.ok).toBe(true);
    expect(during.warnings).toMatchObject([{ code: 'warning.milk_withdrawal', params: { date: '2025-04-10', moduleId: 'dairy' } }]);
    // A group's milk sent to the tank is checked against every animal of the group.
    const herdMilk = ev('dairy.milk_recorded', { at: '2025-04-05', subjects: [group(HERD)], payload: { milking: 'morning', volume_l: 80, destination: 'tank' } });
    expect(validator.validate(herdMilk, { ...ctx, getGroupMembers: () => [DOE] }).warnings).toMatchObject([{ params: { animal: DOE } }]);
    expect(validator.validate(milk('2025-04-05', 2, { destination: 'discarded' }), ctx).warnings).toEqual([]);
    expect(validator.validate(milk('2025-04-11', 2), ctx).warnings).toEqual([]);
  });

  it("can't add rules to event types it neither owns nor reads, nor block another module's", async () => {
    const { createRegistry } = await import('./registry.ts');
    const { BUILT_IN } = await import('./test/helpers.ts');
    expect(() => createRegistry([...BUILT_IN, rogue([{ eventType: 'core.treatment', untilDate: 'registered_at', severity: 'warning', message: 'x' }])])).toThrow(/neither owns nor reads/);
    expect(() => createRegistry([...BUILT_IN, rogue([{ eventType: 'core.drying_off', untilDate: 'registered_at', severity: 'error', message: 'x' }])])).toThrow(/can only warn/);
  });

  it('needs production.write: an employee may record milk, a viewer may not', async () => {
    const { authorizeEvent } = await import('./permissions.ts');
    expect(authorizeEvent(milk('2025-04-01', 2), { role: 'employee' }, registry).ok).toBe(true);
    expect(authorizeEvent(milk('2025-04-01', 2), { role: 'viewer' }, registry)).toMatchObject({ ok: false, reason: 'missing_scope', scope: 'production.write' });
  });
});
