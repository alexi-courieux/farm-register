// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Plus, Upload } from 'lucide-react';
import { normalizeIdentifier, type AnimalState } from '@farm-register/core';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { FilterPanel, type FilterChip } from '@/components/FilterPanel';
import { CheckboxRow, Field, NativeSelect, PageHeader } from '@/components/form';
import { StickyToolbar } from '@/components/StickyToolbar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCan, useFarm } from '@/data/farm-context';
import { today } from '@/data/time';
import { useLabels } from '@/lib/labels';
import { useParamState } from '@/lib/use-param-state';
import { useGroups } from '@/shell/forms/pickers';
import { ScanModeToggle, useScanFocus, useScanMode } from './scan-mode';
import { activeId, ageInMonths, animalTitle, registerParamFor, searchAnimals, uniqueMatch, workNumberOf } from './display';
import { filterAnimals, REPRO_FILTERS, STATUS_FILTERS, type AnimalFilters } from './filter';

export function AnimalListPage() {
  const { t } = useTranslation();
  const { projection, registry } = useFarm();
  const labels = useLabels();
  const can = useCan();
  const groups = useGroups();
  const { get, set, params } = useParamState();
  const navigate = useNavigate();
  const [query, setQuery] = useState(get('q'));
  const [scan, toggleScan] = useScanMode();
  const scanProps = useScanFocus(scan);
  const filters: AnimalFilters = useMemo(() => {
    const status = params.get('status');
    const repro = REPRO_FILTERS.find((x) => x === params.get('repro'));
    return {
      species: params.get('species') ?? '',
      group: params.get('group') ?? '',
      sex: params.get('sex') ?? '',
      status: STATUS_FILTERS.find((x) => x === status) ?? 'herd',
      withdrawal: params.get('withdrawal') === '1',
      ...(repro ? { repro } : {}),
    };
  }, [params]);

  const animals = useMemo(() => {
    const all = [...(projection?.subjects.values() ?? [])].filter((s): s is AnimalState => s.kind === 'animal');
    return searchAnimals(filterAnimals(all, filters, today()), query, registry);
  }, [projection, registry, query, filters]);

  // Nothing shown: the same search without filters, so a tag of an animal that left (or one
  // hidden by a filter) points to that animal instead of offering to register it again.
  const hiddenByFilters = useMemo(() => {
    if (animals.length || !query.trim()) return [];
    const all = [...(projection?.subjects.values() ?? [])].filter((s): s is AnimalState => s.kind === 'animal' && s.status !== 'stillborn');
    return searchAnimals(all, query, registry).slice(0, 5);
  }, [animals, projection, registry, query]);

  const chip = (key: string, label: string): FilterChip => ({ key, label, onRemove: () => set({ [key]: undefined }) });
  const chips: FilterChip[] = [
    ...(filters.status !== 'herd' ? [chip('status', t(`filters.status.${filters.status ?? 'herd'}`))] : []),
    ...(filters.species ? [chip('species', labels.species(filters.species))] : []),
    ...(filters.sex ? [chip('sex', labels.enumValue('sex', filters.sex))] : []),
    ...(filters.group ? [chip('group', groups.find((g) => g.id === filters.group)?.name ?? t('groups.unknown'))] : []),
    ...(filters.repro ? [chip('repro', t(`filters.repro.${filters.repro}`))] : []),
    ...(filters.withdrawal ? [chip('withdrawal', t('filters.withdrawal'))] : []),
  ];

  return (
    <section>
      <PageHeader
        title={t('animals.title')}
        actions={
          can('register.write') ? (
            <>
              <Button asChild variant="outline">
                <Link to="/import">
                  <Upload aria-hidden="true" />
                  {t('import.link')}
                </Link>
              </Button>
              <Button asChild>
                <Link to="/animals/new">
                  <Plus aria-hidden="true" />
                  {t('animals.register')}
                </Link>
              </Button>
            </>
          ) : null
        }
      />
      <StickyToolbar>
        <div className="flex gap-2">
        <Input
          type="search"
          {...scanProps}
          inputMode={scan ? 'none' : 'search'}
          aria-label={t('common.search')}
          placeholder={t('animals.searchPlaceholder')}
          enterKeyHint="go"
          autoComplete="off"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            set({ q: e.target.value.trim() });
          }}
          onKeyDown={(e) => {
            // A stick reader in keyboard mode types the number then Enter: open the animal straight away.
            const one = e.key === 'Enter' ? uniqueMatch(animals, query, registry) : undefined;
            if (!one) return;
            // Cleared, so Back is ready for the next read.
            setQuery('');
            set({ q: undefined });
            navigate(`/animals/${one.id}`);
          }}
          onFocus={(e) => e.currentTarget.select()}
        />
        <ScanModeToggle on={scan} onToggle={toggleScan} />
        </div>
        <FilterPanel
          chips={chips}
          onClear={() => set({ species: undefined, group: undefined, sex: undefined, status: undefined, withdrawal: undefined, repro: undefined })}
          summary={t('animals.count', { count: animals.length })}
        >
          <Field label={t('filters.statusLabel')} htmlFor="animals-status">
            <NativeSelect id="animals-status" value={filters.status} onChange={(e) => set({ status: e.target.value === 'herd' ? undefined : e.target.value })}>
              {STATUS_FILTERS.map((x) => (
                <option key={x} value={x}>
                  {t(`filters.status.${x}`)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {(registry?.species.length ?? 0) > 1 ? (
            <Field label={t('fields.species')} htmlFor="animals-species">
              <NativeSelect id="animals-species" value={filters.species} onChange={(e) => set({ species: e.target.value })}>
                <option value="">{t('common.all')}</option>
                {registry?.species.map((sp) => (
                  <option key={sp.id} value={sp.id}>
                    {labels.species(sp.id)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          ) : null}
          <Field label={labels.field('core.subject_registered', 'sex')} htmlFor="animals-sex">
            <NativeSelect id="animals-sex" value={filters.sex} onChange={(e) => set({ sex: e.target.value })}>
              <option value="">{t('common.all')}</option>
              {(['female', 'male', 'unknown'] as const).map((x) => (
                <option key={x} value={x}>
                  {labels.enumValue('sex', x)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {groups.length ? (
            <Field label={t('groups.title')} htmlFor="animals-group">
              <NativeSelect id="animals-group" value={filters.group} onChange={(e) => set({ group: e.target.value })}>
                <option value="">{t('groups.all')}</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          ) : null}
          <Field label={t('filters.reproLabel')} htmlFor="animals-repro">
            <NativeSelect id="animals-repro" value={filters.repro ?? ''} onChange={(e) => set({ repro: e.target.value })}>
              <option value="">{t('common.all')}</option>
              {REPRO_FILTERS.map((x) => (
                <option key={x} value={x}>
                  {t(`filters.repro.${x}`)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <CheckboxRow label={t('filters.withdrawal')} checked={!!filters.withdrawal} onChange={(v) => set({ withdrawal: v ? '1' : undefined })} />
        </FilterPanel>
      </StickyToolbar>

      {animals.length === 0 ? (
        <div className="space-y-3 rounded-xl border border-dashed p-8 text-center text-muted-foreground">
          <p>{t('animals.noMatch')}</p>
          {hiddenByFilters.length ? (
            <ul className="space-y-2 text-foreground">
              {hiddenByFilters.map((a) => (
                <li key={a.id}>
                  <Link to={`/animals/${a.id}`} className="inline-flex min-h-12 items-center rounded-xl border bg-card px-4 text-base font-medium hover:bg-secondary">
                    {a.exit && a.status === 'exited'
                      ? t('animals.leftOn', { name: animalTitle(a, registry), cause: labels.enumValue('cause', a.exit.cause), date: labels.date(a.exit.at) })
                      : t('animals.hiddenByFilters', { name: animalTitle(a, registry) })}
                  </Link>
                </li>
              ))}
            </ul>
          ) : can('register.write') && registerParamFor(query, registry) ? (
            <Button asChild variant="outline">
              <Link to={`/animals/new?${registerParamFor(query, registry) ?? ''}`}>{t('picker.registerNumber', { number: normalizeIdentifier(query) })}</Link>
            </Button>
          ) : null}
          {chips.length ? (
            <Button variant="outline" onClick={() => set({ species: undefined, group: undefined, sex: undefined, status: undefined, withdrawal: undefined, repro: undefined })}>
              {t('filters.clear')}
            </Button>
          ) : null}
        </div>
      ) : null}
      <ul className="divide-y rounded-xl border bg-card">
        {animals.map((a) => {
          const work = workNumberOf(a, registry);
          const age = ageInMonths(a);
          return (
            <li key={a.id}>
              <Link to={`/animals/${a.id}`} className="flex min-h-14 items-center justify-between gap-3 px-4 py-2 hover:bg-secondary">
                <span>
                  <span className="block text-base font-semibold">{animalTitle(a, registry)}</span>
                  <span className="block text-sm text-muted-foreground">
                    {[work && a.name ? t('animals.workNumberValue', { value: work }) : undefined, activeId(a, 'national_id'), labels.species(a.species), labels.enumValue('sex', a.sex), age !== undefined ? t('animals.age', { count: age }) : undefined]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                {a.status !== 'present' ? <Badge variant="secondary">{t(`animals.status.${a.status}`)}</Badge> : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
