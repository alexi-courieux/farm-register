// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * A small demo goat farm whose "To do" is full this week (ADR 0012), dated from today: a group's
 * boosters, one batch's withdrawal ends, a kidding's weanings, expected births, arrivals and sales
 * to notify to the EdE, and one weaning long overdue (folded under "Older than 2 weeks").
 * Written as a backup, to restore on a phone or in a browser (Add a farm > restore a backup).
 */
import { uuidv7 } from '@farm-register/core';
import { FarmStore, type EventDraft } from '../src/data/farm-store';
import { MemoryFileStore } from '../src/data/files';
import { BUILT_IN_MODULES } from '../src/data/modules';
import { openSqlJs } from '../src/data/sql';
import { toLocalIso } from '../src/data/time';

const DAY = 86_400_000;
const animal = (id: string) => ({ kind: 'animal', id });

export async function buildDemoBackup(now = new Date()): Promise<{ zip: Uint8Array; farmName: string }> {
  /** A day relative to today, at 9:00 local time. */
  const at = (days: number) => {
    const d = new Date(now.getTime() + days * DAY);
    d.setHours(9, 0, 0, 0);
    return toLocalIso(d);
  };
  const date = (days: number) => at(days).slice(0, 10);

  let clock = now.getTime() - 200 * DAY;
  const store = new FarmStore({ openDb: (data) => openSqlJs(data), files: new MemoryFileStore(), modules: BUILT_IN_MODULES, now: () => new Date(Math.min((clock += 60_000), now.getTime())) });
  await store.init();
  const farmName = 'Démo À faire';
  await store.setupFarm({ name: farmName, holding_number: '99999901', country: 'fr', species: ['goat'], owner: { name: 'Camille' } });

  const record = async (days: number, drafts: EventDraft[]) => {
    clock = Math.max(clock, now.getTime() + days * DAY + 3_600_000);
    const r = await store.appendEvents(drafts);
    if (!r.ok) throw new Error(`${date(days)}: ${r.reason} ${JSON.stringify(r.errors.slice(0, 3))}`);
  };
  let tagNo = 0;
  const register = (id: string, sex: string, name: string, days: number, origin = 'initial_inventory'): EventDraft[] => [
    { type: 'core.subject_registered', occurred_at: at(days), subjects: [animal(id)], payload: { species: 'goat', sex, origin, name, breed: 'alpine', birth_date: date(-900 - tagNo * 20) } },
    { type: 'core.identification', occurred_at: at(days), subjects: [animal(id)], payload: { scheme: 'national_id', value: `FR999999${String(++tagNo).padStart(5, '0')}`, carrier: 'ear_tag', reason: 'initial' } },
  ];

  // The herd: 12 does in "Lactation", 2 bucks, a buyer.
  const names = ['Blanchette', 'Noisette', 'Clochette', 'Praline', 'Cannelle', 'Réglisse', 'Biscotte', 'Vanille', 'Mirabelle', 'Pistache', 'Paprika', 'Caramel'];
  const does = names.map(() => uuidv7());
  const bucks = [uuidv7(), uuidv7()];
  const lactation = uuidv7();
  const buyer = uuidv7();
  await record(-200, [
    { type: 'core.subject_registered', occurred_at: at(-200), subjects: [{ kind: 'group', id: lactation }], payload: { name: 'Lactation' } },
    { type: 'core.party_registered', occurred_at: at(-200), subjects: [{ kind: 'party', id: buyer }], payload: { name: 'Négoce Exemple', roles: ['buyer'], holding_number: '99999999' } },
    ...does.flatMap((id, i) => register(id, 'female', names[i] as string, -200)),
    ...register(bucks[0] as string, 'male', 'Max', -200),
    ...register(bucks[1] as string, 'male', 'Filou', -200),
  ]);
  await record(-199, [{ type: 'core.group_assigned', occurred_at: at(-199), subjects: [...does.map(animal), { kind: 'group', id: lactation }], payload: {} }]);

  // Boosters: the whole "Lactation" group, due in 3 days -> "Booster for 12 animals · Lactation".
  await record(-170, [{ type: 'core.vaccination', occurred_at: at(-170), subjects: does.map(animal), payload: { product_name: 'Coglavax', disease: 'enterotoxaemia', next_due_on: date(3) } }]);

  // Kidding 57 days ago: 4 does, 2 kids each -> "Wean 8 kids" (one day late).
  const kidding = does.slice(0, 4);
  const birth = (dam: string, sire: string, sexes: string[]): EventDraft => {
    const kids = sexes.map((sex) => ({ id: uuidv7(), sex }));
    return { type: 'core.birth', occurred_at: '', subjects: [animal(dam), ...kids.map((k) => animal(k.id))], payload: { dam_id: dam, sire_id: sire, ease: 'unassisted', offspring: kids } };
  };
  for (const dam of kidding) await record(-57, [{ ...birth(dam, bucks[0] as string, ['female', 'male']), occurred_at: at(-57) }]);
  // An earlier kid never weaned -> folded under "Older than 2 weeks".
  await record(-80, [{ ...birth(does[4] as string, bucks[1] as string, ['female']), occurred_at: at(-80) }]);

  // Bred 148 days ago (goats: 150 days) -> "5 animals due to give birth" in 2 days.
  for (const dam of does.slice(5, 10)) await record(-148, [{ type: 'core.breeding', occurred_at: at(-148), subjects: [animal(dam)], payload: { method: 'natural', sire_id: bucks[1] } }]);

  // One batch treatment ending in 2 days -> "Milk withdrawal ends … for 6 animals", and the same for meat.
  await record(-5, [{ type: 'core.treatment', occurred_at: at(-5), subjects: does.slice(6, 12).map(animal), payload: { product_name: 'Oxytetracycline', route: 'injection_im', meat_withdrawal_until: date(2), milk_withdrawal_until: date(2) } }]);
  // Another doe treated alone, ending tomorrow: a row of its own.
  await record(-4, [{ type: 'core.treatment', occurred_at: at(-4), subjects: [animal(does[0] as string)], payload: { product_name: 'Metacam', milk_withdrawal_until: date(1) } }]);

  // Arrivals to notify (one per movement): 2 purchases this week -> "Notify 2 goat arrivals to the EdE".
  for (const [days, who] of [[-3, ['Perle', 'Opale']], [-1, ['Rubis']]] as const) {
    const ids = who.map(() => uuidv7());
    await record(days, [...ids.flatMap((id, i) => register(id, 'female', who[i] as string, days, 'purchased')), { type: 'core.movement', occurred_at: at(days), subjects: ids.map(animal), payload: { direction: 'in', reason: 'purchase', party_id: buyer } }]);
  }
  // Sales to notify: 2 sales this week -> "Notify 2 final goat departures (sale, slaughter) to the EdE".
  await record(-2, [{ type: 'core.exit', occurred_at: at(-2), subjects: [animal(bucks[0] as string)], payload: { cause: 'sale', party_id: buyer } }]);
  await record(-1, [{ type: 'core.exit', occurred_at: at(-1), subjects: [animal(does[11] as string)], payload: { cause: 'sale', party_id: buyer } }]);

  return { zip: await store.exportBackup(), farmName };
}
