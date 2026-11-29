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
import { RecordTable } from './ModuleTabPage';

/** The quantity an entry moved, as it shows in the history: received +, used −, counted =. */
function quantityOf(e: { type: string; payload: Record<string, unknown> }): { sign: string; value: number } | undefined {
  const p = e.payload;
  const ref = p['product_ref'] as { quantity?: unknown } | undefined;
  if (typeof ref?.quantity === 'number') return { sign: '−', value: ref.quantity };
  if (typeof p['counted_quantity'] === 'number') return { sign: '=', value: p['counted_quantity'] };
  if (typeof p['quantity'] === 'number') return { sign: e.type.endsWith('.received') ? '+' : '−', value: p['quantity'] };
  return undefined;
}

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
  const unit = subject.unit ? labels.module(mk.moduleId, `enum.unit.${subject.unit}`) : '';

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
      {tabs.map((tab) => (
        <div key={tab.id} className="space-y-2">
          <h2 className="font-semibold">{labels.module(mk.moduleId, tab.title)}</h2>
          <RecordTable moduleId={mk.moduleId} tab={tab} subject={id} />
        </div>
      ))}
      <div className="space-y-2">
        <h2 className="font-semibold">{t('subjects.history')}</h2>
        {!history.length ? <Notice>{t('subjects.noHistory')}</Notice> : null}
        <ul className="divide-y rounded-xl border bg-card">
          {history.map((e) => {
            const q = quantityOf(e);
            const lot = (e.payload['lot_number'] ?? (e.payload['product_ref'] as { lot_number?: unknown } | undefined)?.lot_number) as string | undefined;
            const animal = e.subjects.find((s) => s.kind === 'animal');
            return (
              <li key={e.id} className="flex flex-wrap items-baseline justify-between gap-2 px-3 py-2">
                <span>
                  <span className="font-medium">{labels.eventType(e.type)}</span>
                  <span className="block text-sm text-muted-foreground">
                    {[labels.date(e.occurred_at), lot ? t('subjects.lot', { lot }) : ''].filter(Boolean).join(' · ')}
                    {animal ? (
                      <>
                        {' · '}
                        <Link className="underline" to={`/animals/${animal.id}`}>
                          {t('subjects.seeAnimal')}
                        </Link>
                      </>
                    ) : null}
                  </span>
                </span>
                {q ? <span className="tabular-nums">{`${q.sign} ${labels.number(q.value)} ${unit}`.trim()}</span> : null}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
