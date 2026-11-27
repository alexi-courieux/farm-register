// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import type { AnimalState, GroupState, PartyState } from '@farm-register/core';
import { normalizeIdentifier } from '@farm-register/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { NativeSelect } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCan, useEffectiveEvents, useFarm } from '@/data/farm-context';
import { animalTitle, activeId, isInHerd, registerParamFor, searchAnimals, uniqueMatch } from '@/features/animals/display';
import { useLabels } from '@/lib/labels';
import { NewAnimalDialog } from './CreateNew';
import { applicablePrescriptions, prescriptionMedicines } from './past-entries';

const MAX_SHOWN = 8;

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

/** What to fill in when registering an animal a search didn't find: its number, and the sex and species the picker wants. */
function registerInitial(param: string, filter: AnimalFilter = {}) {
  const p = new URLSearchParams(param);
  return { national: p.get('national') ?? undefined, eid: p.get('eid') ?? undefined, sex: filter.sex, species: filter.species };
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

/**
 * Search-first animal picker: type a work number, an ear tag or a name, or let a stick
 * reader in keyboard mode type the electronic ID. Enter picks the only match. When
 * nothing matches a number, offers to register the animal with that number, over the
 * form being filled in, and picks it (`noCreate`: not in a form that is itself in a dialog).
 */
export function AnimalSelect({ id, value, onChange, filter, required, focusOnMount, noCreate = false }: { id?: string; value: string; onChange: (v: string) => void; filter?: AnimalFilter; required?: boolean; focusOnMount?: boolean; noCreate?: boolean }) {
  const { t } = useTranslation();
  const { registry } = useFarm();
  const can = useCan();
  const animals = useAnimals(filter);
  const label = useAnimalOptionLabel();
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  // After "Save and next", the search is ready for the next animal (typed or read by a stick reader).
  useEffect(() => {
    if (focusOnMount) inputRef.current?.focus();
  }, [focusOnMount]);
  const selected = animals.find((a) => a.id === value);
  const matches = useMemo(() => searchAnimals(animals.filter((a) => a.status !== 'stillborn'), query, registry), [animals, query, registry]);
  const shown = matches.slice(0, MAX_SHOWN);
  const everyone = useAnimals({ ...filter, includeExited: true });
  // Nothing in the list, but the number belongs to an animal that left: say so, don't offer a duplicate.
  const outside = !matches.length && query.trim() ? uniqueMatch(everyone, query, registry) : undefined;
  const registerParam = registerParamFor(query, registry);
  const [registering, setRegistering] = useState<string>();

  const pick = (a: AnimalState) => {
    onChange(a.id);
    setQuery('');
  };

  if (value && selected) {
    return (
      <div className="flex min-h-11 items-center justify-between gap-3 rounded-xl border bg-secondary/50 px-3 py-1.5">
        <span className="font-medium" data-testid="picked-animal">
          {label(selected)}
        </span>
        <Button
          type="button"
          variant="outline"
          aria-label={t('picker.changeNamed', { name: animalTitle(selected, registry) })}
          onClick={() => {
            onChange('');
            requestAnimationFrame(() => inputRef.current?.focus());
          }}
        >
          {t('picker.change')}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <Input
        ref={inputRef}
        id={id}
        type="search"
        inputMode="search"
        enterKeyHint="search"
        autoComplete="off"
        required={required}
        placeholder={t('animals.searchPlaceholder')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== 'Enter') return;
          e.preventDefault();
          const one = uniqueMatch(matches, query, registry);
          if (one) pick(one);
        }}
      />
      {shown.length ? (
        <ul className="max-h-64 space-y-0.5 overflow-y-auto rounded-xl border bg-card p-1" aria-label={t('picker.matches')}>
          {shown.map((a) => (
            <li key={a.id}>
              <button type="button" className="flex min-h-11 w-full items-center rounded px-2 text-left hover:bg-secondary" onClick={() => pick(a)}>
                {label(a)}
              </button>
            </li>
          ))}
          {matches.length > shown.length ? <li className="px-2 py-1 text-sm text-muted-foreground">{t('picker.more', { count: matches.length - shown.length })}</li> : null}
        </ul>
      ) : query.trim() ? (
        <div className="space-y-2 rounded-xl border border-dashed p-3 text-sm">
          <p>{t('animals.noMatch')}</p>
          {outside ? (
            <p>
              {t('picker.leftFarm', { name: animalTitle(outside, registry) })}{' '}
              <Link to={`/animals/${outside.id}`} className="underline">
                {t('animals.openNamed', { name: animalTitle(outside, registry) })}
              </Link>
            </p>
          ) : can('register.write') && registerParam && !noCreate ? (
            <Button type="button" variant="outline" onClick={() => setRegistering(registerParam)}>
              {t('picker.registerNumber', { number: normalizeIdentifier(query) })}
            </Button>
          ) : null}
        </div>
      ) : null}
      <NewAnimalDialog
        open={!!registering}
        onClose={() => setRegistering(undefined)}
        initial={registerInitial(registering ?? '', filter)}
        onSaved={(newId) => {
          onChange(newId);
          setQuery('');
        }}
      />
    </div>
  );
}

