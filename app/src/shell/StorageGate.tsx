// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * One tab at a time on the register (storage-lock.ts). A second tab says so and offers to use
 * the register there; the tab that handed it over says so too, and stops (the app inside it is
 * unmounted, so it no longer syncs or records).
 */
import { useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import type { StorageLock } from '@/data/storage-lock';

export function StorageGate({ lock, children }: { lock: StorageLock; children: ReactNode }) {
  const { t } = useTranslation();
  const state = useSyncExternalStore(lock.subscribe, lock.getState);
  if (state !== 'elsewhere' && state !== 'handed_over') return children;
  const elsewhere = state === 'elsewhere';
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6 text-center">
      <h1 className="text-2xl font-semibold">{elsewhere ? t('tabs.elsewhereTitle') : t('tabs.handedOverTitle')}</h1>
      <p className="text-base text-muted-foreground">{elsewhere ? t('tabs.elsewhereText') : t('tabs.handedOverText')}</p>
      <Button size="lg" className="h-14 text-base" onClick={() => (elsewhere ? lock.takeOver() : lock.takeBack())}>
        {t('tabs.useHere')}
      </Button>
    </main>
  );
}
