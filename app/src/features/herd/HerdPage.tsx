// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Herd overview: who is on the farm, by species and sex, groups, running withdrawals, entries to review. */
import { PenLine, Plus } from 'lucide-react';
import type { AnimalState } from '@farm-register/core';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Notice, PageHeader } from '@/components/form';
import { Button } from '@/components/ui/button';
import { useCan, useFarm } from '@/data/farm-context';
import { today } from '@/data/time';
import { animalTitle } from '@/features/animals/display';
import { FindAnimal } from '@/features/animals/FindAnimal';
import { RemindersList } from '@/features/reminders/Reminders';
import { OnlineReminder } from '@/features/setup/OnlineReminder';
import { useRecordableTypes } from '@/features/events/RecordEventPage';
import { useLabels } from '@/lib/labels';
import { Flash } from '@/shell/Flash';
import { useGroups } from '@/shell/forms/pickers';

function Stat({ label, value, to }: { label: string; value: number; to?: string }) {
  const body = (
    <>
      <span className="block text-3xl font-semibold tabular-nums">{value}</span>
      <span className="block text-sm text-muted-foreground">{label}</span>
    </>
  );
  return to ? (
    <Link to={to} className="block rounded-xl border bg-card p-4 hover:bg-secondary">
      {body}
    </Link>
  ) : (
    <div className="rounded-xl border bg-card p-4">{body}</div>
  );
}

export function HerdPage() {
  const { t } = useTranslation();
  const { projection, registry, farm } = useFarm();
  const labels = useLabels();
  const can = useCan();
  const groups = useGroups();
  const recordable = useRecordableTypes();
  const animals = [...(projection?.subjects.values() ?? [])].filter((s): s is AnimalState => s.kind === 'animal');
  const onFarm = animals.filter((a) => a.status === 'present');
  const now = today();
  const withdrawals = animals.filter((a) => a.status !== 'exited' && ((a.withdrawal.meat_until ?? '') >= now || (a.withdrawal.milk_until ?? '') >= now));

  return (
    <section className="space-y-6">
      <PageHeader
        title={farm?.name ?? t('herd.title')}
        actions={
          <>
            {can('register.write') ? (
              <Button asChild variant="outline">
                <Link to="/animals/new">
                  <Plus aria-hidden="true" />
                  {t('herd.registerAnimal')}
                </Link>
              </Button>
            ) : null}
            {recordable.length ? (
              <Button asChild>
                <Link to="/record">
                  <PenLine aria-hidden="true" />
                  {t('herd.recordEvent')}
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      <Flash />
      <OnlineReminder />
      {animals.length ? <FindAnimal /> : null}
      {animals.length === 0 ? (
        <div className="space-y-3 rounded-xl border border-dashed p-8 text-center text-muted-foreground">
          <p>{t('herd.empty')}</p>
          {can('register.write') ? (
            <Button asChild variant="outline">
              <Link to="/import">{t('import.link')}</Link>
            </Button>
          ) : null}
        </div>
      ) : null}

      <RemindersList />

      {registry?.species.map((s) => {
        const of = onFarm.filter((a) => a.species === s.id);
        if (!animals.some((a) => a.species === s.id)) return null;
        return (
          <div key={s.id} className="space-y-2">
            <h2 className="text-lg font-semibold">{labels.species(s.id)}</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Stat label={t('herd.present')} value={of.length} to={`/animals?species=${s.id}`} />
              <Stat label={t('herd.females')} value={of.filter((a) => a.sex === 'female').length} />
              <Stat label={t('herd.males')} value={of.filter((a) => a.sex === 'male').length} />
              <Stat label={t('herd.away')} value={animals.filter((a) => a.species === s.id && a.status === 'away').length} />
            </div>
          </div>
        );
      })}

      {withdrawals.length ? (
        <div className="space-y-2">
          <h2 className="text-lg font-semibold">{t('herd.withdrawals')}</h2>
          <ul className="space-y-1">
            {withdrawals.map((a) => (
              <li key={a.id}>
                <Notice tone="warning">
                  <Link to={`/animals/${a.id}`} className="font-semibold underline">
                    {animalTitle(a, registry)}
                  </Link>{' '}
                  {[(a.withdrawal.meat_until ?? '') >= now ? t('herd.meatUntil', { date: labels.date(a.withdrawal.meat_until) }) : '', (a.withdrawal.milk_until ?? '') >= now ? t('herd.milkUntil', { date: labels.date(a.withdrawal.milk_until) }) : '']
                    .filter(Boolean)
                    .join(' · ')}
                </Notice>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {groups.length ? (
        <div className="space-y-2">
          <h2 className="text-lg font-semibold">{t('herd.groups')}</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {groups.map((g) => (
              <Stat key={g.id} label={g.name} value={g.member_ids.length} to={`/animals?group=${g.id}`} />
            ))}
          </div>
        </div>
      ) : null}

      {projection?.issues.length ? (
        <div className="space-y-2">
          <h2 className="text-lg font-semibold">{t('herd.issues')}</h2>
          <ul className="space-y-1 text-sm">
            {projection.issues.map((i, n) => (
              <li key={`${i.event_id}-${n}`}>
                {i.subject_id && projection.subjects.has(i.subject_id) ? (
                  <Link to={`/animals/${i.subject_id}`} className="underline">
                    {t(`issues.${i.code}`)}
                  </Link>
                ) : (
                  t(`issues.${i.code}`)
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
