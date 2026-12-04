// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** "Record": pick what happened, then fill the form. Only offers what the current person may record. */
import { effectiveEvents, type ValidationIssue } from '@farm-register/core';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Notice, PageHeader } from '@/components/form';
import { Button } from '@/components/ui/button';
import { useCan, useFarm } from '@/data/farm-context';
import { useLabels } from '@/lib/labels';
import type { FlashState } from '@/shell/Flash';
import { CORE_KINDS } from '@/data/module-subjects';
import { GENERIC_CORE_TYPES } from '@/shell/forms/core-ui';
import { EventForm } from '@/shell/forms/EventForm';
import { BirthForm } from './BirthForm';
import { eventTypeIcon } from './icons';
import { groupTypes, readRecentTypes, rememberType } from './recent-types';

/** Event types the current person can record (fully or with some options). */
export function useRecordableTypes(): string[] {
  const { registry } = useFarm();
  const can = useCan();
  return useMemo(() => {
    if (!registry) return [];
    const moduleTypes = registry.eventTypes().filter((e) => e.moduleId !== 'core').map((e) => e.type);
    return ['core.birth', ...GENERIC_CORE_TYPES, ...moduleTypes].filter((type) => {
      const scope = registry.eventType(type)?.scope;
      return !!scope && (can(scope.scope) || (scope.when ?? []).some((w) => can(w.scope)));
    });
  }, [registry, can]);
}

function TypeList({ items, animal, animalList }: { items: string[]; animal: string | undefined; animalList: string[] }) {
  const { modules } = useFarm();
  const labels = useLabels();
  return (
    <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((ty) => {
        const Icon = eventTypeIcon(ty, modules);
        return (
          <li key={ty}>
            <Button asChild variant="outline" size="lg" className="min-h-16 w-full justify-start gap-3 whitespace-normal text-left">
              <Link to={`/record?type=${encodeURIComponent(ty)}${animal ? `&animal=${animal}` : ''}${animalList.length ? `&animals=${animalList.join(',')}` : ''}`}>
                <Icon aria-hidden="true" className="size-6 text-primary" />
                {labels.eventType(ty)}
              </Link>
            </Button>
          </li>
        );
      })}
    </ul>
  );
}

