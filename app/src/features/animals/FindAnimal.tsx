// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * "Find an animal" on the home page. Works with the tags the farmer already has: type the
 * work number or ear tag, or read the electronic tag with a stick reader paired as a
 * keyboard (it types the number and Enter), or take a photo of the tag. One match opens the
 * animal; otherwise the animal list opens with the search.
 */
import type { AnimalState } from '@farm-register/core';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useFarm } from '@/data/farm-context';
import { uniqueMatch } from './display';
import { ReadTagButton } from './ReadTagButton';

export function FindAnimal() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { projection, registry } = useFarm();
  const [query, setQuery] = useState('');
  const animals = [...(projection?.subjects.values() ?? [])].filter((s): s is AnimalState => s.kind === 'animal' && s.status !== 'stillborn');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    const one = uniqueMatch(animals, query, registry);
    navigate(one ? `/animals/${one.id}` : `/animals?q=${encodeURIComponent(query.trim())}`);
  };


  return (
    <search className="space-y-2">
      <form onSubmit={submit} className="flex gap-2">
        <Input
          type="search"
          inputMode="search"
          enterKeyHint="go"
          autoComplete="off"
          aria-label={t('herd.find')}
          placeholder={t('herd.findPlaceholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="h-12 text-base"
        />
        <Button type="submit" size="lg" variant="outline" className="h-12 shrink-0">
          {t('herd.findButton')}
        </Button>
      </form>
      <ReadTagButton animals={animals} query={query} onRead={setQuery} />
    </search>
  );
}
