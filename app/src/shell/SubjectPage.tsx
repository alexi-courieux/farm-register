// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The page of a subject of a kind a module adds (a stock product): its records from the module's
 * tabs, what can be recorded about it, and its history, including core entries that name it
 * (a treatment that used the product).
 */
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { Notice, PageHeader } from '@/components/form';
import { Button } from '@/components/ui/button';
import { useEffectiveEvents, useFarm } from '@/data/farm-context';
import { moduleKind, moduleSubject } from '@/data/module-subjects';
import { eventTypeIcon } from '@/features/events/icons';
import { useRecordableTypes } from '@/features/events/RecordEventPage';
import { useLabels } from '@/lib/labels';
import { recordKey } from '@farm-register/core';
import { fromValue } from '@/data/module-subjects';
import { formatRecordValue } from '@/features/animals/AnimalDetailPage';
import { EventList } from '@/features/events/Timeline';
import { RecordTable } from './ModuleTabPage';

export function SubjectPage() {
  const { kind = '', id = '' } = useParams();
  const { t } = useTranslation();
  const labels = useLabels();
  const { modules, projection, registry } = useFarm();
  const effective = useEffectiveEvents();
  const recordable = useRecordableTypes();
  const mk = moduleKind(modules, kind);
  const subject = mk ? moduleSubject(projection, mk, id) : undefined;
  if (!mk || !subject) return <Notice tone="error">{t('notFound.title')}</Notice>;

  const manifest = modules.find((m) => m.id === mk.moduleId);
  const tabs = manifest?.contributions?.navTabs ?? [];
  // Entries of the module about this kind, except the one that creates a new subject.
  const actions = (registry?.eventTypes() ?? []).filter((e) => e.moduleId === mk.moduleId && kind in e.subjects.kinds && manifest?.uiSchemas?.[e.type]?.newSubject !== kind && recordable.includes(e.type));
  const history = effective
    .filter((e) => e.subjects.some((s) => s.id === id) || (e.payload['product_ref'] as { item_id?: unknown } | undefined)?.item_id === id)
    .toReversed();

  return (
    <section className="space-y-5">
      <PageHeader title={subject.label} />
      {subject.archived ? <Notice>{t('subjects.archived')}</Notice> : null}
      {actions.length ? (
        <div className="flex flex-wrap gap-2">
          {actions.map((a) => {
            const Icon = eventTypeIcon(a.type, modules);
            return (
              <Button key={a.type} asChild variant="outline" size="lg" className="gap-2">
                <Link to={`/record?type=${encodeURIComponent(a.type)}&subject=${encodeURIComponent(`${kind}:${id}`)}`}>
                  <Icon aria-hidden="true" className="size-5 text-primary" />
                  {labels.eventType(a.type)}
                </Link>
              </Button>
            );
          })}
        </div>
      ) : null}
      {tabs.map((tab) =>
        tab.record.kind === mk.def.label?.record ? (
          // The subject's own record: its values as a list, not a one-row table.
          <dl key={tab.id} className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-xl border bg-card p-3">
            {tab.columns
              .filter((c) => c.field !== mk.def.label?.field)
              .map((c) => (
                <div key={c.field} className="contents">
                  <dt className="text-muted-foreground">{labels.module(mk.moduleId, c.label)}</dt>
                  <dd className="font-medium">{formatRecordValue(c.from ? fromValue(projection, mk.moduleId, c.from, c.field, id) : projection?.records.get(recordKey(mk.moduleId, tab.record.kind, id))?.data[c.field], c.format, labels, { moduleId: mk.moduleId, name: c.field })}</dd>
                </div>
              ))}
          </dl>
        ) : (
          <div key={tab.id} className="space-y-2">
            <h2 className="font-semibold">{labels.module(mk.moduleId, tab.title)}</h2>
            <RecordTable moduleId={mk.moduleId} tab={tab} subject={id} />
          </div>
        ),
      )}
      <div className="space-y-2">
        <h2 className="font-semibold">{t('subjects.history')}</h2>
        {!history.length ? <Notice>{t('subjects.noHistory')}</Notice> : <EventList events={history} showSubjects />}
      </div>
    </section>
  );
}
