// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * A small made-up farm to try the whole app on a phone: goats and cattle, a kidding season, treatments
 * with live withdrawal periods, vaccinations with a booster coming up, milk, stock (feed, medicines, a
 * vaccine, lots running low and nearing their date), and two daily rations that the app records on
 * the first start. Dated from today, so reminders and withdrawals are live whenever it is generated.
 * Every event goes through `FarmStore.appendEvents` (same validation as the app). Fictional names.
 *
 * Returns a backup file (the same zip as Settings › Backup) to restore on a fresh install.
 */
import { uuidv7 } from '@farm-register/core';
import { MemoryFileStore } from '../src/data/files.ts';
import { FarmStore, type EventDraft } from '../src/data/farm-store.ts';
import { BUILT_IN_MODULES } from '../src/data/modules.ts';
import { openSqlJs } from '../src/data/sql.ts';

export interface SampleFarm {
  zip: Uint8Array;
  /** The store the farm was recorded in (for tests). */
  store: FarmStore;
  farmName: string;
  events: number;
}

const DAY = 86_400_000;
const GOAT_MARK = '123456';
const COW_MARK = '654321';
const animal = (id: string) => ({ kind: 'animal', id });
const group = (id: string) => ({ kind: 'group', id });
const party = (id: string) => ({ kind: 'party', id });
const item = (id: string) => ({ kind: 'item', id });

