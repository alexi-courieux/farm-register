// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useId, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useUnstick } from '@/components/StickyToolbar';
import { Button } from '@/components/ui/button';

export interface FilterChip {
  key: string;
  label: string;
  onRemove: () => void;
}

/** The "Filters" button that opens the filter controls in place, and the active filters as chips to remove one tap at a time. */
export function FilterPanel({ chips, onClear, children, summary }: { chips: readonly FilterChip[]; onClear: () => void; children: ReactNode; summary?: ReactNode }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  // An open panel scrolls with the page instead of covering the list.
  const unstick = useUnstick();
  useEffect(() => {
    unstick(open);
    return () => unstick(false);
  }, [open, unstick]);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant={open ? 'secondary' : 'outline'} className="h-12" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
          {chips.length ? t('filters.buttonCount', { count: chips.length }) : t('filters.button')}
        </Button>
        {chips.map((c) => (
          <Button key={c.key} variant="secondary" className="h-12 max-w-full" onClick={c.onRemove} aria-label={t('filters.remove', { label: c.label })}>
            <span className="truncate">{c.label}</span>
            <span aria-hidden="true">✕</span>
          </Button>
        ))}
        {summary ? <span className="ml-auto text-base font-medium">{summary}</span> : null}
      </div>
      {open ? (
        <div id={panelId} className="grid gap-3 pb-1 sm:grid-cols-3">
          {children}
          <div className="flex flex-wrap gap-2 sm:col-span-3">
            {chips.length ? (
              <Button variant="outline" className="h-12" onClick={onClear}>
                {t('filters.clear')}
              </Button>
            ) : null}
            <Button className="h-12" onClick={() => setOpen(false)}>
              {t('filters.done')}
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );
}
