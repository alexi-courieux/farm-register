// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Herd import (onboarding): turns spreadsheet rows into registration events, one row per
 * animal. Pure: the page shows the plan as a dry run, then records it. Each row gives a
 * core.subject_registered plus its identifications; a group column adds group moves.
 */
import { normalizeIdentifier, type AnimalState, type GroupState, type Registry } from '@farm-register/core';
import type { EventDraft } from '@/data/farm-store';
import { uniqueMatch } from '@/features/animals/display';

export const IMPORT_FIELDS = ['national_id', 'eid', 'name', 'sex', 'birth_date', 'species', 'breed', 'dam', 'sire', 'group'] as const;
export type ImportField = (typeof IMPORT_FIELDS)[number];
/** Which column (index) holds each field. */
export type Mapping = Partial<Record<ImportField, number>>;

export interface ImportProblem {
  code: string;
  severity: 'error' | 'warning';
  field?: ImportField;
  value?: string;
}

export interface RowPlan {
  /** Line in the file (1 = the header). */
  line: number;
  animalId: string;
  label: string;
  problems: ImportProblem[];
  drafts: EventDraft[];
}

export interface ImportPlan {
  rows: (RowPlan & { group: string })[];
}

export interface ImportContext {
  registry: Registry;
  animals: readonly AnimalState[];
  groups: readonly GroupState[];
  /** Used when there is no species column (a farm with one species). */
  defaultSpecies?: string;
  origin: 'initial_inventory' | 'purchased' | 'other';
  occurredAt: string;
  today: string;
  newId: () => string;
}

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Header names farmers and herd software use, in English and French (compared without accents or punctuation). */
const SYNONYMS: Record<ImportField, string[]> = {
  national_id: ['national id', 'official id', 'ear tag', 'tag', 'id', 'numero national', 'n national', 'no national', 'numero', 'identifiant', 'boucle', 'numero d identification', 'n identification', 'numero identification', 'num national'],
  eid: ['eid', 'rfid', 'electronic id', 'electronic', 'puce', 'numero electronique', 'n electronique', 'transpondeur', 'bolus'],
  name: ['name', 'nom'],
  sex: ['sex', 'sexe', 's'],
  birth_date: ['birth date', 'date of birth', 'dob', 'born', 'date de naissance', 'naissance', 'ne le', 'nee le', 'date naissance', 'date nais'],
  species: ['species', 'espece'],
  breed: ['breed', 'race', 'type racial', 'code race'],
  dam: ['dam', 'mother', 'mere', 'n mere', 'numero mere', 'num mere', 'id mere'],
  sire: ['sire', 'father', 'pere', 'n pere', 'numero pere', 'num pere', 'id pere'],
  group: ['group', 'groupe', 'lot', 'batch'],
};

export function guessMapping(headers: readonly string[]): Mapping {
  const mapping: Mapping = {};
  const used = new Set<number>();
  for (const field of IMPORT_FIELDS) {
    const i = headers.findIndex((h, n) => !used.has(n) && SYNONYMS[field].includes(fold(h)));
    if (i !== -1) {
      mapping[field] = i;
      used.add(i);
    }
  }
  return mapping;
}

/** female/male from F, M, femelle, mâle, female, male, and the French codes 2 / 1. */
export function parseSex(value: string): 'female' | 'male' | undefined {
  const v = fold(value);
  if (['f', 'female', 'femelle', 'fem', '2', 'chevre', 'vache', 'genisse', 'chevrette'].includes(v)) return 'female';
  if (['m', 'male', 'masculin', '1', 'bouc', 'taureau', 'chevreau', 'veau'].includes(v)) return 'male';
  return undefined;
}

