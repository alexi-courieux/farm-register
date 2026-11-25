// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { AnimalState, GroupState, PartyState } from '@farm-register/core';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { NativeSelect } from '@/components/form';
import { Input } from '@/components/ui/input';
import { useFarm } from '@/data/farm-context';
import { animalTitle, activeId, isInHerd, matchesSearch } from '@/features/animals/display';
import { useLabels } from '@/lib/labels';

export interface AnimalFilter {
  sex?: AnimalState['sex'];
  species?: string;
  /** Include animals that left the farm (for corrections and lineage). */
  includeExited?: boolean;
}

export function useAnimals(filter: AnimalFilter = {}): AnimalState[] {
  const { projection } = useFarm();
  return useMemo(() => {
    const list = [...(projection?.subjects.values() ?? [])].filter((s): s is AnimalState => s.kind === 'animal');
    return list.filter((a) => (filter.includeExited || isInHerd(a)) && (!filter.sex || a.sex === filter.sex) && (!filter.species || a.species === filter.species));
  }, [projection, filter.includeExited, filter.sex, filter.species]);
}

export function useGroups(): GroupState[] {
  const { projection } = useFarm();
  return useMemo(() => [...(projection?.subjects.values() ?? [])].filter((s): s is GroupState => s.kind === 'group'), [projection]);
}

export function useParties(roles?: readonly string[]): PartyState[] {
  const { projection } = useFarm();
  return useMemo(
    () => [...(projection?.subjects.values() ?? [])].filter((s): s is PartyState => s.kind === 'party' && (!roles?.length || s.roles.some((r) => roles.includes(r)))),
    [projection, roles],
  );
}

function useAnimalOptionLabel() {
  const { registry } = useFarm();
  const labels = useLabels();
  return (a: AnimalState) => {
    const id = activeId(a, 'national_id');
    const title = animalTitle(a, registry);
    return [title, id && id !== title ? id : undefined, labels.species(a.species)].filter(Boolean).join(' · ');
  };
}

export function AnimalSelect({ id, value, onChange, filter, required }: { id?: string; value: string; onChange: (v: string) => void; filter?: AnimalFilter; required?: boolean }) {
  const { t } = useTranslation();
  const animals = useAnimals(filter);
  const label = useAnimalOptionLabel();
  return (
    <NativeSelect id={id} value={value} required={required} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('common.choose')}</option>
      {animals.map((a) => (
        <option key={a.id} value={a.id}>
          {label(a)}
        </option>
      ))}
    </NativeSelect>
  );
}

/** Pick several animals: search by work number, ID or name, or take a whole group. */
/**
 * With `outToggle` (movements), only animals on the farm are listed unless "Show animals
 * that are out" is ticked; it starts ticked when an animal already selected is out.
 */
export function AnimalMultiSelect({ value, onChange, filter, outToggle = false }: { value: string[]; onChange: (v: string[]) => void; filter?: AnimalFilter; outToggle?: boolean }) {
  const { t } = useTranslation();
  const { registry } = useFarm();
  const animals = useAnimals(filter);
  const groups = useGroups();
  const label = useAnimalOptionLabel();
  const [query, setQuery] = useState('');
  const [showOut, setShowOut] = useState(() => animals.some((a) => value.includes(a.id) && a.status !== 'present'));
  const listed = outToggle && !showOut ? animals.filter((a) => a.status === 'present') : animals.filter((a) => a.status !== 'stillborn');
  const shown = animals.filter((a) => value.includes(a.id) || (listed.includes(a) && matchesSearch(a, query, registry)));
  const toggle = (id: string, on: boolean) => onChange(on ? [...value, id] : value.filter((x) => x !== id));

  return (
    <div className="space-y-2 rounded-md border p-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input type="search" inputMode="search" aria-label={t('common.search')} placeholder={t('animals.searchPlaceholder')} value={query} onChange={(e) => setQuery(e.target.value)} className="h-11 text-base" />
        {groups.length ? (
          <NativeSelect
            aria-label={t('record.addGroup')}
            value=""
            onChange={(e) => {
              const g = groups.find((x) => x.id === e.target.value);
              if (g) onChange([...new Set([...value, ...g.member_ids.filter((id) => animals.some((a) => a.id === id))])]);
            }}
            className="sm:w-56"
          >
            <option value="">{t('record.addGroup')}…</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name} ({g.member_ids.length})
              </option>
            ))}
          </NativeSelect>
        ) : null}
      </div>
      {outToggle ? (
        <label className="flex min-h-11 cursor-pointer items-center gap-3">
          <input type="checkbox" className="size-5 accent-primary" checked={showOut} onChange={(e) => setShowOut(e.target.checked)} />
          {t('record.showOut')}
        </label>
      ) : null}
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {t('record.selected', { count: value.length })}
      </p>
      <ul className="max-h-72 space-y-0.5 overflow-y-auto">
        {shown.map((a) => (
          <li key={a.id}>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded px-2 hover:bg-secondary">
              <input type="checkbox" className="size-5 accent-primary" checked={value.includes(a.id)} onChange={(e) => toggle(a.id, e.target.checked)} />
              <span>{label(a)}</span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function GroupSelect({ id, value, onChange, required }: { id?: string; value: string; onChange: (v: string) => void; required?: boolean }) {
  const { t } = useTranslation();
  const groups = useGroups();
  return (
    <NativeSelect id={id} value={value} required={required} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('common.choose')}</option>
      {groups.map((g) => (
        <option key={g.id} value={g.id}>
          {g.name}
        </option>
      ))}
    </NativeSelect>
  );
}

export function PartySelect({ id, value, onChange, roles }: { id?: string; value: string; onChange: (v: string) => void; roles?: readonly string[] }) {
  const { t } = useTranslation();
  const parties = useParties(roles);
  const all = useParties();
  // Show contacts with the expected role first; others stay selectable.
  const others = all.filter((p) => !parties.includes(p));
  return (
    <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('common.choose')}</option>
      {[...parties, ...others].map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
          {p.holding_number ? ` · ${p.holding_number}` : ''}
        </option>
      ))}
    </NativeSelect>
  );
}

export function PrescriptionSelect({ id, value, onChange }: { id?: string; value: string; onChange: (v: string) => void }) {
  const { t } = useTranslation();
  const { events } = useFarm();
  const labels = useLabels();
  const voided = useMemo(() => new Set(events.filter((e) => e.type === 'core.void').map((e) => e.payload['target_event_id'])), [events]);
  const prescriptions = events.filter((e) => e.type === 'core.prescription' && !voided.has(e.id)).toReversed();
  return (
    <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('common.none')}</option>
      {prescriptions.map((p) => (
        <option key={p.id} value={p.id}>
          {labels.date(String(p.payload['issued_on']))} · {String(p.payload['prescriber_name'])}
          {p.payload['prescription_number'] ? ` · ${String(p.payload['prescription_number'])}` : ''}
        </option>
      ))}
    </NativeSelect>
  );
}
