// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * "Find an animal" on the home page. Works with the tags the farmer already has: type the
 * work number or ear tag, or read the electronic tag with a stick reader paired as a
 * keyboard (it types the number and Enter). One match opens the animal; otherwise the
 * animal list opens with the search.
 */
import type { AnimalState } from '@farm-register/core';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useFarm } from '@/data/farm-context';
import { uniqueMatch } from './display';
import { ScanModeToggle, useScanFocus, useScanMode } from './scan-mode';

export function FindAnimal() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { projection, registry } = useFarm();
  const [query, setQuery] = useState('');
  const [scan, toggleScan] = useScanMode();
  const scanProps = useScanFocus(scan);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    const animals = [...(projection?.subjects.values() ?? [])].filter((s): s is AnimalState => s.kind === 'animal' && s.status !== 'stillborn');
    const one = uniqueMatch(animals, query, registry);
    navigate(one ? `/animals/${one.id}` : `/animals?q=${encodeURIComponent(query.trim())}`);
  };

  return (
    <search>
      <form onSubmit={submit} className="flex gap-2">
        <Input
          type="search"
          // Scan mode: ready for the reader as soon as the page opens, and no on-screen keyboard over it.
          {...scanProps}
          inputMode={scan ? 'none' : 'search'}
          enterKeyHint="go"
          autoComplete="off"
          aria-label={t('herd.find')}
          placeholder={t('herd.findPlaceholder')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <Button type="submit" variant="outline" className="shrink-0">
          {t('herd.findButton')}
        </Button>
        <ScanModeToggle on={scan} onToggle={toggleScan} />
      </form>
    </search>
  );
}
