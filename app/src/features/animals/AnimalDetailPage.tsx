// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { effectiveEvents, recordKey, requiredScope, type AnimalState, type ModuleRecord } from '@farm-register/core';
import type { AnimalPanel, RecordField } from '@farm-register/module-sdk';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { Notice, PageHeader } from '@/components/form';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useCan, useFarm } from '@/data/farm-context';
import { today } from '@/data/time';
import { useRecordableTypes } from '@/features/events/RecordEventPage';
import { Timeline } from '@/features/events/Timeline';
import { useLabels, type Labels } from '@/lib/labels';
import { Flash } from '@/shell/Flash';
import { activeId, ageInMonths, animalTitle, workNumberOf } from './display';

const QUICK = ['core.weighing', 'core.treatment', 'core.vaccination', 'core.birth', 'core.group_assigned', 'core.movement', 'core.exit', 'core.identification', 'core.note'];

/** The entries recorded most often on an animal. */
const PRIMARY = ['core.weighing', 'core.treatment', 'core.note'];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 rounded-xl border bg-card p-4">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4 py-1 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium">{children}</dd>
    </div>
  );
}

export function formatRecordValue(value: unknown, format: RecordField['format'], labels: Labels, field?: { moduleId: string; name: string }): string {
  if (value === undefined || value === null) return '–';
  if (format === 'date' || format === 'datetime') return labels.date(String(value));
  if (format === 'number' && typeof value === 'number') return labels.number(value);
  if (format === 'enum' && field) return labels.module(field.moduleId, `enum.${field.name}.${String(value)}`);
  return String(value);
}