/** A date from YYYY-MM-DD, DD/MM/YYYY, DD/MM/YY, DD-MM-YYYY or DD.MM.YYYY (French order: day first). */
export function parseDate(value: string): string | undefined {
  const v = value.trim();
  let y: number, m: number, d: number;
  let match = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v);
  if (match) [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  else {
    match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(v);
    if (!match) return undefined;
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (y < 100) y += y > 50 ? 1900 : 2000;
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return undefined;
  return date.toISOString().slice(0, 10);
}

function findSpecies(value: string, registry: Registry, labels: (id: string) => string[]): string | undefined {
  const v = fold(value);
  return registry.species.find((s) => s.id === v || labels(s.id).some((l) => fold(l) === v) || (v.length >= 3 && fold(s.id).startsWith(v)))?.id;
}

export function planImport(rows: readonly (readonly string[])[], mapping: Mapping, ctx: ImportContext, speciesLabels: (id: string) => string[] = () => [], breedLabels: (species: string, breed: string) => string[] = () => []): ImportPlan {
  const cell = (row: readonly string[], f: ImportField) => (mapping[f] === undefined ? '' : (row[mapping[f]] ?? '').trim());
  const existing = new Map<string, AnimalState>();
  for (const a of ctx.animals) for (const i of a.identifiers) if (!i.replaced_at) existing.set(normalizeIdentifier(i.value), a);

  // First pass: ids and identifiers of every row, so dams and sires can be found in the same file.
  const firstPass = rows.map((row, n) => ({ row, line: n + 2, id: ctx.newId(), national: normalizeIdentifier(cell(row, 'national_id')), eid: normalizeIdentifier(cell(row, 'eid')) }));
  const seen = new Map<string, number>();

  const plans: RowPlan[] = firstPass.map(({ row, line, id, national, eid }) => {
    const problems: ImportProblem[] = [];
    const err = (code: string, field?: ImportField, value?: string) => problems.push({ code, severity: 'error', ...(field ? { field } : {}), ...(value ? { value } : {}) });
    const warn = (code: string, field?: ImportField, value?: string) => problems.push({ code, severity: 'warning', ...(field ? { field } : {}), ...(value ? { value } : {}) });

    const rawSpecies = cell(row, 'species');
    const species = rawSpecies ? findSpecies(rawSpecies, ctx.registry, speciesLabels) : ctx.defaultSpecies;
    if (!species && rawSpecies) err('unknown_species', 'species', rawSpecies);
    else if (!species) err('missing_species', 'species');

    const rawSex = cell(row, 'sex');
    const sex = parseSex(rawSex);
    if (!sex && rawSex) err('bad_sex', 'sex', rawSex);
    else if (!sex) err('missing_sex', 'sex');

    const rawBirth = cell(row, 'birth_date');
    const birth = rawBirth ? parseDate(rawBirth) : undefined;
    if (rawBirth && !birth) err('bad_date', 'birth_date', rawBirth);
    if (birth && birth > ctx.today) err('future_date', 'birth_date', rawBirth);

    const rawBreed = cell(row, 'breed');
    const breeds = ctx.registry.species.find((s) => s.id === species)?.breeds ?? [];
    const breed = rawBreed ? breeds.find((b) => b.id === fold(rawBreed).replaceAll(' ', '_') || breedLabels(species ?? '', b.id).some((l) => fold(l) === fold(rawBreed)))?.id : undefined;
    if (rawBreed && !breed) warn('unknown_breed', 'breed', rawBreed);

    for (const [field, value] of [['national_id', national], ['eid', eid]] as const) {
      if (!value) continue;
      const other = existing.get(value);
      if (other) err('already_registered', field, value);
      const before = seen.get(value);
      if (before !== undefined) err('duplicate_in_file', field, String(before));
      else seen.set(value, line);
    }
    const name = cell(row, 'name');
    if (!national && !eid && !name) err('no_identifier');
    else if (!national) warn('no_national_id', 'national_id');

    const parent = (field: 'dam' | 'sire', sexWanted: 'female' | 'male'): string | undefined => {
      const raw = cell(row, field);
      if (!raw) return undefined;
      const q = normalizeIdentifier(raw);
      const inFile = firstPass.find((p) => p.national && (p.national === q || p.national.endsWith(q)) && parseSex(cell(p.row, 'sex')) === sexWanted);
      if (inFile) return inFile.id;
      const known = uniqueMatch(
        ctx.animals.filter((a) => a.sex === sexWanted),
        raw,
        ctx.registry,
      );
      if (known) return known.id;
      warn(`${field}_not_found`, field, raw);
      return undefined;
    };
    const dam = parent('dam', 'female');
    const sire = parent('sire', 'male');

    const subjects = [{ kind: 'animal', id }];
    const payload: Record<string, unknown> = { ...(species ? { species } : {}), ...(sex ? { sex } : {}), origin: ctx.origin };
    if (birth) payload['birth_date'] = birth;
    if (breed) payload['breed'] = breed;
    if (name) payload['name'] = name.slice(0, 100);
    if (dam) payload['dam_id'] = dam;
    if (sire) payload['sire_id'] = sire;
    const drafts: EventDraft[] = [{ type: 'core.subject_registered', occurred_at: ctx.occurredAt, subjects, payload }];
    if (national) drafts.push({ type: 'core.identification', occurred_at: ctx.occurredAt, subjects, payload: { scheme: 'national_id', value: national, carrier: 'ear_tag', reason: 'initial' } });
    if (eid) drafts.push({ type: 'core.identification', occurred_at: ctx.occurredAt, subjects, payload: { scheme: 'eid', value: eid, reason: 'initial' } });
    return { line, animalId: id, label: name || national || eid || `#${line}`, problems, drafts };
  });

  return { rows: plans.map((p, n) => ({ ...p, group: cell(rows[n] ?? [], 'group') })) };
}

/**
 * The events to record for the rows kept (no errors): registrations and IDs, then new groups
 * and group moves. Links to a dam or sire whose row is skipped are dropped. `rowOf[i]` is the
 * index in `plan.rows` of draft i, or -1 for group drafts.
 */
export function draftsFor(plan: ImportPlan, keep: ReadonlySet<number>, ctx: Pick<ImportContext, 'groups' | 'occurredAt' | 'newId'>): { drafts: EventDraft[]; rowOf: number[] } {
  const kept = new Set(plan.rows.filter((_, n) => keep.has(n)).map((r) => r.animalId));
  const planned = new Set(plan.rows.map((r) => r.animalId));
  const drafts: EventDraft[] = [];
  const rowOf: number[] = [];
  for (const [n, r] of plan.rows.entries()) {
    if (!keep.has(n)) continue;
    for (const d of r.drafts) {
      const payload = { ...d.payload };
      for (const k of ['dam_id', 'sire_id']) if (typeof payload[k] === 'string' && planned.has(payload[k] as string) && !kept.has(payload[k] as string)) delete payload[k];
      drafts.push({ ...d, payload });
      rowOf.push(n);
    }
  }
  // Groups by name: existing ones are reused, new ones created once.
  const byName = new Map(ctx.groups.map((g) => [fold(g.name), g.id]));
  const members = new Map<string, string[]>();
  for (const [n, r] of plan.rows.entries()) {
    if (!keep.has(n) || !r.group) continue;
    let gid = byName.get(fold(r.group));
    if (!gid) {
      gid = ctx.newId();
      byName.set(fold(r.group), gid);
      drafts.push({ type: 'core.subject_registered', occurred_at: ctx.occurredAt, subjects: [{ kind: 'group', id: gid }], payload: { name: r.group.slice(0, 100) } });
      rowOf.push(-1);
    }
    members.set(gid, [...(members.get(gid) ?? []), r.animalId]);
  }
  for (const [gid, ids] of members) {
    drafts.push({ type: 'core.group_assigned', occurred_at: ctx.occurredAt, subjects: [...ids.map((id) => ({ kind: 'animal', id })), { kind: 'group', id: gid }], payload: {} });
    rowOf.push(-1);
  }
  return { drafts, rowOf };
}

export const hasErrors = (r: RowPlan) => r.problems.some((p) => p.severity === 'error');
