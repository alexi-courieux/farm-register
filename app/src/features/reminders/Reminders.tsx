// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** "To do" on the home page: reminders from the core and the modules, for what this person may act on. */
import { evaluateReminders, type Reminder } from '@farm-register/core';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { useCan, useFarm, useFarmStore } from '@/data/farm-context';
import { addDays, today } from '@/data/time';
import { animalTitle } from '@/features/animals/display';
import { moduleNamespace } from '@/i18n/modules';
import { useLabels } from '@/lib/labels';
import { cn } from '@/lib/utils';

/** Reminders showing today that the current person may see, not marked done. */
export function useReminders(): Reminder[] {
  const { projection, events, registry, doneReminders, lastExports } = useFarm();
  const can = useCan();
  const day = today();
  return useMemo(() => {
    if (!projection || !registry) return [];
    const done = new Set(doneReminders);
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
    return [...reprints, ...evaluateReminders(projection, events, registry, day)].filter((r) => can(r.scope) && !done.has(r.key));
  }, [projection, events, registry, doneReminders, lastExports, can, day]);
}

export function useReminderText(): (r: Reminder) => string {
  const { t } = useTranslation();
  const { projection, registry } = useFarm();
  const labels = useLabels();
  return (r) => {
    const a = r.animal_id ? projection?.subjects.get(r.animal_id) : undefined;
    const what = r.rule === 'reprint' && r.params?.['module'] ? labels.module(r.params['module'], r.params['what'] ?? '') : r.params?.['what'];
    const params = { ...r.params, what, animal: a?.kind === 'animal' ? animalTitle(a, registry) : '', date: labels.date(r.due) };
    return r.moduleId === 'core' ? t(r.title, params) : t(r.title, { ...params, ns: moduleNamespace(r.moduleId), defaultValue: r.title });
  };
}

export function RemindersList() {
  const { t } = useTranslation();
  const store = useFarmStore();
  const labels = useLabels();
  const reminders = useReminders();
  const text = useReminderText();
  /** The last one marked done, so a mistaken tap can be undone. */
  const [justDone, setJustDone] = useState<{ key: string; text: string }>();
  if (!reminders.length && !justDone) return null;

  return (
    <div className="space-y-2">
      <h2 className="text-lg font-semibold">{t('reminders.title')}</h2>
      {justDone ? (
        <output className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-secondary px-4 py-2 text-sm">
          <span>{t('reminders.markedDone', { what: justDone.text })}</span>
          <Button
            variant="outline"
            className="h-12"
            onClick={() => {
              void store.setReminderDone(justDone.key, false);
              setJustDone(undefined);
            }}
          >
            {t('reminders.undo')}
          </Button>
        </output>
      ) : null}
      <ul className="divide-y rounded-md border">
        {reminders.map((r) => (
          <li key={r.key} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
            <span className="min-w-0">
              {r.rule === 'reprint' ? (
                <Link to="/exports" className="block font-medium underline-offset-2 hover:underline">
                  {text(r)}
                </Link>
              ) : r.animal_id ? (
                <Link to={`/animals/${r.animal_id}`} className="block font-medium underline-offset-2 hover:underline">
                  {text(r)}
                </Link>
              ) : (
                <span className="block font-medium">{text(r)}</span>
              )}
              <span className={cn('block text-sm', r.status === 'overdue' ? 'font-medium text-destructive' : 'text-muted-foreground')}>
                {t(`reminders.status.${r.status}`, { date: labels.date(r.due) })}
                {r.source ? (
                  <>
                    {' · '}
                    <a href={r.source} target="_blank" rel="noreferrer" className="underline">
                      {t('reminders.source')}
                    </a>
                  </>
                ) : null}
              </span>
            </span>
            <Button
              variant="outline"
              className="h-12"
              onClick={() => {
                setJustDone({ key: r.key, text: text(r) });
                void store.setReminderDone(r.key);
              }} aria-label={t('reminders.doneNamed', { what: text(r) })}>
              {t('reminders.done')}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
