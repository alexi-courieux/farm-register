// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** The built-in stock module (Phase 7b), loaded only from its declarative manifest. */
import { stockModule } from '@farm-register/module-stock';
import { describe, expect, it } from 'vitest';
import type { FarmEvent, SubjectRef } from './events.ts';
import { authorizeEvent } from './permissions.ts';
import { sectionRows } from './export-rows.ts';
import { project } from './projection/index.ts';
import { registerRows } from './register.ts';
import { evaluateReminders } from './reminders.ts';
import { createValidator } from './validation.ts';
import { animal, builtInRegistry, ev, expectValid, group, party, shuffled, uid } from './test/helpers.ts';

const registry = builtInRegistry([stockModule]);
const item = (id: string): SubjectRef => ({ kind: 'item', id });
const WORMER = uid(1);
const HAY = uid(2);
const DOE = uid(3);
const BATCH = uid(4);

const addWormer = ev('stock.item_added', { at: '2025-01-01', subjects: [item(WORMER)], payload: { name: 'Wormer', category: 'medicine', unit: 'ml', low_stock_at: 50 } });
const addHay = ev('stock.item_added', { at: '2025-01-01', subjects: [item(HAY)], payload: { name: 'Hay', category: 'feed', unit: 'bale' } });
const doe = ev('core.subject_registered', { at: '2025-01-01', subjects: [animal(DOE)], payload: { species: 'goat', sex: 'female' } });
const received = (at: string, quantity: number, lot?: string, expires_on?: string) =>
  ev('stock.received', { at, subjects: [item(WORMER)], payload: { quantity, ...(lot ? { lot_number: lot } : {}), ...(expires_on ? { expires_on } : {}) } });
const treated = (at: string, quantity: number, lot?: string) =>
  ev('core.treatment', {
    at,
    subjects: [animal(DOE)],
    payload: { product_name: 'Wormer', product_ref: { item_id: WORMER, ...(lot ? { lot_number: lot } : {}), quantity, unit: 'ml' } },
  });

/** Every stock record of an item, by lot number (`-` for stock without one). */
function stockOf(log: readonly FarmEvent[], itemId: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const r of project(log, registry).records.values()) {
    if (r.module_id === 'stock' && r.kind === 'stock' && r.subject === itemId) out[(r.data['lot_number'] as string | undefined) ?? '-'] = r.data['on_hand'];
  }
  return out;
}

const remindersOn = (log: readonly FarmEvent[], today: string) => evaluateReminders(project(log, registry), log, registry, today).filter((r) => r.moduleId === 'stock');

