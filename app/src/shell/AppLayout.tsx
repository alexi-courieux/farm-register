// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { ChevronRight, CircleEllipsis, Download, FolderOpen, History, House, PenLine, Puzzle, Settings, Tag, Users, type LucideIcon } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { NavLink, Outlet, ScrollRestoration } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { useCan, useFarm, useFarmStore } from '@/data/farm-context';
import { useSyncStatus } from '@/data/sync-context';
import { useRecordableTypes } from '@/features/events/RecordEventPage';
import { useReminderNotifications } from '@/features/reminders/notifications';
import { moduleIcon } from '@/lib/icons';
import { useLabels } from '@/lib/labels';
import { cn } from '@/lib/utils';

// The current page shows by more than colour: a bar under (top) or over (bottom) the tab, and bolder text.
const topLink = ({ isActive }: { isActive: boolean }) =>
  cn(
    'relative flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-3 text-base font-medium [&_svg]:size-5',
    isActive ? 'font-semibold text-primary after:absolute after:inset-x-2 after:-bottom-2 after:h-[3px] after:rounded-full after:bg-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
  );
const bottomLink = ({ isActive }: { isActive: boolean }) =>
  cn(
    'relative flex flex-1 flex-col items-center justify-center gap-0.5 text-sm font-medium [&_svg]:size-6',
    isActive ? 'font-semibold text-primary before:absolute before:inset-x-4 before:top-0 before:h-[3px] before:rounded-b-full before:bg-primary' : 'text-muted-foreground',
  );

/** Secondary pages: in the top bar on wide screens, under "More" on phones. */
export function useSecondaryLinks(): { to: string; label: string; icon: LucideIcon }[] {
  const { t } = useTranslation();
  const { modules, registry } = useFarm();
  const labels = useLabels();
  const can = useCan();
  const canExport = (registry?.exports ?? []).some((x) => can(x.scope ?? 'exports.run'));
  return [
    { to: '/groups', label: t('nav.groups'), icon: FolderOpen },
    { to: '/contacts', label: t('nav.contacts'), icon: Users },
    { to: '/history', label: t('nav.history'), icon: History },
    ...(canExport ? [{ to: '/exports', label: t('nav.exports'), icon: Download }] : []),
    ...modules.flatMap((m) => [...(m.contributions?.navTabs ?? []), ...(m.contributions?.codeTabs ?? [])].map((tab) => ({ to: `/m/${m.id}/${tab.id}`, label: labels.module(m.id, tab.title), icon: moduleIcon(tab.icon) ?? Puzzle }))),
    { to: '/settings', label: t('nav.settings'), icon: Settings },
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
    ? [t('sync.badge.review', { count: rejected.length }), 'text-warning', '/review', true]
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
    <span className="min-w-0" aria-live={urgent ? 'polite' : 'off'}>
      <NavLink to={to} className={cn('flex min-h-11 items-center text-sm leading-tight font-medium underline-offset-2 hover:underline', tone)}>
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
    // overflow-x-clip: something too wide must never widen the page. On Android the page then
    // zooms out a little, its viewport grows taller than the screen, and the tab bar (fixed to
    // that viewport) sinks under the phone's buttons. `clip`, not `hidden`: sticky bars still work.
    <div className="flex min-h-dvh flex-col overflow-x-clip">
      <header ref={header} className="sticky top-[var(--safe-top)] z-10 border-b bg-card shadow-sm">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2">
          <span className="flex min-w-0 flex-wrap items-center gap-x-3">
            {/* The farm name opens the farm list: a vet switches farms from here. */}
            <NavLink to="/farms" className="flex min-h-11 min-w-0 items-center truncate text-lg font-bold text-primary" aria-label={t('farms.switchFrom', { name: farm?.name ?? '' })}>
              <span className="truncate">{farm?.name ?? t('app.name')}</span>
            </NavLink>
            <SyncBadge />
          </span>
          {currentUser ? (
            canSwitch ? (
              <Button variant="outline" size="sm" className="max-w-[45%] min-w-0" onClick={() => store.signOut()} aria-label={t('users.switchNamed', { name: currentUser.name })}>
                {t('users.current', { name: currentUser.name })}
              </Button>
            ) : (
              <span className="max-w-[45%] min-w-0 truncate text-sm text-muted-foreground">{t('users.current', { name: currentUser.name })}</span>
            )
          ) : null}
        </div>
        <nav aria-label={t('nav.main')} className="mx-auto hidden max-w-5xl items-center gap-1 overflow-x-auto px-4 pt-1 pb-2 sm:flex">
          <NavLink to="/" end className={topLink}>
            <House aria-hidden="true" />
            {t('nav.herd')}
          </NavLink>
          <NavLink to="/animals" className={topLink}>
            <Tag aria-hidden="true" />
            {t('nav.animals')}
          </NavLink>
          {secondary.map((l) => (
            <NavLink key={l.to} to={l.to} className={topLink}>
              <l.icon aria-hidden="true" />
              {l.label}
            </NavLink>
          ))}
          {canRecord ? (
            <Button asChild className="ml-auto shrink-0">
              <NavLink to="/record">
                <PenLine aria-hidden="true" />
                {t('nav.record')}
              </NavLink>
            </Button>
          ) : null}
        </nav>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 pt-6 pb-28 sm:pb-10">
        <Outlet />
      </main>
      {/* A new page opens at the top; Back returns to where the list was. */}
      <ScrollRestoration />

      {/* 4.5rem tall: FormActions (components/form.tsx) sticks right above it. */}
      <nav aria-label={t('nav.main')} className="fixed inset-x-0 bottom-0 z-10 border-t bg-card pb-[var(--safe-bottom)] shadow-[0_-2px_8px_rgb(0_0_0/0.06)] sm:hidden">
        <div className="flex h-[4.5rem] items-stretch">
          <NavLink to="/" end className={bottomLink}>
            <House aria-hidden="true" />
            {t('nav.herd')}
          </NavLink>
          <NavLink to="/animals" className={bottomLink}>
            <Tag aria-hidden="true" />
            {t('nav.animals')}
          </NavLink>
          {canRecord ? (
            <NavLink to="/record" className="group flex flex-[1.3] items-center justify-center px-1 py-2 focus-visible:outline-none">
              <span className="flex h-full w-full items-center justify-center gap-2 rounded-2xl bg-primary text-base font-semibold text-primary-foreground shadow-md group-focus-visible:ring-[3px] group-focus-visible:ring-ring group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-card group-active:translate-y-px">
                <PenLine aria-hidden="true" className="size-5" />
                {t('nav.record')}
              </span>
            </NavLink>
          ) : null}
          <NavLink to="/more" className={bottomLink}>
            <CircleEllipsis aria-hidden="true" />
            {t('nav.more')}
          </NavLink>
        </div>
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
      <h1 className="mb-5 text-2xl font-bold tracking-tight">{t('nav.more')}</h1>
      <ul className="divide-y overflow-hidden rounded-xl border bg-card">
        {links.map((l) => (
          <li key={l.to}>
            <NavLink to={l.to} className="flex min-h-14 items-center gap-3 px-4 text-base font-medium hover:bg-accent">
              <l.icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
              <span className="flex-1">{l.label}</span>
              <ChevronRight aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
            </NavLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
