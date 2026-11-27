// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Every entry of the farm, newest first, with a search and filters that stay at hand while scrolling. */
import { effectiveEvents, type AnimalState } from '@farm-register/core';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Field, NativeSelect, PageHeader } from '@/components/form';
import { FilterPanel, type FilterChip } from '@/components/FilterPanel';
import { StickyToolbar } from '@/components/StickyToolbar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useFarm } from '@/data/farm-context';
import { animalTitle, uniqueMatch } from '@/features/animals/display';
import { useLabels } from '@/lib/labels';
import { useParamState } from '@/lib/use-param-state';
import { useGroups } from '@/shell/forms/pickers';
import { filterHistory, type HistoryFilters } from './history-filter';
import { EventList } from './Timeline';

const PAGE = 50;

export function HistoryPage() {
  const { t } = useTranslation();
  const { events, projection, registry } = useFarm();
  const labels = useLabels();
  const groups = useGroups();
  const { get, set, params } = useParamState();
  const [query, setQuery] = useState(get('q'));

  const filters: HistoryFilters = useMemo(
    () => ({ query, subject: params.get('animal') ?? '', group: params.get('group') ?? '', type: params.get('type') ?? '', author: params.get('author') ?? '', from: params.get('from') ?? '', to: params.get('to') ?? '' }),
    [query, params],
  );
  // How many entries are shown; back to one page when the filters change.
  const [page, setPage] = useState({ filters, count: PAGE });
  const shown = page.filters === filters ? page.count : PAGE;

  const effective = useMemo(() => effectiveEvents(events).events, [events]);
  const list = useMemo(() => filterHistory(effective, filters, { subjects: projection?.subjects ?? new Map(), registry, typeLabel: labels.eventType }), [effective, filters, projection, registry, labels]);
  const types = useMemo(() => [...new Set(effective.map((e) => e.type))].toSorted((a, b) => labels.eventType(a).localeCompare(labels.eventType(b))), [effective, labels]);
  const authors = useMemo(() => [...new Set(effective.map((e) => e.author))].toSorted((a, b) => labels.user(a).localeCompare(labels.user(b))), [effective, labels]);

  const subject = filters.subject ? projection?.subjects.get(filters.subject) : undefined;
  const subjectName = subject?.kind === 'animal' ? animalTitle(subject, registry) : subject ? subject.name : t('history.unknownSubject');
  const chip = (key: string, label: string): FilterChip => ({ key, label, onRemove: () => set({ [key]: undefined }) });
  const chips: FilterChip[] = [
    ...(filters.subject ? [chip('animal', subjectName)] : []),
    ...(filters.group ? [chip('group', groups.find((g) => g.id === filters.group)?.name ?? t('groups.unknown'))] : []),
    ...(filters.type ? [chip('type', labels.eventType(filters.type))] : []),
    ...(filters.author ? [chip('author', t('common.by', { name: labels.user(filters.author) }))] : []),
    ...(filters.from ? [chip('from', t('filters.fromDate', { date: labels.date(filters.from) }))] : []),
    ...(filters.to ? [chip('to', t('filters.toDate', { date: labels.date(filters.to) }))] : []),
  ];

  return (
    <section>
      <PageHeader title={subject ? t('history.titleFor', { name: subjectName }) : t('history.title')} />
      <StickyToolbar>
        <Input
          type="search"
          inputMode="search"
          aria-label={t('common.search')}
          placeholder={t('history.searchPlaceholder')}
          enterKeyHint="search"
          autoComplete="off"
          value={query}
          onChange={(e) => {
            // Typed fast (or by a stick reader): kept here, and copied to the address for Back.
            setQuery(e.target.value);
            set({ q: e.target.value.trim() });
          }}
          onFocus={(e) => e.currentTarget.select()}
          onKeyDown={(e) => {
            // A tag read (or a full number typed) then Enter: that animal's history.
            const all = [...(projection?.subjects.values() ?? [])].filter((s): s is AnimalState => s.kind === 'animal');
            const one = e.key === 'Enter' ? uniqueMatch(all, query, registry) : undefined;
            if (!one) return;
            setQuery('');
            set({ q: undefined, animal: one.id });
          }}
          className="h-12 text-base"
        />
        <FilterPanel
          chips={chips}
          onClear={() => set({ animal: undefined, group: undefined, type: undefined, author: undefined, from: undefined, to: undefined })}
          summary={t('history.count', { count: list.length })}
        >
          <Field label={t('filters.type')} htmlFor="history-type">
            <NativeSelect id="history-type" value={filters.type} onChange={(e) => set({ type: e.target.value })}>
              <option value="">{t('common.all')}</option>
              {types.map((type) => (
                <option key={type} value={type}>
                  {labels.eventType(type)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {groups.length ? (
            <Field label={t('groups.title')} htmlFor="history-group">
              <NativeSelect id="history-group" value={filters.group} onChange={(e) => set({ group: e.target.value })}>
                <option value="">{t('groups.all')}</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          ) : null}
          {authors.length > 1 ? (
            <Field label={t('filters.author')} htmlFor="history-author">
              <NativeSelect id="history-author" value={filters.author} onChange={(e) => set({ author: e.target.value })}>
                <option value="">{t('common.all')}</option>
                {authors.map((a) => (
                  <option key={a} value={a}>
                    {labels.user(a)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          ) : null}
          <Field label={t('filters.from')} htmlFor="history-from">
            <Input id="history-from" type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => set({ from: e.target.value })} className="h-12 text-base" />
          </Field>
          <Field label={t('filters.to')} htmlFor="history-to">
            <Input id="history-to" type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => set({ to: e.target.value })} className="h-12 text-base" />
          </Field>
        </FilterPanel>
      </StickyToolbar>

      {list.length === 0 ? <p className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">{t('history.empty')}</p> : <EventList events={list.slice(0, shown)} showSubjects={!filters.subject} />}
      {list.length > shown ? (
        <Button variant="outline" className="mt-3 h-12 w-full" onClick={() => setPage({ filters, count: shown + PAGE })}>
          {t('history.showMore', { count: Math.min(PAGE, list.length - shown) })}
        </Button>
      ) : null}
    </section>
  );
}