describe('stock module', () => {
  it('keeps what is on hand per lot: received, used, thrown away, counted', () => {
    const log = [
      addWormer,
      received('2025-02-01', 250, 'A1', '2025-12-31'),
      received('2025-03-01', 100, 'B2'),
      ev('stock.consumed', { at: '2025-03-05', subjects: [item(WORMER)], payload: { quantity: 30, lot_number: 'A1' } }),
      ev('stock.discarded', { at: '2025-03-06', subjects: [item(WORMER)], payload: { quantity: 20, lot_number: 'B2', reason: 'damaged' } }),
      ev('stock.adjusted', { at: '2025-04-01', subjects: [item(WORMER)], payload: { counted_quantity: 200, lot_number: 'A1' } }),
    ];
    expectValid(registry, log);
    expect(stockOf(log, WORMER)).toEqual({ A1: 200, B2: 80 });
    const a1 = [...project(log, registry).records.values()].find((r) => r.kind === 'stock' && r.data['lot_number'] === 'A1');
    expect(a1?.data).toMatchObject({ expires_on: '2025-12-31', received_total: 250, counted_at: '2025-04-01T08:00:00Z' });
  });

  it('takes a treatment that names the product out of its lot, and gives it back when struck out', () => {
    const t = treated('2025-02-10', 12.5, 'A1');
    const log = [addWormer, doe, received('2025-02-01', 250, 'A1'), t];
    expectValid(registry, log);
    expect(stockOf(log, WORMER)).toEqual({ A1: 237.5 });
    const voided = [...log, ev('core.void', { at: '2025-02-11', subjects: [animal(DOE)], payload: { target_event_id: t.id, reason: 'Wrong animal' } })];
    expect(stockOf(voided, WORMER)).toEqual({ A1: 250 });
  });

  it('takes a corrected treatment\'s new quantity out', () => {
    const t = treated('2025-02-10', 12.5, 'A1');
    const fixed = ev('core.correction', { at: '2025-02-11', subjects: [animal(DOE)], payload: { target_event_id: t.id, reason: 'Typing error', changes: { payload: { ...t.payload, product_ref: { item_id: WORMER, lot_number: 'A1', quantity: 5, unit: 'ml' } } } } });
    expect(stockOf([addWormer, doe, received('2025-02-01', 250, 'A1'), t, fixed], WORMER)).toEqual({ A1: 245 });
  });

  it('keeps stock without a lot number apart, and a treatment without one takes from it', () => {
    const log = [addWormer, doe, received('2025-02-01', 100), received('2025-02-02', 50, 'A1'), treated('2025-02-10', 10)];
    expect(stockOf(log, WORMER)).toEqual({ '-': 90, A1: 50 });
  });

  it('applies a count at its date, whatever order entries from several phones arrive in', () => {
    // Used on one phone on the 5th, synced after the count on the 10th: the count stands.
    const log = [addWormer, doe, received('2025-02-01', 100, 'A1'), treated('2025-02-05', 10, 'A1'), ev('stock.adjusted', { at: '2025-02-10', subjects: [item(WORMER)], payload: { counted_quantity: 80, lot_number: 'A1' } }), treated('2025-02-12', 5, 'A1')];
    for (const seed of [1, 2, 3]) expect(stockOf(shuffled(log, seed), WORMER)).toEqual({ A1: 75 });
  });

  it("takes stock from the product whatever the order of the entry's subjects", () => {
    const batch = ev('core.subject_registered', { at: '2025-01-01', subjects: [group(BATCH)], payload: { name: 'Kids 2025' } });
    const log = [addHay, batch, ev('stock.received', { at: '2025-01-02', subjects: [item(HAY)], payload: { quantity: 40 } }), ev('stock.consumed', { at: '2025-01-03', subjects: [group(BATCH), item(HAY)], payload: { quantity: 2 } })];
    expect(stockOf(log, HAY)).toEqual({ '-': 38 });
    expect(stockOf(log, BATCH)).toEqual({});
  });

  it('records feed given to a group', () => {
    const batch = ev('core.subject_registered', { at: '2025-01-01', subjects: [group(BATCH)], payload: { name: 'Kids 2025' } });
    const log = [addHay, batch, ev('stock.received', { at: '2025-01-02', subjects: [item(HAY)], payload: { quantity: 40 } }), ev('stock.consumed', { at: '2025-01-03', subjects: [item(HAY), group(BATCH)], payload: { quantity: 2 } })];
    expectValid(registry, log);
    expect(stockOf(log, HAY)).toEqual({ '-': 38 });
  });

  it('keeps the product\'s details, and changes them with a full set', () => {
    const update = ev('stock.item_updated', { at: '2025-03-01', subjects: [item(WORMER)], payload: { name: 'Wormer (oral)', category: 'medicine', archived: false } });
    const state = project([addWormer, update], registry);
    expect(state.records.get(`stock/item/${WORMER}`)?.data).toMatchObject({ name: 'Wormer (oral)', unit: 'ml', archived: false });
    expect(state.records.get(`stock/item/${WORMER}`)?.data['low_stock_at']).toBeUndefined();
  });

  it('warns, without blocking, when a use-by date is given with no lot number', () => {
    const validator = createValidator(registry);
    const withDate = ev('stock.received', { at: '2025-02-01', subjects: [item(WORMER)], payload: { quantity: 10, expires_on: '2026-01-31' } });
    expect(validator.validate(withDate)).toMatchObject({ ok: true, errors: [], warnings: [{ code: 'requirement.lot_for_use_by', path: '/payload/lot_number' }] });
    expect(validator.validate(received('2025-02-01', 10, 'A1', '2026-01-31')).errors).toEqual([]);
    // No date, no lot: still fine (a sack of feed).
    expect(validator.validate(received('2025-02-01', 10)).errors).toEqual([]);
  });

  it('raises no "unknown subject" for products', () => {
    expect(project([addWormer, received('2025-02-01', 10)], registry).issues).toEqual([]);
  });

  it('reminds when a product runs low, every day it stays low, and not once archived', () => {
    const log = [addWormer, doe, received('2025-02-01', 100, 'A1'), treated('2025-02-10', 60, 'A1')];
    const [low] = remindersOn(log, '2025-02-11');
    expect(low).toMatchObject({ rule: 'low_stock', params: { what: 'Wormer', total: '40' }, due: '2025-02-11', scope: 'stock.write', status: 'due' });
    expect(remindersOn(log.slice(0, 3), '2025-02-11')).toEqual([]);
    const archived = [...log, ev('stock.item_updated', { at: '2025-02-12', subjects: [item(WORMER)], payload: { name: 'Wormer', category: 'medicine', low_stock_at: 50, archived: true } })];
    expect(remindersOn(archived, '2025-02-13')).toEqual([]);
  });

  it('reminds of a lot nearing its use-by date while some is left', () => {
    const log = [addHay, ev('stock.received', { at: '2025-01-02', subjects: [item(HAY)], payload: { quantity: 10, lot_number: 'L7', expires_on: '2025-06-30' } })];
    expect(remindersOn(log, '2025-05-15')).toEqual([]);
    expect(remindersOn(log, '2025-06-05')).toMatchObject([{ rule: 'lot_expiry', params: { what: 'Hay' }, due: '2025-06-30', status: 'upcoming' }]);
    const usedUp = [...log, ev('stock.consumed', { at: '2025-03-01', subjects: [item(HAY)], payload: { quantity: 10, lot_number: 'L7' } })];
    expect(remindersOn(usedUp, '2025-06-05')).toEqual([]);
  });

  it('lets owners and employees record stock, not vets or viewers', () => {
    const entry = received('2025-02-01', 10);
    for (const [role, ok] of [['owner', true], ['employee', true], ['vet', false], ['viewer', false]] as const) {
      expect({ role, ok: authorizeEvent(entry, { role }, registry).ok }).toEqual({ role, ok });
    }
  });
});