export function AnimalDetailPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { projection, registry, modules, events } = useFarm();
  const can = useCan();
  const labels = useLabels();
  const recordable = useRecordableTypes();
  const subject = projection?.subjects.get(id);

  if (subject?.kind !== 'animal') return <Notice tone="error">{t('animals.notFound')}</Notice>;
  const a: AnimalState = subject;
  const animalLink = (animalId: string | undefined) => {
    const other = animalId ? projection?.subjects.get(animalId) : undefined;
    return other?.kind === 'animal' ? <Link className="underline" to={`/animals/${other.id}`}>{animalTitle(other, registry)}</Link> : '–';
  };
  const age = ageInMonths(a);
  const now = today();
  const meat = a.withdrawal.meat_until && a.withdrawal.meat_until >= now ? a.withdrawal.meat_until : undefined;
  const milk = a.withdrawal.milk_until && a.withdrawal.milk_until >= now ? a.withdrawal.milk_until : undefined;
  const panels: { moduleId: string; panel: AnimalPanel; record: ModuleRecord }[] = modules.flatMap((m) =>
    (m.contributions?.animalPanels ?? [])
      .filter((p) => !p.species || p.species.includes(a.species))
      .flatMap((panel) => {
        const record = projection?.records.get(recordKey(m.id, panel.record.kind, a.id));
        return record ? [{ moduleId: m.id, panel, record }] : [];
      }),
  );
  // The entry that created this animal: its registration, or the birth it came from.
  const origin = effectiveEvents(events).events.find(
    (e) => (e.type === 'core.subject_registered' && e.subjects[0]?.id === a.id) || (e.type === 'core.birth' && (e.payload['offspring'] as { id: string }[]).some((o) => o.id === a.id)),
  );
  const originScope = origin && registry ? requiredScope(origin, registry) : undefined;
  const canCorrectOrigin = !!origin && !!originScope?.ok && can(originScope.scope);
  // Modules' entries about an animal (milk...) come first: they are why the module is on. Only the ones a
  // module marks `frequent` are large buttons. Drying
  // off is offered when a module follows lactations.
  const forSex = (type: string) => modules.find((m) => m.id === registry?.eventType(type)?.moduleId)?.uiSchemas?.[type]?.forSex;
  const moduleTypes = recordable.filter((type) => !type.startsWith('core.') && registry?.eventType(type)?.subjects.kinds['animal'] && (!forSex(type) || forSex(type) === a.sex));
  const dryingOff = a.sex === 'female' && recordable.includes('core.drying_off') && modules.some((m) => m.reads?.includes('core.drying_off')) ? ['core.drying_off'] : [];
  const primary = (type: string) => PRIMARY.includes(type) || !!modules.find((m) => m.id === registry?.eventType(type)?.moduleId)?.uiSchemas?.[type]?.frequent;
  const quick = [...moduleTypes, ...dryingOff, ...QUICK.filter((type) => recordable.includes(type) && (type !== 'core.birth' || a.sex === 'female'))];

  return (
    <div className="space-y-4">
      <PageHeader
        title={animalTitle(a, registry)}
        actions={
          a.status !== 'present' ? <Badge variant="secondary">{t(`animals.status.${a.status}`)}</Badge> : undefined
        }
      />
      <Flash />

      {meat || milk ? (
        <Notice tone="warning">
          {[meat ? t('herd.meatUntil', { date: labels.date(meat) }) : '', milk ? t('herd.milkUntil', { date: labels.date(milk) }) : ''].filter(Boolean).join(' · ')}
        </Notice>
      ) : null}

      {(a.status === 'exited' || a.status === 'away') && recordable.includes('core.movement') ? (
        <Button asChild size="lg">
          <Link to={`/record?type=core.movement&animal=${a.id}&direction=in`}>{t('animals.bringBack')}</Link>
        </Button>
      ) : null}

      {quick.length && a.status !== 'exited' && a.status !== 'stillborn' ? (
        <div className="space-y-2">
          {/* What is recorded most often: big, first. The rest is quieter; the exit is apart and red. */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {quick.filter((type) => primary(type)).map((type) => (
              <Button key={type} asChild size="lg" className="whitespace-normal">
                <Link to={`/record?type=${type}&animal=${a.id}`}>{labels.eventType(type)}</Link>
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {quick.filter((type) => !primary(type) && type !== 'core.exit').map((type) => (
              <Button key={type} asChild variant="outline">
                <Link to={`/record?type=${type}&animal=${a.id}`}>{labels.eventType(type)}</Link>
              </Button>
            ))}
          </div>
          {quick.includes('core.exit') ? (
            <div className="pt-2">
              <Button asChild variant="destructive-outline">
                <Link to={`/record?type=core.exit&animal=${a.id}`}>{labels.eventType('core.exit')}</Link>
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        <Section title={t('animals.details')}>
          {canCorrectOrigin && origin ? (
            <Button asChild variant="outline">
              <Link to={`/record?correct=${origin.id}`}>{t('animals.correctDetails')}</Link>
            </Button>
          ) : null}
          <dl>
            <Row label={labels.field('core.subject_registered', 'species')}>{labels.species(a.species)}</Row>
            <Row label={labels.field('core.subject_registered', 'sex')}>{labels.enumValue('sex', a.sex)}</Row>
            {a.breed ? <Row label={labels.field('core.subject_registered', 'breed')}>{labels.breed(a.species, a.breed)}</Row> : null}
            {a.birth_date ? (
              <Row label={labels.field('core.subject_registered', 'birth_date')}>
                {labels.date(a.birth_date)}
                {age !== undefined ? ` (${t('animals.age', { count: age })})` : ''}
              </Row>
            ) : null}
            {a.origin ? <Row label={labels.field('core.subject_registered', 'origin')}>{labels.enumValue('origin', a.origin)}</Row> : null}
            {a.weight ? <Row label={labels.field('core.weighing', 'weight_kg')}>{t('animals.weightAt', { weight: labels.weight(a.weight.kg), date: labels.date(a.weight.at) })}</Row> : null}
            {a.past_exits.map((x, n) => (
              <Row key={n} label={t('animals.leftEarlier')}>
                {t('animals.pastExit', { cause: labels.enumValue('cause', x.cause), date: labels.date(x.at), back: labels.date(x.returned_at) })}
              </Row>
            ))}
            {a.exit ? <Row label={labels.field('core.exit', 'cause')}>{t('animals.causeAt', { cause: labels.enumValue('cause', a.exit.cause), date: labels.date(a.exit.at) })}</Row> : null}
          </dl>
        </Section>

        <Section title={t('animals.identifiers')}>
          <dl>
            {workNumberOf(a, registry) ? <Row label={t('animals.workNumber')}>{workNumberOf(a, registry)}</Row> : null}
            {a.identifiers.map((i, n) => (
              <Row key={n} label={labels.enumValue('scheme', i.scheme)}>
                <span className={i.replaced_at ? 'text-muted-foreground line-through' : ''}>{i.value}</span>
                {i.replaced_at ? ` (${t('animals.replaced', { date: labels.date(i.replaced_at) })})` : ''}
              </Row>
            ))}
            {!activeId(a, 'national_id') ? <Row label={t('animals.nationalId')}>–</Row> : null}
          </dl>
          {recordable.includes('core.identification') ? (
            <div className="flex flex-wrap gap-2 pt-1">
              {!activeId(a, 'national_id') ? (
                <Button asChild variant="outline">
                  <Link to={`/record?type=core.identification&scheme=national_id&animal=${a.id}`}>{t('animals.addNationalId')}</Link>
                </Button>
              ) : null}
              {!activeId(a, 'eid') ? (
                <Button asChild variant="outline">
                  <Link to={`/record?type=core.identification&scheme=eid&animal=${a.id}`}>{t('animals.addEid')}</Link>
                </Button>
              ) : null}
            </div>
          ) : null}
        </Section>

        <Section title={t('animals.lineage')}>
          <dl>
            <Row label={t('animals.dam')}>{animalLink(a.dam_id)}</Row>
            <Row label={t('animals.sire')}>{animalLink(a.sire_id)}</Row>
            {a.offspring_ids.length ? (
              <Row label={t('animals.offspring')}>
                <span className="flex flex-wrap justify-end gap-x-2">
                  {a.offspring_ids.map((o) => (
                    <span key={o}>{animalLink(o)}</span>
                  ))}
                </span>
              </Row>
            ) : null}
            {a.group_ids.length ? (
              <Row label={t('animals.groups')}>
                {a.group_ids
                  .map((g) => projection?.subjects.get(g))
                  .map((g) => (g?.kind === 'group' ? g.name : ''))
                  .join(', ')}
              </Row>
            ) : null}
          </dl>
        </Section>

        <Section title={t('animals.health')}>
          {meat || milk ? null : <p className="text-sm text-muted-foreground">{t('animals.noWithdrawal')}</p>}
          {a.pregnancy || a.breeding ? (
            <dl>
              {a.breeding ? <Row label={labels.eventType('core.breeding')}>{`${labels.date(a.breeding.at)}${a.breeding.expected_due_date ? ` · ${t('animals.expectedDue', { date: labels.date(a.breeding.expected_due_date) })}` : ''}`}</Row> : null}
              {a.pregnancy ? <Row label={labels.eventType('core.pregnancy_check')}>{`${labels.enumValue('result', a.pregnancy.result)}${a.pregnancy.foetus_count ? ` (${a.pregnancy.foetus_count})` : ''}`}</Row> : null}
            </dl>
          ) : null}
        </Section>

        {panels.map(({ moduleId, panel, record }) => (
          <Section key={`${moduleId}.${panel.id}`} title={labels.module(moduleId, panel.title)}>
            <dl>
              {panel.fields.map((f) => (
                <Row key={f.field} label={labels.module(moduleId, f.label)}>
                  {formatRecordValue(record.data[f.field], f.format, labels, { moduleId: record.module_id, name: f.field })}
                </Row>
              ))}
            </dl>
          </Section>
        ))}
      </div>

      <Section title={t('animals.timeline')}>
        <Timeline eventIds={a.event_ids} limit={5} seeAllTo={`/history?animal=${a.id}`} />
      </Section>
    </div>
  );
}
