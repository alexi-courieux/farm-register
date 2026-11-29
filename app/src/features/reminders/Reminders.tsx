// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * "To do" on the home page: reminders from the core and the modules, for what this person may act
 * on. The same booster (or expected birth) for several animals in the same week is one row, which
 * can be recorded or removed from the list at once. Removing is for the whole farm (ADR 0012), and
 * never stands for the work itself: a booster is recorded as a vaccination.
 */
import { canMarkReminder, evaluateReminders, groupReminders, isReminderDone, reminderDoneScope, type FarmEvent, type Reminder, type ReminderGroup } from '@farm-register/core';
import { ChevronDownIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useConfirm } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { useCan, useFarm, useFarmStore } from '@/data/farm-context';
import { addDays, today } from '@/data/time';
import { animalTitle } from '@/features/animals/display';
import { useRecordableTypes } from '@/features/events/RecordEventPage';
import { moduleNamespace } from '@/i18n/modules';
import { useLabels } from '@/lib/labels';
import { cn } from '@/lib/utils';
import { useGroups } from '@/shell/forms/pickers';

/** Reminders showing today that the current person may see, not removed from the list. */
export function useReminders(): Reminder[] {
  const { projection, events, registry, doneReminders, lastExports } = useFarm();
  const can = useCan();
  const day = today();
  return useMemo(() => {
    if (!projection || !registry) return [];
    // Marks kept on this device before marks were for the whole farm (ADR 0012).
    const legacy = new Set(doneReminders);
    // Exports to print again (a paper copy kept up to date): due `reprintDays` after the last one.
    const reprints: Reminder[] = events.length
      ? registry.exports.flatMap((x) => {
          if (!x.reprintDays) return [];
          const last = lastExports[`${x.moduleId}/${x.id}`];
          const due = last ? addDays(last.slice(0, 10), x.reprintDays) : day;
          if (due > addDays(day, 7)) return [];
          const status = due > day ? 'upcoming' : due === day ? 'due' : 'overdue';
          return [{ key: `${x.moduleId}/export/${x.id}/${due}`, moduleId: 'core', rule: 'reprint', title: 'reminders.core.reprint', params: { what: x.title, module: x.moduleId }, due, status, scope: x.scope ?? 'exports.run', ...(x.source ? { source: x.source } : {}) }];
        })
      : [];
    return [...reprints, ...evaluateReminders(projection, events, registry, day)].filter((r) => can(r.scope) && !legacy.has(r.key) && !isReminderDone(projection.reminders_done, r));
  }, [projection, events, registry, doneReminders, lastExports, can, day]);
}

/** The text of a reminder, or of a group of them ("Booster for 24 animals (enterotoxaemia)"). */
export function useReminderText(): (r: Reminder, count?: number) => string {
  const { t } = useTranslation();
  const { projection, registry } = useFarm();
  const labels = useLabels();
  return (r, count = 1) => {
    // A group has its own title from its rule: one sentence per count, a date only for same-day groups.
    if (count > 1 && r.group) {
      const params = { count, what: r.params?.['what'] ?? '', date: labels.date(r.due) };
      return r.moduleId === 'core' ? t(r.group.title, params) : t(r.group.title, { ...params, ns: moduleNamespace(r.moduleId) });
    }
    const a = r.animal_id ? projection?.subjects.get(r.animal_id) : undefined;
    const what = r.rule === 'reprint' && r.params?.['module'] ? labels.module(r.params['module'], r.params['what'] ?? '') : r.params?.['what'];
    const params = { ...r.params, what, animal: a?.kind === 'animal' ? animalTitle(a, registry) : '', date: labels.date(r.due) };
    return r.moduleId === 'core' ? t(r.title, params) : t(r.title, { ...params, ns: moduleNamespace(r.moduleId), defaultValue: r.title });
  };
}

/**
 * Where to record what a reminder asks for, if its rule says (`group.record`) and this person may:
 * a booster is a vaccination (the earlier vaccine filled in), a weaning a weaning.
 */
function useRecordLink(): (list: readonly Reminder[]) => string | undefined {
  const { projection } = useFarm();
  const recordable = useRecordableTypes();
  return (list) => {
    const first = list[0];
    const type = first?.group?.record;
    if (!first || !type || !recordable.includes(type)) return undefined;
    const ids = list.flatMap((r) => (r.animal_id ? [r.animal_id] : []));
    if (!ids.length) return undefined;
    const params = new URLSearchParams({ type, ...(ids.length === 1 ? { animal: ids[0] as string } : { animals: ids.join(',') }) });
    if (type === 'core.vaccination') {
      const what = first.params?.['what'] ?? '';
      const a = projection?.subjects.get(ids[0] as string);
      const earlier = a?.kind === 'animal' ? a.vaccinations[what] : undefined;
      // Keyed by disease, or by product when no disease was given.
      if (earlier && earlier.product_name !== what) params.set('disease', what);
      if (earlier) params.set('product', earlier.product_name);
    }
    return `/record?${params.toString()}`;
  };
}

