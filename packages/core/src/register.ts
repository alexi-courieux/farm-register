// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Register rows for exports (roadmap Phase 3). The core computes three generic tables
 * from the log; country modules choose the columns and their labels (`ExportDefinition`).
 * Registers are kept in date order and nothing is erased: corrected rows say so, and
 * struck-out entries are kept, marked, with the reason.
 *
 * Fields of every animal row: id_label, national_id, eid, eid_carrier, work_number, name,
 * species, sex, breed, birth_date, dam_national_id, tag_date.
 * - inventory: + entry_date, entry_cause, status
 * - movements: + date, direction (in/out), cause, party_name, party_address, party_holding,
 *   transporter_name, document_number, rendering_name
 * - treatments: date, end_date, kind (treatment/vaccination), product, route, dose, quantity,
 *   lot, reason, administered_by, prescriber, prescription_number, prescription_date,
 *   meat_until, milk_until, animals, animal_count, species
 * Every row also has `voided` ("yes" or empty), `note` (correction or strike-out reason).
 */
import { dateOf, type FarmEvent } from './events.ts';
import { matchFormat, workNumber } from './identifiers.ts';
import { effectiveEvents } from './projection/effective.ts';
import { project } from './projection/index.ts';
import type { AnimalState, PartyState, ProjectionState } from './projection/state.ts';
import type { Registry } from './registry.ts';

export type RegisterRow = Record<string, string | number | undefined>;

export interface RegisterOptions {
  /** First and last day included (YYYY-MM-DD). Inventory is taken at `to`. */
  from?: string;
  to: string;
  species?: readonly string[];
}

export interface RegisterRows {
  inventory: RegisterRow[];
  movements: RegisterRow[];
  treatments: RegisterRow[];
}

const META = new Set(['core.correction', 'core.void']);

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function activeId(a: AnimalState, scheme: string) {
  return a.identifiers.findLast((i) => i.scheme === scheme && !i.replaced_at);
}

export function animalFields(a: AnimalState | undefined, state: ProjectionState, registry: Registry): RegisterRow {
  if (!a) return {};
  const national = activeId(a, 'national_id')?.value;
  const eid = activeId(a, 'eid');
  const format = national ? matchFormat(national, registry.identifierFormats, a.species) : undefined;
  const dam = a.dam_id ? state.subjects.get(a.dam_id) : undefined;
  const firstTag = a.identifiers.find((i) => i.scheme === 'national_id');
  return {
    id_label: national ?? eid?.value ?? a.name ?? `#${a.id.slice(-6)}`,
    national_id: national,
    eid: eid?.value,
    eid_carrier: eid?.carrier,
    work_number: national && format ? workNumber(national, format) : undefined,
    name: a.name,
    species: a.species,
    sex: a.sex,
    breed: a.breed,
    birth_date: a.birth_date,
    dam_national_id: dam?.kind === 'animal' ? activeId(dam, 'national_id')?.value : undefined,
    tag_date: firstTag ? dateOf(firstTag.assigned_at) : undefined,
  };
}

function partyOf(state: ProjectionState, id: unknown): PartyState | undefined {
  const p = typeof id === 'string' ? state.subjects.get(id) : undefined;
  return p?.kind === 'party' ? p : undefined;
}

function address(p: PartyState | undefined): string | undefined {
  if (!p?.address) return undefined;
  const a = p.address;
  return [a['line1'], a['line2'], [a['postal_code'], a['city']].filter(Boolean).join(' '), a['country']].filter(Boolean).join(', ') || undefined;
}

const ORIGIN_CAUSE: Record<string, string> = { purchased: 'purchase', initial_inventory: 'initial_inventory', born_on_farm: 'birth', other: 'other' };

