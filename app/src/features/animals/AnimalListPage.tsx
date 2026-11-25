// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { normalizeIdentifier, type AnimalState } from '@farm-register/core';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { CheckboxRow, NativeSelect, PageHeader } from '@/components/form';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCan, useFarm } from '@/data/farm-context';
import { useLabels } from '@/lib/labels';
import { useGroups } from '@/shell/forms/pickers';
import { activeId, ageInMonths, animalTitle, isInHerd, registerParamFor, searchAnimals, uniqueMatch, workNumberOf } from './display';

export function AnimalListPage() {
  const { t } = useTranslation();
  const { projection, registry } = useFarm();
  const labels = useLabels();
  const can = useCan();
  const groups = useGroups();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [query, setQuery] = useState(params.get('q') ?? '');
  const [showExited, setShowExited] = useState(false);
  const species = params.get('species') ?? '';
  const group = params.get('group') ?? '';

  const animals = useMemo(() => {
    const all = [...(projection?.subjects.values() ?? [])].filter((s): s is AnimalState => s.kind === 'animal');
    const filtered = all
      .filter((a) => (showExited ? a.status !== 'stillborn' : isInHerd(a)))
      .filter((a) => !species || a.species === species)
      .filter((a) => !group || a.group_ids.includes(group));
    return searchAnimals(filtered, query, registry);
  }, [projection, registry, query, showExited, species, group]);

  const setParam = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };

  return (
    <section>
      <PageHeader
        title={t('animals.title')}
        actions={
          can('register.write') ? (
            <>
              <Button asChild variant="outline" size="lg" className="h-11">
                <Link to="/import">{t('import.link')}</Link>
              </Button>
              <Button asChild size="lg" className="h-11">
                <Link to="/animals/new">{t('animals.register')}</Link>
              </Button>
            </>
          ) : null
        }
      />
      <div className="mb-4 grid gap-2 sm:grid-cols-3">
        <Input
          type="search"
          inputMode="search"
          aria-label={t('common.search')}
          placeholder={t('animals.searchPlaceholder')}
          enterKeyHint="go"
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // A stick reader in keyboard mode types the number then Enter: open the animal straight away.
            const one = e.key === 'Enter' ? uniqueMatch(animals, query, registry) : undefined;
            if (one) navigate(`/animals/${one.id}`);
          }}
          className="h-12 text-base sm:col-span-3"
        />
        {(registry?.species.length ?? 0) > 1 ? (
          <NativeSelect aria-label={t('fields.species')} value={species} onChange={(e) => setParam('species', e.target.value)}>
            <option value="">{t('common.all')}</option>
            {registry?.species.map((s) => (
              <option key={s.id} value={s.id}>
                {labels.species(s.id)}
              </option>
            ))}
          </NativeSelect>
        ) : null}
        {groups.length ? (
          <NativeSelect aria-label={t('groups.title')} value={group} onChange={(e) => setParam('group', e.target.value)}>
            <option value="">{t('groups.all')}</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </NativeSelect>
        ) : null}
        <CheckboxRow label={t('animals.showExited')} checked={showExited} onChange={setShowExited} />
      </div>

      {animals.length === 0 ? (
        <div className="space-y-3 rounded-lg border border-dashed p-8 text-center text-muted-foreground">
          <p>{t('animals.noMatch')}</p>
          {can('register.write') && registerParamFor(query, registry) && !showExited ? (
            <Button asChild variant="outline" className="h-11">
              <Link to={`/animals/new?${registerParamFor(query, registry) ?? ''}`}>{t('picker.registerNumber', { number: normalizeIdentifier(query) })}</Link>
            </Button>
          ) : null}
        </div>
      ) : null}
      <ul className="divide-y rounded-md border">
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