export function RecordEventPage() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const labels = useLabels();
  const { events, projection, farm } = useFarm();
  const types = useRecordableTypes();
  const type = params.get('type');
  const animal = params.get('animal') ?? undefined;
  // Several animals at once ("Record for all" on a group of reminders).
  const animalList = params.get('animals')?.split(',').filter(Boolean) ?? [];
  const scheme = params.get('scheme') ?? undefined;
  const correctId = params.get('correct');
  // A subject of a module kind the entry is about (`item:<id>`: "Received" from a product's page).
  const subjectParam = params.get('subject')?.match(/^([a-z][a-z0-9_]*):([0-9a-f-]{36})$/);
  const moduleSubjects = subjectParam ? [{ kind: subjectParam[1] as string, id: subjectParam[2] as string }] : [];

  /** Prefilled values from the link that opened the form ("Add the official ID", "Back on the farm"). */
  const initialValuesFor = (ty: string): Record<string, string> => {
    // A booster for a group of reminders: the vaccine and disease of the earlier vaccination.
    if (ty === 'core.vaccination' && (params.get('product') || params.get('disease'))) {
      return { ...(params.get('product') ? { product_name: params.get('product') as string } : {}), ...(params.get('disease') ? { disease: params.get('disease') as string } : {}) };
    }
    if (ty === 'core.identification' && scheme) return { scheme, reason: 'initial', ...(scheme === 'national_id' ? { carrier: 'ear_tag' } : {}) };
    if (ty === 'core.movement' && params.get('direction') === 'in') {
      const s = animal ? projection?.subjects.get(animal) : undefined;
      const cause = s?.kind === 'animal' && s.status === 'exited' ? s.exit?.cause : undefined;
      return { direction: 'in', reason: cause === 'lost' ? 'found' : cause === 'sale' ? 'purchase' : 'return' };
    }
    return {};
  };

  const correcting = useMemo(() => (correctId ? effectiveEvents(events).events.find((e) => e.id === correctId) : undefined), [correctId, events]);

  /**
   * After saving, always confirm it. One animal (or a form opened from an animal): back to it.
   * Several animals: back to the herd, saying how many, instead of landing on one of them.
   */
  const done = (result: { events: { type: string; subjects: { kind: string; id: string }[]; payload: Record<string, unknown> }[]; warnings: ValidationIssue[] }) => {
    const first = result.events[0];
    if (first && !correctId) rememberType(farm?.id, first.type);
    const what = labels.eventType(correctId ? 'core.correction' : (first?.type ?? ''));
    const animals = new Set(result.events.flatMap((e) => e.subjects.filter((s) => s.kind === 'animal').map((s) => s.id)));
    // A birth, or any correction, is about one animal from the farmer's point of view: the mother, or the animal corrected.
    if (first?.type === 'core.birth' || correctId) animals.clear();
    const corrected = correctId ? ((correcting?.payload['dam_id'] as string | undefined) ?? correcting?.subjects.find((s) => s.kind === 'animal')?.id) : undefined;
    const target = corrected ?? animal ?? (animals.size <= 1 ? (first?.subjects.find((s) => s.kind === 'animal')?.id ?? (first?.payload['dam_id'] as string | undefined)) : undefined);
    const message = animals.size > 1 && !animal ? t('record.savedMany', { what, count: animals.size }) : t('record.savedOne', { what });
    // An entry about a product (a module's own kind of subject): back to its page.
    const own = !target ? first?.subjects.find((s) => !CORE_KINDS.has(s.kind)) : undefined;
    if (own) return navigate(`/s/${own.kind}/${own.id}`, { state: { flash: { message, warnings: result.warnings } } satisfies FlashState });
    navigate(target ? `/animals/${target}` : '/', { state: { flash: { message, warnings: result.warnings } } satisfies FlashState });
  };

  if (correctId) {
    if (!correcting) return <Notice tone="error">{t('notFound.title')}</Notice>;
    return (
      <section className="max-w-xl">
        <PageHeader title={t('record.correctTitleOf', { type: labels.eventType(correcting.type) })} />
        <EventForm
          key={correcting.id}
          type={correcting.type}
          correcting={correcting}
          addRowTo={params.get('add') === 'offspring' ? 'offspring' : undefined}
          initialReason={params.get('add') === 'offspring' ? t('record.lateNewbornReason') : ''}
          onDone={done}
        />
      </section>
    );
  }

  if (!type || !types.includes(type)) {
    return (
      <section>
        <PageHeader title={t('record.chooseType')} />
        {types.length === 0 ? <Notice>{t('record.noTypes')}</Notice> : null}
        {(() => {
          const { common, others } = types.length > 6 ? groupTypes(types, readRecentTypes(farm?.id)) : { common: [], others: types };
          return common.length ? (
            <div className="space-y-5">
              <div className="space-y-2">
                <h2 className="text-lg font-semibold">{t('record.common')}</h2>
                <TypeList items={common} animal={animal} animalList={animalList} />
              </div>
              <div className="space-y-2">
                <h2 className="text-lg font-semibold">{t('record.otherTypes')}</h2>
                <TypeList items={others} animal={animal} animalList={animalList} />
              </div>
            </div>
          ) : (
            <TypeList items={others} animal={animal} animalList={animalList} />
          );
        })()}
      </section>
    );
  }

  return (
    <section className="max-w-xl">
      <PageHeader title={labels.eventType(type)} />
      {type === 'core.birth' ? <BirthForm damId={animal} onDone={done} /> : <EventForm key={type} type={type} initialSubjects={moduleSubjects} initialAnimals={animal ? [animal] : animalList} initialValues={initialValuesFor(type)} onDone={done} />}
    </section>
  );
}