export function registerRows(log: readonly FarmEvent[], registry: Registry, options: RegisterOptions): RegisterRows {
  const { events: effective } = effectiveEvents(log);
  const state = project(log, registry);
  const effectiveIds = new Set(effective.map((e) => e.id));
  const correctionReason = new Map<string, string>();
  const voidReason = new Map<string, string>();
  for (const e of log) {
    const target = e.payload['target_event_id'];
    if (typeof target !== 'string') continue;
    if (e.type === 'core.correction') correctionReason.set(target, String(e.payload['reason'] ?? ''));
    if (e.type === 'core.void') voidReason.set(target, String(e.payload['reason'] ?? ''));
  }
  // Effective events, plus the struck-out ones (kept in the register, marked).
  const voided = log.filter((e) => !META.has(e.type) && !effectiveIds.has(e.id) && voidReason.has(e.id));
  const all = [...effective.map((e) => ({ e, voided: false })), ...voided.map((e) => ({ e, voided: true }))]
    .filter(({ e }) => dateOf(e.occurred_at) <= options.to && (!options.from || dateOf(e.occurred_at) >= options.from))
    .toSorted((a, b) => a.e.occurred_at.localeCompare(b.e.occurred_at) || a.e.id.localeCompare(b.e.id));

  const animal = (id: string | undefined) => {
    const s = id ? state.subjects.get(id) : undefined;
    return s?.kind === 'animal' ? s : undefined;
  };
  const wanted = (a: AnimalState | undefined) => !!a && (!options.species || options.species.includes(a.species));
  const marks = (e: FarmEvent, isVoided: boolean): RegisterRow => ({
    voided: isVoided ? 'yes' : undefined,
    note: isVoided ? voidReason.get(e.id) : correctionReason.get(e.id),
  });

  const movements: RegisterRow[] = [];
  const treatments: RegisterRow[] = [];
  for (const { e, voided: isVoided } of all) {
    const date = dateOf(e.occurred_at);
    const p = e.payload;
    const row = (a: AnimalState | undefined, fields: RegisterRow) => {
      if (wanted(a)) movements.push({ date, ...animalFields(a, state, registry), ...fields, ...marks(e, isVoided) });
    };
    if (e.type === 'core.subject_registered' && e.subjects[0]?.kind === 'animal') {
      row(animal(e.subjects[0].id), { direction: 'in', cause: ORIGIN_CAUSE[String(p['origin'] ?? 'other')] ?? 'other' });
    } else if (e.type === 'core.birth') {
      for (const o of (p['offspring'] as { id: string; stillborn?: boolean }[]) ?? []) row(animal(o.id), { direction: 'in', cause: o.stillborn ? 'stillbirth' : 'birth' });
    } else if (e.type === 'core.movement' || e.type === 'core.exit') {
      const party = partyOf(state, p['party_id']);
      const fields: RegisterRow = {
        direction: e.type === 'core.exit' ? 'out' : String(p['direction']),
        cause: String(e.type === 'core.exit' ? p['cause'] : p['reason']),
        party_name: party?.name,
        party_address: address(party),
        party_holding: (p['holding_number'] as string | undefined) ?? party?.holding_number,
        transporter_name: partyOf(state, p['transporter_party_id'])?.name,
        document_number: p['document_number'] as string | undefined,
        rendering_name: partyOf(state, p['carcass_party_id'])?.name,
      };
      for (const s of e.subjects) if (s.kind === 'animal') row(animal(s.id), fields);
    } else if (e.type === 'core.treatment' || e.type === 'core.vaccination') {
      const animals = e.subjects.filter((s) => s.kind === 'animal').map((s) => animal(s.id)).filter(wanted) as AnimalState[];
      if (!animals.length) continue;
      const prescription = typeof p['prescription_id'] === 'string' ? effective.find((x) => x.id === p['prescription_id']) : undefined;
      const ref = p['product_ref'] as { quantity?: number; unit?: string; lot_number?: string; more?: { lot_number?: string; quantity: number }[] } | undefined;
      // One product from several lots (a bottle ran out): the total used, and each lot with its share.
      const more = Array.isArray(ref?.more) ? ref.more : [];
      const used = ref?.quantity !== undefined ? Math.round((ref.quantity + more.reduce((n, m) => n + m.quantity, 0)) * 1e9) / 1e9 : undefined;
      const unit = ref?.unit ? ` ${ref.unit}` : '';
      const lots = more.length ? [{ lot_number: ref?.lot_number, quantity: ref?.quantity }, ...more].map((l) => `${l.lot_number ?? '–'} (${l.quantity}${unit})`).join(', ') : ref?.lot_number;
      const duration = typeof p['duration_days'] === 'number' ? p['duration_days'] : undefined;
      treatments.push({
        date,
        end_date: duration ? addDays(date, duration - 1) : undefined,
        kind: e.type === 'core.treatment' ? 'treatment' : 'vaccination',
        product: p['product_name'] as string,
        route: p['route'] as string | undefined,
        dose: p['dose'] !== undefined ? `${String(p['dose'])}${p['dose_unit'] ? ` ${String(p['dose_unit'])}` : ''}` : undefined,
        quantity: used !== undefined ? `${used}${unit}` : undefined,
        lot: lots,
        reason: (p['reason'] ?? p['disease']) as string | undefined,
        administered_by: p['administered_by'] as string | undefined,
        prescriber: prescription?.payload['prescriber_name'] as string | undefined,
        prescription_number: prescription?.payload['prescription_number'] as string | undefined,
        prescription_date: prescription?.payload['issued_on'] as string | undefined,
        meat_until: p['meat_withdrawal_until'] as string | undefined,
        milk_until: p['milk_withdrawal_until'] as string | undefined,
        animals: animals.map((a) => animalFields(a, state, registry)['id_label']).join(', '),
        animal_count: animals.length,
        species: [...new Set(animals.map((a) => a.species))].join(', '),
        ...marks(e, isVoided),
      });
    }
  }

  // Inventory: the herd as it was at the end of the period.
  const atEnd = project(
    log.filter((e) => dateOf(e.occurred_at) <= options.to || META.has(e.type)),
    registry,
  );
  const inventory = [...atEnd.subjects.values()]
    .filter((s): s is AnimalState => s.kind === 'animal' && (s.status === 'present' || s.status === 'away') && wanted(s))
    .map((a): RegisterRow => {
      const reg = effective.find((e) => e.type === 'core.subject_registered' && e.subjects[0]?.id === a.id);
      return {
        ...animalFields(animal(a.id) ?? a, state, registry),
        entry_date: dateOf(a.registered_at),
        entry_cause: reg ? (ORIGIN_CAUSE[String(reg.payload['origin'] ?? 'other')] ?? 'other') : 'birth',
        status: a.status,
      };
    })
    .toSorted((x, y) => String(x['species']).localeCompare(String(y['species'])) || Number(!x['national_id']) - Number(!y['national_id']) || String(x['id_label']).localeCompare(String(y['id_label']), undefined, { numeric: true }));

  return { inventory, movements, treatments };
}