/** Pick several animals: search by work number, ID or name, or take a whole group. */
/**
 * With `outToggle` (movements), only animals on the farm are listed unless "Show animals
 * that are out" is ticked; it starts ticked when an animal already selected is out.
 */
export function AnimalMultiSelect({ value, onChange, filter, outToggle = false, noCreate = false }: { value: string[]; onChange: (v: string[]) => void; filter?: AnimalFilter; outToggle?: boolean; noCreate?: boolean }) {
  const { t } = useTranslation();
  const { registry } = useFarm();
  const can = useCan();
  /** A number read or typed that no animal has: offered for registering, then added. */
  const [unknown, setUnknown] = useState<{ number: string; param: string }>();
  const [registering, setRegistering] = useState(false);
  const animals = useAnimals(filter);
  const groups = useGroups();
  const label = useAnimalOptionLabel();
  const [query, setQuery] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'info' | 'error'; text: string }>();
  const [showOut, setShowOut] = useState(() => animals.some((a) => value.includes(a.id) && a.status !== 'present'));
  const listed = outToggle && !showOut ? animals.filter((a) => a.status === 'present') : animals.filter((a) => a.status !== 'stillborn');
  const matches = searchAnimals(listed, query, registry);
  // Selected animals stay in view (first), then the matches, best first.
  const shown = [...animals.filter((a) => value.includes(a.id)), ...matches.filter((a) => !value.includes(a.id))];
  const toggle = (id: string, on: boolean) => onChange(on ? [...value, id] : value.filter((x) => x !== id));
  /** Enter adds the only match and clears the search, so a run of animals can be read one after another. */
  const onEnter = () => {
    if (!query.trim()) return;
    const one = uniqueMatch(matches, query, registry);
    if (!one) {
      setFeedback({ tone: 'error', text: t(matches.length ? 'picker.tapOne' : 'picker.notFound', { query: query.trim() }) });
      const param = matches.length ? undefined : registerParamFor(query, registry);
      setUnknown(param && can('register.write') && !noCreate ? { number: normalizeIdentifier(query), param } : undefined);
      return;
    }
    setUnknown(undefined);
    const name = animalTitle(one, registry);
    if (value.includes(one.id)) setFeedback({ tone: 'info', text: t('picker.already', { name }) });
    else {
      onChange([...value, one.id]);
      setFeedback({ tone: 'success', text: t('picker.added', { name, count: value.length + 1 }) });
    }
    setQuery('');
  };

  return (
    <div className="space-y-2 rounded-xl border bg-card p-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoComplete="off"
          aria-label={t('common.search')}
          placeholder={t('animals.searchPlaceholder')}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setUnknown(undefined);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              onEnter();
            }
          }}
        />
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
      {feedback ? (
        <p className={feedback.tone === 'error' ? 'text-base font-semibold text-destructive' : feedback.tone === 'success' ? 'text-base font-semibold text-success' : 'text-base font-semibold'} aria-live="assertive">
          {feedback.text}
        </p>
      ) : null}
      {unknown ? (
        <Button type="button" variant="outline" onClick={() => setRegistering(true)}>
          {t('picker.registerNumber', { number: unknown.number })}
        </Button>
      ) : null}
      <NewAnimalDialog
        open={registering}
        onClose={() => setRegistering(false)}
        initial={registerInitial(unknown?.param ?? '', filter)}
        onSaved={(newId, name) => {
          onChange([...value, newId]);
          setFeedback({ tone: 'success', text: t('picker.added', { name, count: value.length + 1 }) });
          setUnknown(undefined);
          setQuery('');
        }}
      />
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
  // Only contacts with a role that fits (vets for a prescription); one picked before keeps showing (a correction).
  const kept = value && !parties.some((p) => p.id === value) ? all.filter((p) => p.id === value) : [];
  return (
    <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('common.choose')}</option>
      {[...parties, ...kept].map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
          {p.holding_number ? ` · ${p.holding_number}` : ''}
        </option>
      ))}
    </NativeSelect>
  );
}

/** The prescriptions that fit the entry (its animals, its date), labelled with the vet and the medicines. */
export function PrescriptionSelect({ id, value, onChange, animalIds = [], date }: { id?: string; value: string; onChange: (v: string) => void; animalIds?: readonly string[]; date?: string }) {
  const { t } = useTranslation();
  const effective = useEffectiveEvents();
  const labels = useLabels();
  const prescriptions = applicablePrescriptions(effective, animalIds, date, value || undefined);
  return (
    <NativeSelect id={id} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{t('common.none')}</option>
      {prescriptions.map((p) => (
        <option key={p.id} value={p.id}>
          {[labels.date(String(p.payload['issued_on'])), String(p.payload['prescriber_name']), prescriptionMedicines(p).join(', '), p.payload['prescription_number'] ? `n° ${String(p.payload['prescription_number'])}` : '']
            .filter(Boolean)
            .join(' · ')}
        </option>
      ))}
    </NativeSelect>
  );
}
