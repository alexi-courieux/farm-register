// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Generic event form, generated from the event type's payload schema and UI hints.
 * Also used to correct an existing event (which records a core.correction).
 */
import { normalizeIdentifier, uuidv7, type AttachmentRef, type FarmEvent, type SubjectRef, type ValidationIssue } from '@farm-register/core';
import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Field, Notice } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useLabels } from '@/lib/labels';
import { useCan, useFarm, useFarmStore } from '@/data/farm-context';
import type { AppendResult } from '@/data/farm-store';
import { occurredAtFor, today } from '@/data/time';
import { AttachmentInput } from './AttachmentInput';
import { CORE_UI } from './core-ui';
import { FieldInput } from './FieldInput';
import { AnimalMultiSelect, AnimalSelect, GroupSelect } from './pickers';
import { formFields, fromPayload, toPayload, type FormValue, type FormValues } from './schema';

export interface EventFormProps {
  type: string;
  initialAnimals?: string[];
  /** Prefilled payload values, e.g. `{ scheme: "national_id" }` from "Add official ID". */
  initialValues?: FormValues;
  /** Correction only: open with an extra empty row in this list (e.g. "offspring" for a newborn that came later). */
  addRowTo?: string;
  initialReason?: string;
  /** The event to correct, with its current (already corrected) values. */
  correcting?: FarmEvent;
  onDone: (result: Extract<AppendResult, { ok: true }>) => void;
}

export function useIssueText() {
  const { t } = useTranslation();
  return (issue: ValidationIssue) => t(`errors.${issue.code}`, { defaultValue: issue.message });
}