function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export async function buildSampleFarm(now: Date = new Date()): Promise<SampleFarm> {
  const random = rng(7);
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  /** The date `n` days ago, as YYYY-MM-DD (negative: in the future). */
  const ago = (n: number) => {
    const d = new Date(midnight - n * DAY);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const at = (n: number, hour = 9) => `${ago(n)}T${String(hour).padStart(2, '0')}:00:00+01:00`;

  // The clock follows the events (never past now), so recorded_at reads like real use.
  let clock = midnight - 430 * DAY;
  const store = new FarmStore({ openDb: (data) => openSqlJs(data), files: new MemoryFileStore(), modules: BUILT_IN_MODULES, now: () => new Date(Math.min((clock += 1000), now.getTime())) });
  await store.init();
  const farmName = 'Ferme des Essais';
  await store.setupFarm({ name: farmName, holding_number: `${GOAT_MARK}00`, country: 'fr', species: ['goat', 'cattle'], owner: { name: 'Camille' } });
  await store.setModuleEnabled('dairy', true);
  await store.setModuleEnabled('stock', true);
  await store.addUser({ name: 'Sam (employee)', role: 'employee', pin: '1234' });
  await store.addUser({ name: 'Vera (vet)', role: 'vet', pin: '1234' });

  const id = () => uuidv7(clock);
  let count = 0;
  const record = async (n: number, drafts: EventDraft[]) => {
    if (!drafts.length) return;
    clock = Math.max(clock, midnight - n * DAY + 10 * 3_600_000);
    const r = await store.appendEvents(drafts);
    if (!r.ok) throw new Error(`${ago(n)}: ${r.reason} ${JSON.stringify(r.errors.slice(0, 3))}`);
    count += drafts.length;
  };
  let goatNo = 0;
  let cowNo = 0;
  const goatId = () => `FR${GOAT_MARK}${String(++goatNo).padStart(5, '0')}`;
  const cowId = () => `FR${COW_MARK}${String(++cowNo).padStart(4, '0')}`;
  const tag = (animalId: string, n: number, value: string): EventDraft => ({ type: 'core.identification', occurred_at: at(n, 11), subjects: [animal(animalId)], payload: { scheme: 'national_id', value, carrier: 'ear_tag', reason: 'initial' } });

  // --- Day 430: contacts, groups -------------------------------------------------------------
  const g = { lactation: id(), dry: id(), doelings: id(), cows: id() };
  const p = { buyer: id(), supplier: id(), vet: id(), rendering: id() };
  await record(430, [
    { type: 'core.party_registered', occurred_at: at(430), subjects: [party(p.buyer)], payload: { name: 'Négoce Exemple', roles: ['buyer'], holding_number: '99999999', address: { line1: '12 route des Prés', postal_code: '12000', city: 'Rodez' } } },
    { type: 'core.party_registered', occurred_at: at(430), subjects: [party(p.supplier)], payload: { name: 'Coopérative Exemple', roles: ['supplier'] } },
    { type: 'core.party_registered', occurred_at: at(430), subjects: [party(p.vet)], payload: { name: 'Cabinet vétérinaire Exemple', roles: ['vet'], phone: '05 00 00 00 00' } },
    { type: 'core.party_registered', occurred_at: at(430), subjects: [party(p.rendering)], payload: { name: 'Équarrissage Exemple', roles: ['rendering'] } },
    { type: 'core.subject_registered', occurred_at: at(430), subjects: [group(g.lactation)], payload: { name: 'Lactation' } },
    { type: 'core.subject_registered', occurred_at: at(430), subjects: [group(g.dry)], payload: { name: 'Taries' } },
    { type: 'core.subject_registered', occurred_at: at(430), subjects: [group(g.doelings)], payload: { name: 'Chevrettes' } },
    { type: 'core.subject_registered', occurred_at: at(430), subjects: [group(g.cows)], payload: { name: 'Vaches' } },
  ]);

  // --- Initial inventory: 24 does (the first few named), 3 bucks, 3 cows ------------------------------
  const NAMES = ['Blanchette', 'Noisette', 'Marguerite', 'Biquette', 'Pervenche', 'Réglisse'];
  const does = Array.from({ length: 24 }, id);
  const bucks = Array.from({ length: 3 }, id);
  const cows = Array.from({ length: 3 }, id);
  const doeTags = new Map(does.map((d) => [d, goatId()]));
  const reg = (a: string, payload: Record<string, unknown>): EventDraft => ({ type: 'core.subject_registered', occurred_at: at(420), subjects: [animal(a)], payload });
  await record(420, [
    ...does.map((d, i) => reg(d, { species: 'goat', sex: 'female', origin: 'initial_inventory', breed: i % 3 === 0 ? 'saanen' : 'alpine', birth_date: ago(900 + i * 30), ...(NAMES[i] ? { name: NAMES[i] } : {}) })),
    ...bucks.map((b, i) => reg(b, { species: 'goat', sex: 'male', origin: i === 0 ? 'purchased' : 'initial_inventory', breed: 'alpine', birth_date: ago(1100) })),
    ...cows.map((c, i) => reg(c, { species: 'cattle', sex: 'female', origin: 'initial_inventory', breed: ['normande', 'montbeliarde', 'prim_holstein'][i], birth_date: ago(1500 + i * 200), name: ['Rosine', 'Fauvette', 'Tulipe'][i] })),
  ]);
  await record(420, [...does.map((d) => tag(d, 420, doeTags.get(d) ?? '')), ...bucks.map((b) => tag(b, 420, goatId())), ...cows.map((c) => tag(c, 420, cowId()))]);
  await record(419, [
    { type: 'core.group_assigned', occurred_at: at(419), subjects: [...does.map(animal), group(g.dry)], payload: {} },
    { type: 'core.group_assigned', occurred_at: at(419), subjects: [...cows.map(animal), group(g.cows)], payload: {} },
  ]);

  // --- Stock: products and deliveries ---------------------------------------------------------------
  const s = { hay: id(), feed: id(), wormer: id(), vaccine: id(), dip: id() };
  await record(180, [
    { type: 'stock.item_added', occurred_at: at(180), subjects: [item(s.hay)], payload: { name: 'Foin', category: 'feed', unit: 'kg', low_stock_at: 300 } },
    { type: 'stock.item_added', occurred_at: at(180), subjects: [item(s.feed)], payload: { name: 'Aliment complet chèvres', category: 'feed', unit: 'kg', low_stock_at: 200 } },
    { type: 'stock.item_added', occurred_at: at(180), subjects: [item(s.wormer)], payload: { name: 'Vermifuge (exemple)', category: 'medicine', unit: 'ml', low_stock_at: 50 } },
    { type: 'stock.item_added', occurred_at: at(180), subjects: [item(s.vaccine)], payload: { name: 'Vaccin entérotoxémie (exemple)', category: 'vaccine', unit: 'dose', low_stock_at: 20 } },
    { type: 'stock.item_added', occurred_at: at(180), subjects: [item(s.dip)], payload: { name: 'Produit de trempage', category: 'milking', unit: 'l' } },
  ]);
  await record(120, [
    { type: 'stock.received', occurred_at: at(120), subjects: [item(s.wormer)], payload: { quantity: 250, lot_number: 'W-2601', expires_on: ago(-20), supplier_id: p.vet, price_eur: 38.5, invoice_number: 'F-2214' } },
    { type: 'stock.received', occurred_at: at(120), subjects: [item(s.vaccine)], payload: { quantity: 60, lot_number: 'V-77', expires_on: ago(-25), supplier_id: p.vet, price_eur: 54, invoice_number: 'F-2214' } },
  ]);
  await record(90, [
    { type: 'stock.received', occurred_at: at(90), subjects: [item(s.hay)], payload: { quantity: 3000, supplier_id: p.supplier, price_eur: 420, invoice_number: 'C-9071' } },
    { type: 'stock.received', occurred_at: at(60), subjects: [item(s.feed)], payload: { quantity: 1000, supplier_id: p.supplier, price_eur: 380, invoice_number: 'C-9102' } },
    { type: 'stock.received', occurred_at: at(60), subjects: [item(s.dip)], payload: { quantity: 20 } },
  ]);
  // A second wormer lot, a month before the first runs out of date.
  await record(35, [{ type: 'stock.received', occurred_at: at(35), subjects: [item(s.wormer)], payload: { quantity: 140, lot_number: 'W-2602', expires_on: ago(-300), supplier_id: p.vet, price_eur: 24, invoice_number: 'F-2301' } }]);

  // --- Mating and kidding ---------------------------------------------------------------------------
  const kidders = does.slice(0, 16); // kidded about 45 days ago
  const late = does.slice(16, 18); // kidded about 8 days ago
  const dueSoon = does.slice(18, 22); // bred about 148 days ago: due in about 2 days
  const bredNow = does.slice(22); // bred about 50 days ago
  const sire = bucks[1] as string;
  const breeding = (n: number, list: string[]): EventDraft[] => list.map((d) => ({ type: 'core.breeding', occurred_at: at(n, 17), subjects: [animal(d)], payload: { method: 'natural', sire_id: sire } }));
  await record(200, breeding(200, kidders));
  await record(160, breeding(158, late));
  await record(148, breeding(148, dueSoon));
  await record(100, dueSoon.map((d) => ({ type: 'core.pregnancy_check', occurred_at: at(100), subjects: [animal(d)], payload: { result: 'pregnant', method: 'ultrasound', foetus_count: 2 } })));
  await record(50, breeding(50, bredNow));

  // Vaccination: the herd's booster comes due in ten days.
  await record(170, [...does, ...bucks].map((a): EventDraft => ({ type: 'core.vaccination', occurred_at: at(170, 8), subjects: [animal(a)], payload: { product_name: 'Vaccin entérotoxémie (exemple)', disease: 'enterotoxaemia', dose: 2, dose_unit: 'ml', route: 'injection_sc', next_due_on: ago(-10) } })));

  // Kidding about 45 days ago; kids tagged, males sold at a month, doelings kept.
  const kids: { id: string; sex: string }[] = [];
  const keptDoelings: string[] = [];
  for (const [i, dam] of kidders.entries()) {
    const litter = 1 + (i % 3 === 0 ? 1 : 0) + (i % 7 === 0 ? 1 : 0);
    const offspring = Array.from({ length: litter }, (_, k) => ({ id: id(), sex: (i + k) % 2 === 0 ? 'female' : 'male', weight_kg: Math.round((3 + random()) * 10) / 10 }));
    await record(45, [{ type: 'core.birth', occurred_at: at(45, 6), subjects: [animal(dam), ...offspring.map((o) => animal(o.id))], payload: { dam_id: dam, sire_id: sire, ease: 'unassisted', offspring } }]);
    kids.push(...offspring);
  }
  await record(44, [{ type: 'core.group_assigned', occurred_at: at(44), subjects: [...kidders.map(animal), group(g.lactation)], payload: { from_group_id: g.dry } }]);
  await record(42, kids.map((k) => tag(k.id, 42, goatId())));
  const males = kids.filter((k) => k.sex === 'male');
  const females = kids.filter((k) => k.sex === 'female');
  keptDoelings.push(...females.slice(0, 6).map((k) => k.id));
  await record(35, males.map((k): EventDraft => ({ type: 'core.exit', occurred_at: at(35, 14), subjects: [animal(k.id)], payload: { cause: 'sale', party_id: p.buyer, holding_number: '99999999' } })));
  await record(35, [{ type: 'core.group_assigned', occurred_at: at(35), subjects: [...keptDoelings.map(animal), group(g.doelings)], payload: {} }]);
  await record(20, keptDoelings.map((k) => ({ type: 'core.weighing', occurred_at: at(20, 10), subjects: [animal(k)], payload: { weight_kg: Math.round((11 + random() * 3) * 10) / 10 } })));
  // Two does kidded about eight days ago: the newborns still need their ear tags.
  const lateKids: string[] = [];
  for (const dam of late) {
    const offspring = [{ id: id(), sex: 'female', weight_kg: 3.4 }, { id: id(), sex: 'male', weight_kg: 3.9 }];
    await record(8, [{ type: 'core.birth', occurred_at: at(8, 7), subjects: [animal(dam), ...offspring.map((o) => animal(o.id))], payload: { dam_id: dam, sire_id: sire, ease: 'unassisted', offspring } }]);
    lateKids.push(...offspring.map((o) => o.id));
  }
  await record(7, [{ type: 'core.group_assigned', occurred_at: at(7), subjects: [...late.map(animal), group(g.lactation)], payload: { from_group_id: g.dry } }]);

  // --- Cows: a calving, a sale ---------------------------------------------------------------------------
  const calf = id();
  await record(30, [{ type: 'core.birth', occurred_at: at(30, 5), subjects: [animal(cows[0] as string), animal(calf)], payload: { dam_id: cows[0], ease: 'assisted', offspring: [{ id: calf, sex: 'female', weight_kg: 38 }] } }]);
  await record(27, [tag(calf, 27, cowId())]);

  // --- Treatments: medicines taken from stock, one milk and meat withdrawal still running --------------------
  const treat = (n: number, a: string, quantity: number, lot: string, more: { lot_number: string; quantity: number }[] = []): EventDraft => ({
    type: 'core.treatment',
    occurred_at: at(n, 18),
    subjects: [animal(a)],
    payload: { product_name: 'Vermifuge (exemple)', product_ref: { item_id: s.wormer, lot_number: lot, quantity, unit: 'ml', ...(more.length ? { more } : {}) }, dose: 10, dose_unit: 'ml', route: 'oral', reason: 'parasitisme', administered_by: 'Camille' },
  });
  // Lot W-2601 (250 mL): six treatments of 40 mL leave 10, used up by the last treatment. Lot W-2602 (140 mL): three of 31, then 21 more in the last, leave 26 mL: below the 50 mL threshold.
  for (let t = 0; t < 9; t++) await record(60 - t * 6, [t < 6 ? treat(60 - t * 6, does[t + 2] as string, 40, 'W-2601') : treat(60 - t * 6, does[t + 2] as string, 31, 'W-2602')]);
  // Three days ago: milk and meat withdrawal still running (try recording milk for Marguerite, to the tank).
  await record(3, [
    {
      type: 'core.treatment',
      occurred_at: at(3, 18),
      subjects: [animal(does[2] as string)],
      payload: { product_name: 'Antibiotique mammite (exemple)', reason: 'mammite', dose: 5, dose_unit: 'ml', route: 'intramammary', administered_by: 'Camille', duration_days: 3, meat_withdrawal_until: ago(-25), milk_withdrawal_until: ago(-4) },
    },
  ]);
  // The last 10 mL of the first bottle, and the other 21 mL from the second: one treatment, two lots.
  await record(3, [treat(3, does[3] as string, 10, 'W-2601', [{ lot_number: 'W-2602', quantity: 21 }])]);

  // --- Dairy: the herd's tank every day for two weeks, a few does milked one by one ---------------------------
  const milkers = [...kidders, ...late];
  for (let n = 14; n >= 1; n--) {
    const drafts: EventDraft[] = [
      { type: 'dairy.milk_recorded', occurred_at: at(n, 7), subjects: [group(g.lactation)], payload: { milking: 'morning', volume_l: Math.round((38 + random() * 8) * 10) / 10, destination: 'tank', animal_count: kidders.length } },
      { type: 'dairy.milk_recorded', occurred_at: at(n, 18), subjects: [group(g.lactation)], payload: { milking: 'evening', volume_l: Math.round((34 + random() * 8) * 10) / 10, destination: 'tank', animal_count: kidders.length } },
    ];
    for (const d of milkers.slice(0, 3)) drafts.push({ type: 'dairy.milk_recorded', occurred_at: at(n, 7), subjects: [animal(d)], payload: { milking: 'morning', volume_l: Math.round((2.2 + random() * 1.2) * 10) / 10, destination: 'tank' } });
    await record(n, drafts);
  }

  // --- Rations: the app records the days by itself when it opens ---------------------------------------------
  await record(5, [{ type: 'stock.ration_set', occurred_at: at(5, 8), subjects: [item(s.hay), group(g.lactation)], payload: { quantity: 30, note: 'Foin à volonté, 30 kg par jour' } }]);
  await record(3, [{ type: 'stock.ration_set', occurred_at: at(3, 8), subjects: [item(s.feed), group(g.lactation)], payload: { quantity: 6 } }]);

  // --- Other history: a death, a note ---------------------------------------------------------------------
  await record(20, [{ type: 'core.exit', occurred_at: at(20, 9), subjects: [animal(does[5] as string)], payload: { cause: 'death', party_id: p.rendering, document_number: 'EQ-2026-0457' } }]);
  await record(12, [{ type: 'core.note', occurred_at: at(12), subjects: [animal(does[1] as string)], payload: { text: 'Boite de l’antérieur gauche, à surveiller.' } }]);
  void lateKids;

  return { zip: await store.exportBackup(), store, farmName, events: count };
}