const linkClass = 'inline-flex min-h-12 items-center font-medium underline-offset-2 hover:underline';
const statusClass = (status: Reminder['status']) => cn('block text-sm', status === 'overdue' ? 'font-medium text-destructive' : 'text-foreground/75');

/** A reminder's text, linking to what it is about. */
function ReminderLink({ r, label }: { r: Reminder; label: string }) {
  const { modules } = useFarm();
  // A module's own subject (a stock product): its page, if the module says what kind it is.
  const kind = r.subject_id ? modules.find((m) => m.id === r.moduleId)?.subjectKinds?.[0]?.kind : undefined;
  if (kind && r.subject_id)
    return (
      <Link to={`/s/${kind}/${r.subject_id}`} className={linkClass}>
        {label}
      </Link>
    );
  if (r.rule === 'reprint')
    return (
      <Link to="/exports" className={linkClass}>
        {label}
      </Link>
    );
  if (r.animal_id)
    return (
      <Link to={`/animals/${r.animal_id}`} className={linkClass}>
        {label}
      </Link>
    );
  return <span className="block py-3 font-medium">{label}</span>;
}

export function RemindersList() {
  const { t } = useTranslation();
  const [confirm, confirmDialog] = useConfirm();
  const store = useFarmStore();
  const { projection, registry } = useFarm();
  const labels = useLabels();
  const can = useCan();
  const farmGroups = useGroups();
  const reminders = useReminders();
  const text = useReminderText();
  const recordLink = useRecordLink();
  const groups = useMemo(() => groupReminders(reminders), [reminders]);
  /** The last removal, so a mistaken tap can be undone (its entries are struck out). */
  const [justDone, setJustDone] = useState<{ events: FarmEvent[]; text: string }>();
  const [failed, setFailed] = useState(false);
  /** Groups left open, by what they are about: ticking animals one by one keeps the group open. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  if (!groups.length && !justDone) return null;

  const remove = async (list: readonly Reminder[], label: string) => {
    // Several at once hides them for everyone: say so first.
    if (list.length > 1 && !(await confirm({ title: t('reminders.remove'), text: t('reminders.removeAllConfirm', { count: list.length, what: label }), action: t('reminders.remove') }))) return;
    setFailed(false);
    const result = await store.markRemindersDone(list.filter(canMarkReminder));
    if (result.ok) setJustDone({ events: result.events, text: label });
    else setFailed(true);
  };
  const mayRemove = (r: Reminder) => canMarkReminder(r) && can(reminderDoneScope(r.scope));

  /** "Milking" when the animals are exactly a group's members on the farm. */
  const groupName = (g: ReminderGroup) => {
    const ids = new Set(g.reminders.map((r) => r.animal_id));
    const match = farmGroups.find((fg) => {
      const members = fg.member_ids.filter((id) => {
        const s = projection?.subjects.get(id);
        return s?.kind === 'animal' && (s.status === 'present' || s.status === 'away');
      });
      return members.length === ids.size && members.every((id) => ids.has(id));
    });
    return match?.name;
  };

  /** Overdue since the earliest; else the due day, or the days the group spans (a legal deadline: the first one). */
  const statusLine = (g: ReminderGroup) => {
    // A legal deadline is the last valid day: say it passed, not "overdue since" that day.
    if (g.status === 'overdue') return t(g.reminders[0]?.group?.deadline ? 'reminders.deadlinePassed' : 'reminders.status.overdue', { date: labels.date(g.due) });
    if (g.last_due !== g.due) return g.reminders[0]?.group?.deadline ? t('reminders.firstDeadline', { date: labels.date(g.due) }) : t('reminders.between', { from: labels.date(g.due), to: labels.date(g.last_due) });
    return t(`reminders.status.${g.status}`, { date: labels.date(g.due) });
  };

  const actions = (list: readonly Reminder[], label: string) => {
    const record = recordLink(list);
    const first = list[0] as Reminder;
    return (
      <span className="flex max-w-full min-w-0 flex-wrap gap-2">
        {record ? (
          <Button asChild>
            <Link to={record} aria-label={t('reminders.recordNamed', { what: label })}>
              {list.length > 1 ? t('reminders.recordForAll') : t('reminders.record')}
            </Link>
          </Button>
        ) : null}
        {mayRemove(first) ? (
          <Button variant="outline" onClick={() => void remove(list, label)} aria-label={list.length > 1 ? t('reminders.removeAllNamed', { count: list.length, what: label }) : t('reminders.removeNamed', { what: label })}>
            {list.length > 1 ? t('reminders.removeAll', { count: list.length }) : t('reminders.remove')}
          </Button>
        ) : null}
      </span>
    );
  };

  const row = (g: ReminderGroup) => {
    const first = g.reminders[0] as Reminder;
    if (g.reminders.length === 1) {
      const label = text(first);
      return (
        <li key={g.key} className="flex flex-wrap items-center justify-between gap-x-2 px-4 py-1">
          <span className="min-w-0">
            <ReminderLink r={first} label={label} />
            <span className={statusClass(first.status)}>
              {statusLine(g)}
              {first.source ? (
                <>
                  {' · '}
                  <a href={first.source} target="_blank" rel="noreferrer" className="inline-flex min-h-12 items-center underline">
                    {t('reminders.source')}
                  </a>
                </>
              ) : null}
            </span>
          </span>
          {actions([first], label)}
        </li>
      );
    }
    const label = text(first, g.reminders.length);
    const group = groupName(g);
    const kind = g.kind ?? g.key;
    const open = opened.has(kind);
    return (
      <li key={kind} className="space-y-1 px-4 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="min-w-0">
            <span className="block font-medium">
              {label}
              {group ? <span className="font-normal text-foreground/75"> · {group}</span> : null}
            </span>
            <span className={statusClass(g.status)}>{statusLine(g)}</span>
          </span>
          {actions(g.reminders, label)}
        </div>
        <details
          open={open}
          onToggle={(e) => {
            const now = e.currentTarget.open;
            setOpened((prev) => {
              const next = new Set(prev);
              if (now) next.add(kind);
              else next.delete(kind);
              return next;
            });
          }}
        >
          <summary className="inline-flex min-h-12 cursor-pointer list-none items-center gap-1 text-sm font-medium underline underline-offset-2 [&::-webkit-details-marker]:hidden">
            <ChevronDownIcon aria-hidden="true" className={cn('size-5 transition-transform', open && 'rotate-180')} />
            {open ? t('reminders.hideAnimals') : t('reminders.showAnimals', { count: g.reminders.length })}
          </summary>
          <ul className="divide-y border-t">
            {g.reminders.map((r) => {
              const a = r.animal_id ? projection?.subjects.get(r.animal_id) : undefined;
              const name = a?.kind === 'animal' ? animalTitle(a, registry) : '';
              return (
                <li key={r.key} className="flex flex-wrap items-center justify-between gap-x-2 py-1">
                  <span className="min-w-0">
                    <ReminderLink r={r} label={name} />
                    <span className={statusClass(r.status)}>{t(r.status === 'overdue' && r.group?.deadline ? 'reminders.deadlinePassed' : `reminders.status.${r.status}`, { date: labels.date(r.due) })}</span>
                  </span>
                  {actions([r], text(r))}
                </li>
              );
            })}
          </ul>
        </details>
      </li>
    );
  };

  // Overdue by more than two weeks: folded at the bottom, so the list stays about this week.
  const olderThan = addDays(today(), -14);
  const recent = groups.filter((g) => !(g.status === 'overdue' && g.due < olderThan));
  const older = groups.filter((g) => g.status === 'overdue' && g.due < olderThan);

  return (
    <div className="space-y-2">
      {confirmDialog}
      <h2 className="text-lg font-semibold">{t('reminders.title')}</h2>
      {failed ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {t('reminders.failed')}
        </p>
      ) : null}
      <ul className="divide-y rounded-xl border bg-card">
        {recent.map(row)}
      </ul>
      {older.length ? (
        <details className="rounded-xl border bg-card">
          <summary className="flex min-h-12 cursor-pointer items-center px-4 font-medium">{t('reminders.older', { count: older.reduce((n, g) => n + g.reminders.length, 0) })}</summary>
          <p className="px-4 pb-2 text-sm text-foreground/75">{t('reminders.olderHelp')}</p>
          <ul className="divide-y border-t">{older.map(row)}</ul>
        </details>
      ) : null}
      {justDone ? (
        // Within thumb reach, above the bottom bar on phones, until undone or replaced.
        <output className="sticky bottom-[calc(var(--safe-bottom)+5rem)] z-10 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-secondary px-4 py-2 text-sm shadow-md sm:bottom-4">
          <span>{t('reminders.markedDone', { what: justDone.text })}</span>
          <Button
            variant="outline"
            onClick={() => {
              const events = justDone.events;
              setJustDone(undefined);
              void (async () => {
                for (const e of events) await store.voidEvent(e, t('reminders.undoReason'));
              })();
            }}
          >
            {t('reminders.undo')}
          </Button>
        </output>
      ) : null}
    </div>
  );
}
