// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useEffect, useRef } from 'react';
import { NavLink, Outlet, ScrollRestoration } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { useCan, useFarm, useFarmStore } from '@/data/farm-context';
import { useSyncStatus } from '@/data/sync-context';
import { useRecordableTypes } from '@/features/events/RecordEventPage';
import { useReminderNotifications } from '@/features/reminders/notifications';
import { useLabels } from '@/lib/labels';
import { cn } from '@/lib/utils';

const topLink = ({ isActive }: { isActive: boolean }) =>
  cn('flex min-h-11 shrink-0 items-center rounded-md px-3 text-sm font-medium', isActive ? 'bg-secondary text-secondary-foreground' : 'text-muted-foreground hover:bg-secondary/60');
const bottomLink = ({ isActive }: { isActive: boolean }) =>
  cn('flex min-h-14 flex-1 flex-col items-center justify-center text-sm font-medium', isActive ? 'text-foreground' : 'text-muted-foreground');

/** Secondary pages: in the top bar on wide screens, under "More" on phones. */
export function useSecondaryLinks(): { to: string; label: string }[] {
  const { t } = useTranslation();
  const { modules, registry } = useFarm();
  const labels = useLabels();
  const can = useCan();
  const canExport = (registry?.exports ?? []).some((x) => can(x.scope ?? 'exports.run'));
  return [
    { to: '/groups', label: t('nav.groups') },
    { to: '/contacts', label: t('nav.contacts') },
    { to: '/history', label: t('nav.history') },
    ...(canExport ? [{ to: '/exports', label: t('nav.exports') }] : []),
    ...modules.flatMap((m) => [...(m.contributions?.navTabs ?? []), ...(m.contributions?.codeTabs ?? [])].map((tab) => ({ to: `/m/${m.id}/${tab.id}`, label: labels.module(m.id, tab.title) }))),
    { to: '/settings', label: t('nav.settings') },
  ];
}

/**
 * The farm's sync state in the header, only for a farm on a server: synced, waiting (offline or
 * not sent yet), or entries the server refused that need a look.
 */
function SyncBadge() {
  const { t } = useTranslation();
  const { syncServer, pending, rejected } = useFarm();
  const status = useSyncStatus();
  if (!syncServer) return null;
  // Announced to screen readers only when it needs attention, not at every background sync.
  const [text, tone, to, urgent] = rejected.length
    ? [t('sync.badge.review', { count: rejected.length }), 'text-amber-800 dark:text-amber-200', '/review', true]
    : status.state === 'error' || status.waiting.length
      ? [status.waiting.length ? t('sync.badge.signInNeeded') : t('sync.badge.error'), 'text-destructive', '/settings', true]
      : status.state === 'offline'
        ? [pending ? t('sync.badge.offlinePending', { count: pending }) : t('sync.badge.offline'), 'text-muted-foreground', '/settings', false]
        : status.state === 'syncing'
          ? [t('sync.badge.syncing'), 'text-muted-foreground', '/settings', false]
          : pending
            ? [t('sync.badge.pending', { count: pending }), 'text-muted-foreground', '/settings', false]
            : [t('sync.badge.synced'), 'text-muted-foreground', '/settings', false];
  return (
    <span className="shrink-0" aria-live={urgent ? 'polite' : 'off'}>
      <NavLink to={to} className={cn('flex min-h-11 items-center text-xs font-medium underline-offset-2 hover:underline', tone)}>
        {text}
      </NavLink>
    </span>
  );
}

/**
 * App shell. Phones get a bottom tab bar with "Record" in thumb reach; wider screens a
 * top bar. The header always shows who is recording, so a shared phone never records
 * under the wrong name.
 */
export function AppLayout() {
  const { t } = useTranslation();
  const store = useFarmStore();
  const { farm, currentUser, users } = useFarm();
  const secondary = useSecondaryLinks();
  const canRecord = useRecordableTypes().length > 0;
  const canSwitch = users.filter((u) => !u.disabled_at).length > 1 || currentUser?.hasPin;
  useReminderNotifications();
  // The header's height, for the search bars that stick right under it.
  const header = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = header.current;
    if (!el) return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => root.style.setProperty('--app-header-h', `${el.offsetHeight}px`));
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--app-header-h');
    };
  }, []);

  return (
    <div className="flex min-h-dvh flex-col">
      <header ref={header} className="sticky top-[var(--safe-top)] z-10 border-b bg-background">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2">
          <span className="flex min-w-0 items-baseline gap-2">
            {/* The farm name opens the farm list: a vet switches farms from here. */}
            <NavLink to="/farms" className="flex min-h-11 min-w-0 items-center truncate text-lg font-semibold" aria-label={t('farms.switchFrom', { name: farm?.name ?? '' })}>
              <span className="truncate">{farm?.name ?? t('app.name')}</span>
            </NavLink>
            <SyncBadge />
          </span>
          {currentUser ? (
            canSwitch ? (
              <Button variant="outline" className="h-11 shrink-0" onClick={() => store.signOut()} aria-label={t('users.switchNamed', { name: currentUser.name })}>
                {t('users.current', { name: currentUser.name })}
              </Button>
            ) : (
              <span className="shrink-0 text-sm text-muted-foreground">{t('users.current', { name: currentUser.name })}</span>
            )
          ) : null}
        </div>
        <nav aria-label={t('nav.main')} className="mx-auto hidden max-w-5xl items-center gap-1 overflow-x-auto px-4 pb-2 sm:flex">
          <NavLink to="/" end className={topLink}>
            {t('nav.herd')}
          </NavLink>
          <NavLink to="/animals" className={topLink}>
            {t('nav.animals')}
          </NavLink>
          {secondary.map((l) => (
            <NavLink key={l.to} to={l.to} className={topLink}>
              {l.label}
            </NavLink>
          ))}
          {canRecord ? (
            <Button asChild size="sm" className="ml-auto h-11 shrink-0 px-4 text-sm">
              <NavLink to="/record">{t('nav.record')}</NavLink>
            </Button>
          ) : null}
        </nav>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 pt-6 pb-24 sm:pb-6">
        <Outlet />
      </main>
      {/* A new page opens at the top; Back returns to where the list was. */}
      <ScrollRestoration />

      <nav aria-label={t('nav.main')} className="fixed inset-x-0 bottom-0 z-10 flex items-stretch border-t bg-background pb-[var(--safe-bottom)] sm:hidden">
        <NavLink to="/" end className={bottomLink}>
          {t('nav.herd')}
        </NavLink>
        <NavLink to="/animals" className={bottomLink}>
          {t('nav.animals')}
        </NavLink>
        {canRecord ? (
          <NavLink to="/record" className="flex flex-1 items-center justify-center px-1 py-1.5">
            <span className="flex h-14 w-full items-center justify-center rounded-full bg-primary text-base font-semibold text-primary-foreground">{t('nav.record')}</span>
          </NavLink>
        ) : null}
        <NavLink to="/more" className={bottomLink}>
          {t('nav.more')}
        </NavLink>
      </nav>
    </div>
  );
}

/** "More" on phones: the pages that don't fit in the bottom bar. */
export function MorePage() {
  const { t } = useTranslation();
  const links = useSecondaryLinks();
  return (
    <section>
      <h1 className="mb-4 text-2xl font-semibold">{t('nav.more')}</h1>
      <ul className="divide-y rounded-md border">
        {links.map((l) => (
          <li key={l.to}>
            <NavLink to={l.to} className="flex min-h-14 items-center px-4 text-base font-medium hover:bg-secondary">
              {l.label}
            </NavLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