export function EventForm({ type, initialAnimals = [], initialValues = {}, addRowTo, initialReason = '', correcting, onDone }: EventFormProps) {
  const { t } = useTranslation();
  const store = useFarmStore();
  const { registry, modules } = useFarm();
  const can = useCan();
  const issueText = useIssueText();
  const info = registry?.eventType(type);

  const ui = CORE_UI[type] ?? modules.find((m) => m.id === info?.moduleId)?.uiSchemas?.[type];
  const fields = useMemo(() => (info ? formFields(info, ui) : []), [info, ui]);
  const hidden = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const rule of info?.scope.when ?? []) {
      if (!can(rule.scope)) out[rule.field] = [...(out[rule.field] ?? []), ...rule.in.map(String)];
    }
    return out;
  }, [info, can]);

  const kinds = info?.subjects.kinds ?? {};
  // Which animals a registration or a birth is about can't change: they are the animals it created.
  const fixedSubjects = !!correcting && ['core.subject_registered', 'core.birth', 'core.party_registered'].includes(type);
  const animalRule = fixedSubjects ? undefined : kinds['animal'];
  const singleAnimal = animalRule?.max === 1;
  const initialSubjects = correcting?.subjects ?? initialAnimals.map((id) => ({ kind: 'animal', id }));

  const [date, setDate] = useState(correcting ? correcting.occurred_at.slice(0, 10) : today());
  const [animalIds, setAnimalIds] = useState<string[]>(initialSubjects.filter((s) => s.kind === 'animal').map((s) => s.id));
  const [groupId, setGroupId] = useState(initialSubjects.find((s) => s.kind === 'group')?.id ?? '');
  const [values, setValues] = useState<FormValues>(() => {
    if (!correcting) return initialValues;
    const v = fromPayload(correcting.payload);
    if (addRowTo) v[addRowTo] = [...(Array.isArray(v[addRowTo]) ? (v[addRowTo] as FormValues[]) : []), {}];
    return v;
  });
  const [files, setFiles] = useState<File[]>([]);
  const [reason, setReason] = useState(initialReason);
  const [errors, setErrors] = useState<ValidationIssue[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const labels = useLabels();

  if (!info) return <Notice tone="error">{t('notFound.title')}</Notice>;

  const fieldError = (name: string) => {
    const issue = errors.find((e) => e.path === `/payload/${name}` || e.path?.startsWith(`/payload/${name}/`) || e.path?.startsWith(`/payload/changes/payload/${name}`));
    return issue ? issueText(issue) : undefined;
  };
  const subjectError = errors.find((e) => e.path === '/subjects');
  const otherErrors = errors.filter((e) => !e.path?.startsWith('/payload') && e.path !== '/subjects');

  const save = async () => {
    setConfirming(false);
    setBusy(true);
    try {
      let subjects: SubjectRef[] = [...animalIds.map((id) => ({ kind: 'animal', id })), ...(groupId ? [{ kind: 'group', id: groupId }] : [])];
      const payload = toPayload(values, info.schema as never);
      // IDs are stored as printed without spaces ("FR 123456 00001" -> "FR12345600001"), as on the registration page.
      if (type === 'core.identification') {
        for (const k of ['value', 'replaces']) if (typeof payload[k] === 'string') payload[k] = normalizeIdentifier(payload[k] as string);
      }
      // A birth's animals are its mother and its newborns: newborns added on a correction get an id here.
      if (type === 'core.birth' && Array.isArray(payload['offspring'])) {
        const offspring = (payload['offspring'] as Record<string, unknown>[]).map((o) => ({ ...o, id: typeof o['id'] === 'string' ? o['id'] : uuidv7(), sex: o['sex'] ?? 'unknown' }));
        payload['offspring'] = offspring;
        subjects = [{ kind: 'animal', id: String(payload['dam_id']) }, ...offspring.map((o) => ({ kind: 'animal', id: o.id as string }))];
      }
      let result: AppendResult;
      if (correcting) {
        // A correction replaces the whole payload: keep nested data the form doesn't show (module attributes, address...).
        for (const [k, v] of Object.entries(correcting.payload)) if (v && typeof v === 'object' && !Array.isArray(v) && !(k in payload)) payload[k] = v;
        const dateChanged = date !== correcting.occurred_at.slice(0, 10);
        const subjectsChanged = JSON.stringify(subjects) !== JSON.stringify(correcting.subjects);
        result = await store.correctEvent(correcting, { payload, ...(dateChanged ? { occurred_at: occurredAtFor(date) } : {}), ...(subjectsChanged ? { subjects } : {}) }, reason.trim() || '-');
      } else {
        const attachments: AttachmentRef[] = [];
        for (const f of files) attachments.push(await store.saveAttachment(f, f.name));
        result = await store.appendEvents([{ type, occurred_at: occurredAtFor(date), subjects, payload, attachments }]);
      }
      if (result.ok) onDone(result);
      else setErrors(result.reason === 'forbidden' ? [{ code: 'forbidden', message: t('errors.forbidden') }] : result.errors.map((x) => ({ ...x, path: x.path })));
    } finally {
      setBusy(false);
    }
  };

  /** An exit takes animals out of the herd and the register: confirm it in plain words first. */
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (type === 'core.exit' && !correcting && typeof values['cause'] === 'string' && values['cause']) setConfirming(true);
    else void save();
  };

  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      {errors.length ? <Notice tone="error">{otherErrors.length ? otherErrors.map(issueText).join(' ') : t('common.fixErrors')}</Notice> : null}

      <Field label={t('common.date')} htmlFor="event-date" required>
        <Input id="event-date" type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} className="h-11 text-base" required />
      </Field>

      {animalRule ? (
        singleAnimal ? (
          <Field label={t('record.animal')} htmlFor="event-animal" required error={subjectError ? issueText(subjectError) : undefined}>
            <AnimalSelect id="event-animal" value={animalIds[0] ?? ''} onChange={(v) => setAnimalIds(v ? [v] : [])} required filter={{ includeExited: !!correcting || type === 'core.movement' }} />
          </Field>
        ) : (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              {t('record.animals')}
              {animalRule.min ? ' *' : ''}
            </legend>
            <AnimalMultiSelect value={animalIds} onChange={setAnimalIds} filter={{ includeExited: !!correcting || type === 'core.movement' }} outToggle={type === 'core.movement'} />
            {subjectError ? <p className="text-sm text-destructive">{issueText(subjectError)}</p> : null}
          </fieldset>
        )
      ) : null}

      {kinds['group'] && !fixedSubjects ? (
        <Field label={t('record.group')} htmlFor="event-group" required>
          <GroupSelect id="event-group" value={groupId} onChange={setGroupId} required />
        </Field>
      ) : null}

      {fields.map((f) => (
        <FieldInput key={f.name} eventType={type} field={f} value={values[f.name]} onChange={(v: FormValue) => setValues((prev) => ({ ...prev, [f.name]: v }))} error={fieldError(f.name)} hiddenValues={hidden[f.name]} values={values} />
      ))}

      {correcting ? (
        <Field label={t('record.correctReason')} htmlFor="correct-reason" required>
          <Textarea id="correct-reason" value={reason} onChange={(e) => setReason(e.target.value)} required rows={2} className="text-base" />
        </Field>
      ) : (
        <AttachmentInput files={files} onChange={setFiles} />
      )}

      <Button type="submit" size="lg" className="h-12 w-full text-base sm:w-auto" disabled={busy || (!!correcting && !reason.trim())}>
        {t('common.save')}
      </Button>

      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('record.confirmExitTitle')}</DialogTitle>
            <DialogDescription>
              {t('record.confirmExit', { count: animalIds.length, cause: labels.enumValue('cause', String(values['cause'] ?? '')), date: labels.date(date) })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" className="h-12" onClick={() => setConfirming(false)}>
              {t('common.back')}
            </Button>
            <Button type="button" className="h-12" onClick={() => void save()}>
              {t('record.confirmExitButton')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  );
}