const exportsOf = (id: string) => registry.exports.find((x) => x.moduleId === 'stock' && x.id === id)!;

const rows = (exportId: string, sectionId: string, log: readonly FarmEvent[], options: { from?: string; to: string } = { to: '2025-12-31' }) => {
  const def = exportsOf(exportId);
  return sectionRows(def.sections.find((s) => s.id === sectionId)!, 'stock', log, registry, options);
};
describe('stock exports', () => {
  const SUPPLIER = uid(8);
  const supplier = ev('core.party_registered', { at: '2025-01-01', subjects: [party(SUPPLIER)], payload: { name: 'Coop Aveyron', roles: ['supplier'] } });
  const delivery = ev('stock.received', { at: '2025-02-01', subjects: [item(WORMER)], payload: { quantity: 250, lot_number: 'A1', expires_on: '2025-12-31', supplier_id: SUPPLIER, price_eur: 42.5, invoice_number: 'F-12' } });
  const log = [
    supplier,
    addWormer,
    addHay,
    doe,
    delivery,
    ev('stock.received', { at: '2025-02-03', subjects: [item(HAY)], payload: { quantity: 20 } }),
    ev('stock.consumed', { at: '2025-03-01', subjects: [item(HAY), group(BATCH)], payload: { quantity: 4 } }),
    treated('2025-03-05', 12.5, 'A1'),
  ];

  it('declares valid exports', () => {
    expect(registry.exports.filter((x) => x.moduleId === 'stock').map((x) => x.id)).toEqual(['stock', 'medicines', 'feed']);
  });

  it('lists what is in stock per lot, with the product and its unit', () => {
    expect(rows('stock', 'levels', log)).toMatchObject([
      { item_name: 'Hay', item_unit: 'bale', on_hand: 16, item_category: 'feed' },
      { item_name: 'Wormer', item_unit: 'ml', lot_number: 'A1', on_hand: 237.5, expires_on: '2025-12-31' },
    ]);
  });

  it('lists deliveries with the supplier name, in date order, within the period', () => {
    expect(rows('stock', 'deliveries', log).map((r) => [r['date'], r['item_name'], r['quantity'], r['supplier_name'], r['invoice_number'], r['price_eur']])).toEqual([
      ['2025-02-01', 'Wormer', 250, 'Coop Aveyron', 'F-12', 42.5],
      ['2025-02-03', 'Hay', 20, undefined, undefined, undefined],
    ]);
    expect(rows('stock', 'deliveries', log, { from: '2025-02-02', to: '2025-12-31' }).map((r) => r['item_name'])).toEqual(['Hay']);
    expect(rows('stock', 'deliveries', log, { to: '2025-02-01' }).map((r) => r['item_name'])).toEqual(['Wormer']);
  });

  it('filters by product type: medicines only in the medicine log, feed only in the feed export', () => {
    expect(rows('medicines', 'deliveries', log).map((r) => r['item_name'])).toEqual(['Wormer']);
    expect(rows('feed', 'deliveries', log).map((r) => r['item_name'])).toEqual(['Hay']);
    expect(rows('feed', 'used', log)).toMatchObject([{ item_name: 'Hay', quantity: 4, group_name: undefined }]);
  });

  it('names the group feed went to', () => {
    const withGroup = [...log, ev('core.subject_registered', { at: '2025-01-01', subjects: [group(BATCH)], payload: { name: 'Milkers' } })];
    expect(rows('stock', 'used', withGroup)).toMatchObject([{ item_name: 'Hay', group_name: 'Milkers' }]);
  });

  it('keeps struck-out entries, marked with the reason, and notes corrections', () => {
    const wrong = ev('stock.received', { at: '2025-02-10', subjects: [item(HAY)], payload: { quantity: 999 } });
    const fixed = ev('stock.received', { at: '2025-02-11', subjects: [item(HAY)], payload: { quantity: 5 } });
    const all = [
      ...log,
      wrong,
      fixed,
      ev('core.void', { at: '2025-02-12', subjects: [item(HAY)], payload: { target_event_id: wrong.id, reason: 'Typing error' } }),
      ev('core.correction', { at: '2025-02-13', subjects: [item(HAY)], payload: { target_event_id: fixed.id, reason: 'Counted again', changes: { payload: { quantity: 6 } } } }),
    ];
    const hay = rows('stock', 'deliveries', all).filter((r) => r['item_name'] === 'Hay');
    expect(hay.find((r) => r['quantity'] === 999)).toMatchObject({ voided: 'yes', reason_note: 'Typing error' });
    expect(hay.find((r) => r['quantity'] !== 999 && r['date'] === '2025-02-11')).toMatchObject({ reason_note: 'Counted again' });
    expect(rows('stock', 'levels', all).find((r) => r['item_name'] === 'Hay')).toMatchObject({ on_hand: 16 + 6 });
  });

  it('gives the treatments with their lot for the medicine log', () => {
    const { treatments } = registerRows(log, registry, { to: '2025-12-31' });
    expect(treatments).toMatchObject([{ product: 'Wormer', lot: 'A1', quantity: '12.5 ml' }]);
  });
});

