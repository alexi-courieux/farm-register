// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * A made-up but realistic year on a goat farm, for measuring the app on a phone: 200 does and
 * 6 bucks, mating in November, scans in January, kidding in February–March, kids tagged, most
 * sold at a week old, replacement doelings weighed and weaned, vaccination twice, treatments
 * with withdrawal periods, a few deaths. Every event goes through `FarmStore.appendEvents`, so
 * it passes the same validation as the app. Deterministic (seeded), all names fictional.
 *
 * Returns a backup file (the same zip as Settings › Backup) to restore on the device.
 */
import { uuidv7 } from '@farm-register/core';
import { MemoryFileStore } from '../src/data/files.ts';
import { FarmStore, type EventDraft } from '../src/data/farm-store.ts';
import { BUILT_IN_MODULES } from '../src/data/modules.ts';
import { openSqlJs } from '../src/data/sql.ts';

export interface HerdOptions {
  does?: number;
  /** First day of the year of records (YYYY-MM-DD). */
  start?: string;
}

export interface HerdBackup {
  zip: Uint8Array;
  farmName: string;
  events: number;
  animals: number;
}

const MARKING_CODE = '123456';
const DAY = 86_400_000;
const animal = (id: string) => ({ kind: 'animal', id });

function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export async function buildHerdBackup({ does = 200, start = '2025-11-01' }: HerdOptions = {}): Promise<HerdBackup> {
  const random = rng(42);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)] as T;
  const startMs = Date.parse(`${start}T00:00:00Z`);
  const day = (n: number) => new Date(startMs + n * DAY).toISOString().slice(0, 10);
  const at = (n: number, hour = 9) => `${day(n)}T${String(hour).padStart(2, '0')}:00:00+01:00`;

  // The clock follows the events, so recorded_at reads like a real year of use.
  let clock = startMs;
  const store = new FarmStore({ openDb: (data) => openSqlJs(data), files: new MemoryFileStore(), modules: BUILT_IN_MODULES, now: () => new Date((clock += 1000)) });
  await store.init();
  const farmName = 'Chèvrerie des Essais';
  await store.setupFarm({ name: farmName, holding_number: `${MARKING_CODE}00`, country: 'fr', species: ['goat'], owner: { name: 'Camille' } });

  let order = 0;
  const nationalId = () => `FR${MARKING_CODE}${String(++order).padStart(5, '0')}`;
  const id = () => uuidv7(clock + Math.floor(random() * 1000));
  let count = 0;
  const record = async (n: number, drafts: EventDraft[]) => {
    if (!drafts.length) return;
    clock = Math.max(clock, startMs + n * DAY + 10 * 3_600_000);
    const r = await store.appendEvents(drafts);
    if (!r.ok) throw new Error(`Day ${day(n)}: ${r.reason} ${JSON.stringify(r.errors.slice(0, 3))}`);
    count += drafts.length;
  };
  const tag = (i: string, n: number): EventDraft => ({
    type: 'core.identification',
    occurred_at: at(n, 11),
    subjects: [animal(i)],
    payload: { scheme: 'national_id', value: nationalId(), carrier: 'ear_tag', reason: 'initial' },
  });

  // Groups, a buyer for the kids, the vet.
  const groups = { milking: id(), dry: id(), doelings: id() };
  const buyer = id();
  const vet = id();
  await record(0, [
    { type: 'core.subject_registered', occurred_at: at(0), subjects: [{ kind: 'group', id: groups.milking }], payload: { name: 'Lactation' } },
    { type: 'core.subject_registered', occurred_at: at(0), subjects: [{ kind: 'group', id: groups.dry }], payload: { name: 'Taries' } },
    { type: 'core.subject_registered', occurred_at: at(0), subjects: [{ kind: 'group', id: groups.doelings }], payload: { name: 'Chevrettes' } },
    { type: 'core.party_registered', occurred_at: at(0), subjects: [{ kind: 'party', id: buyer }], payload: { name: 'Négoce Exemple', roles: ['buyer'], holding_number: '99999999' } },
    { type: 'core.party_registered', occurred_at: at(0), subjects: [{ kind: 'party', id: vet }], payload: { name: 'Cabinet vétérinaire Exemple', roles: ['vet'] } },
  ]);

  // Starting inventory: the adults on the farm, each with its ear tag.
  const doeIds = Array.from({ length: does }, id);
  const buckIds = Array.from({ length: 6 }, id);
  const register = (i: string, sex: string, ageYears: number): EventDraft => ({
    type: 'core.subject_registered',
    occurred_at: at(0),
    subjects: [animal(i)],
    payload: { species: 'goat', sex, origin: 'initial_inventory', breed: pick(['alpine', 'alpine', 'saanen', 'cross']), birth_date: `${2025 - ageYears}-0${1 + Math.floor(random() * 4)}-1${Math.floor(random() * 9)}` },
  });
  for (let b = 0; b < doeIds.length; b += 50) {
    const batch = doeIds.slice(b, b + 50);
    await record(0, [...batch.map((d) => register(d, 'female', 1 + Math.floor(random() * 6))), ...batch.map((d) => tag(d, 0))]);
  }
  await record(0, [...buckIds.map((d) => register(d, 'male', 2 + Math.floor(random() * 3))), ...buckIds.map((d) => tag(d, 0))]);
  await record(1, [{ type: 'core.group_assigned', occurred_at: at(1), subjects: [...doeIds.map(animal), { kind: 'group', id: groups.milking }], payload: {} }]);

  // Mating in November, one event per doe as noted in the shed.
  const sireOf = new Map<string, string>();
  for (const d of doeIds) sireOf.set(d, pick(buckIds));
  for (let n = 5; n < 30; n += 5) {
    await record(
      n,
      doeIds.filter((_, i) => i % 5 === (n / 5 - 1)).map((d) => ({ type: 'core.breeding', occurred_at: at(n, 17), subjects: [animal(d)], payload: { method: 'natural', sire_id: sireOf.get(d) } })),
    );
  }

  // Scans at the end of December, then drying off into the dry group.
  const pregnant = doeIds.filter(() => random() < 0.9);
  const pregnantSet = new Set(pregnant);
  await record(
    58,
    doeIds.map((d) => ({ type: 'core.pregnancy_check', occurred_at: at(58), subjects: [animal(d)], payload: pregnantSet.has(d) ? { result: 'pregnant', method: 'ultrasound', foetus_count: 1 + Math.floor(random() * 3) } : { result: 'not_pregnant', method: 'ultrasound' } })),
  );
  await record(70, [{ type: 'core.group_assigned', occurred_at: at(70), subjects: [...pregnant.map(animal), { kind: 'group', id: groups.dry }], payload: { from_group_id: groups.milking } }]);

  // Vaccination of the adults before kidding (enterotoxaemia), one event per animal.
  const vaccinate = (n: number, ids: string[]) =>
    record(
      n,
      ids.map((d) => ({ type: 'core.vaccination', occurred_at: at(n, 8), subjects: [animal(d)], payload: { product_name: 'Vaccin entérotoxémie (exemple)', disease: 'enterotoxaemia', dose: 2, dose_unit: 'ml', route: 'injection_sc', next_due_on: day(n + 180) } })),
    );
  await vaccinate(80, [...doeIds, ...buckIds]);

  // Kidding over five weeks; kids tagged a few days later; males and most doelings sold at a week old.
  const kept: string[] = [];
  const dead = new Set<string>();
  for (let w = 0; w < 5; w++) {
    const n = 100 + w * 7;
    const week = pregnant.filter((_, i) => i % 5 === w);
    const kids: { id: string; sex: string; dam: string }[] = [];
    for (const dam of week) {
      const litter = 1 + Math.floor(random() * 2.6);
      const offspring = Array.from({ length: litter }, () => ({ id: id(), sex: random() < 0.5 ? 'female' : 'male', weight_kg: Math.round((2.8 + random() * 1.6) * 10) / 10 }));
      await record(n, [{ type: 'core.birth', occurred_at: at(n, 6), subjects: [animal(dam), ...offspring.map((o) => animal(o.id))], payload: { dam_id: dam, sire_id: sireOf.get(dam), ease: random() < 0.9 ? 'unassisted' : 'assisted', offspring } }]);
      kids.push(...offspring.map((o) => ({ id: o.id, sex: o.sex, dam })));
    }
    // Back into the milking group after kidding.
    await record(n + 1, [{ type: 'core.group_assigned', occurred_at: at(n + 1), subjects: [...week.map(animal), { kind: 'group', id: groups.milking }], payload: { from_group_id: groups.dry } }]);
    await record(n + 3, kids.map((k) => tag(k.id, n + 3)));
    const losses = kids.filter(() => random() < 0.04);
    for (const k of losses) dead.add(k.id);
    await record(n + 4, losses.map((k) => ({ type: 'core.exit', occurred_at: at(n + 4), subjects: [animal(k.id)], payload: { cause: 'death' } })));
    const alive = kids.filter((k) => !dead.has(k.id));
    const keep = alive.filter((k) => k.sex === 'female' && random() < 0.35);
    kept.push(...keep.map((k) => k.id));
    const keepSet = new Set(keep.map((k) => k.id));
    await record(n + 8, alive.filter((k) => !keepSet.has(k.id)).map((k) => ({ type: 'core.exit', occurred_at: at(n + 8, 14), subjects: [animal(k.id)], payload: { cause: 'sale', party_id: buyer, holding_number: '99999999' } })));
    await record(n + 8, keep.length ? [{ type: 'core.group_assigned', occurred_at: at(n + 8), subjects: [...keep.map((k) => animal(k.id)), { kind: 'group', id: groups.doelings }], payload: {} }] : []);
  }

  // Replacement doelings: weighed every month, weaned at about 8 weeks.
  for (let m = 0; m < 7; m++) {
    const n = 140 + m * 30;
    await record(n, kept.map((k) => ({ type: 'core.weighing', occurred_at: at(n, 10), subjects: [animal(k)], payload: { weight_kg: Math.round((8 + m * 4 + random() * 3) * 10) / 10 } })));
    if (m === 1) await record(n + 1, kept.map((k) => ({ type: 'core.weaning', occurred_at: at(n + 1, 10), subjects: [animal(k)], payload: { weight_kg: Math.round((14 + random() * 3) * 10) / 10 } })));
  }

  // Treatments through the year (mastitis, lameness, parasites), with withdrawal periods.
  // Not the does culled in the autumn (slice(0, 8)), which can't be treated after they left.
  const adults = doeIds.slice(8);
  for (let t = 0; t < 70; t++) {
    const n = 90 + Math.floor((t / 70) * 260);
    const d = pick(adults);
    const reason = pick(['mammite', 'boiterie', 'parasitisme']);
    await record(n, [
      {
        type: 'core.treatment',
        occurred_at: at(n, 18),
        subjects: [animal(d)],
        payload: { product_name: `Produit ${reason} (exemple)`, reason, dose: 5, dose_unit: 'ml', route: reason === 'mammite' ? 'intramammary' : 'injection_im', administered_by: 'Camille', duration_days: 3, meat_withdrawal_until: day(n + 28), milk_withdrawal_until: day(n + 7) },
      },
    ]);
  }

  // Autumn: a second vaccination, and a few old does leave.
  await vaccinate(270, [...doeIds, ...buckIds]);
  const culled = doeIds.slice(0, 8);
  await record(300, culled.map((d, i) => ({ type: 'core.exit', occurred_at: at(300, 15), subjects: [animal(d)], payload: i < 3 ? { cause: 'death' } : { cause: 'slaughter', party_id: buyer } })));
  await record(330, [{ type: 'core.note', occurred_at: at(330), subjects: [animal(pick(doeIds.slice(8)))], payload: { text: 'Boite de l’antérieur gauche, à surveiller.' } }]);

  const snapshot = store.getSnapshot();
  return { zip: await store.exportBackup(), farmName, events: count, animals: [...(snapshot.projection?.subjects.values() ?? [])].filter((s) => s.kind === 'animal').length };
}
