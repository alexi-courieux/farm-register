// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Generic event form, generated from the event type's payload schema and UI hints.
 * Also used to correct an existing event (which records a core.correction).
 */
import { normalizeIdentifier, recordKey, stateCheckIssues, uuidv7, type AttachmentRef, type FarmEvent, type SubjectRef, type ValidationIssue } from '@farm-register/core';
import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ChoiceButtons, Field, FormActions, NativeSelect, Notice } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useLabels } from '@/lib/labels';
import { useCan, useEffectiveEvents, useFarm, useFarmStore } from '@/data/farm-context';
import { groupMembers, type AppendResult } from '@/data/farm-store';
import { CORE_KINDS, moduleKind, moduleSubject, moduleSubjects } from '@/data/module-subjects';
import { moduleNamespace } from '@/i18n/modules';
import { useWarningText } from '@/shell/Flash';
import { addDays, daysBetween, occurredAtFor, today } from '@/data/time';
import { AttachmentInput } from './AttachmentInput';
import { CORE_UI } from './core-ui';
import { WithNewGroup } from './CreateNew';
import { FieldInput } from './FieldInput';
import { animalTitle } from '@/features/animals/display';
import { useUnsavedGuard } from './unsaved-guard';
import { AnimalMultiSelect, AnimalSelect, GroupSelect } from './pickers';
import { ReasonChips } from './ReasonChips';
import { formFields, fromPayload, toPayload, type AppUiSchema, type FormValue, type FormValues } from './schema';

/** `daysAfter` fields hold a number of days in the form and an end date in the payload. */
function datesToDays(values: FormValues, dayFields: readonly string[], from: string): FormValues {
  const out = { ...values };
  for (const f of dayFields) {
    const v = out[f];
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) out[f] = String(Math.max(0, daysBetween(from, v)));
  }
  return out;
}

function daysToDates(values: FormValues, dayFields: readonly string[], from: string): FormValues {
  const out = { ...values };
  for (const f of dayFields) {
    const v = out[f];
    if (typeof v !== 'string' || v.trim() === '') continue;
    const n = Number(v.trim());
    // Not a whole number of days: left as typed, so validation flags the field.
    if (Number.isInteger(n) && n >= 0) out[f] = addDays(from.slice(0, 10), n);
  }
  return out;
}

/** A payload path (`/payload/items/0/product_name`) relative to the payload, also inside a correction's. */
const payloadPath = (path: string | undefined) => path?.replace(/^\/payload(\/changes\/payload)?\//, '') ?? '';
const isPayload = (e: ValidationIssue) => /^\/payload(\/changes\/payload)?\//.test(e.path ?? '');
/** A field inside a list row (a prescription's medicine) shows its own error; the list shows the rest. */
const inRow = (rel: string, name: string) => new RegExp(`^${name}/\\d+/`).test(rel);

export interface EventFormProps {
  type: string;
  initialAnimals?: string[];
  /** Subjects of a module kind the form starts with (the product a "Received" is about). */
  initialSubjects?: SubjectRef[];
  /** Prefilled payload values, e.g. `{ scheme: "national_id" }` from "Add official ID". */
  initialValues?: FormValues;
  /** Correction only: open with an extra empty row in this list (e.g. "offspring" for a newborn that came later). */
  addRowTo?: string;
  initialReason?: string;
  /** The date to start from (YYYY-MM-DD), e.g. the treatment's when a prescription is added from it. */
  initialDate?: string;
  /** The event to correct, with its current (already corrected) values. */
  correcting?: FarmEvent;
  onDone: (result: Extract<AppendResult, { ok: true }>) => void;
  /** In a "New" dialog over another form: the save button stays in the dialog, and pickers offer no "New" of their own. */
  inDialog?: boolean;
}

export function useIssueText() {
  const { t } = useTranslation();
  const { modules } = useFarm();
  const labels = useLabels();
  return (issue: ValidationIssue) => {
    // A module's own rule (a requirement): its code is the module's message key.
    const m = modules.find((x) => Object.values(x.i18n ?? {}).some((strings) => issue.code in strings));
    return m ? labels.module(m.id, issue.code) : t(`errors.${issue.code}`, { defaultValue: issue.message });
  };
}

export function EventForm({ type, initialAnimals = [], initialSubjects: initialModuleSubjects = [], initialValues = {}, addRowTo, initialReason = '', correcting, onDone, inDialog = false, initialDate }: EventFormProps) {
  const { t } = useTranslation();
  const store = useFarmStore();
  const { registry, modules, projection } = useFarm();
  const can = useCan();
  const issueText = useIssueText();
  const warningText = useWarningText();
  const info = registry?.eventType(type);
  const effective = useEffectiveEvents();
  // Unique per form: a form in a dialog sits over another one with the same fields.
  const uid = useId();

  const ui: AppUiSchema | undefined = CORE_UI[type] ?? modules.find((m) => m.id === info?.moduleId)?.uiSchemas?.[type];
  const fields = useMemo(() => (info ? formFields(info, ui) : []), [info, ui]);
  const dayFields = useMemo(() => fields.filter((f) => f.ui.widget === 'daysAfter').map((f) => f.name), [fields]);
  const hidden = useMemo(() => {
    const out: Record<string, string[]> = {};
    for (const rule of info?.scope.when ?? []) {
      if (!can(rule.scope)) out[rule.field] = [...(out[rule.field] ?? []), ...rule.in.map(String)];
    }
    return out;
  }, [info, can]);

  const kinds = info?.subjects.kinds ?? {};
  // Which animals a registration or a birth is about can't change: they are the animals it created (a new product, too).
  const fixedSubjects = !!correcting && (['core.subject_registered', 'core.birth', 'core.party_registered'].includes(type) || !!ui?.newSubject);
  // Subjects of kinds a module adds (a stock product): picked from its records, or new.
  const moduleKinds = Object.keys(kinds).flatMap((k) => (CORE_KINDS.has(k) ? [] : [{ kind: k, mk: moduleKind(modules, k) }]));
  const [newSubjectId] = useState(() => uuidv7());
  const [moduleIds, setModuleIds] = useState<Record<string, string>>(() =>
    Object.fromEntries(moduleKinds.map(({ kind }) => [kind, (correcting?.subjects ?? initialModuleSubjects).find((s) => s.kind === kind)?.id ?? (ui?.newSubject === kind && !correcting ? newSubjectId : '')])),
  );
  const moduleSubjectRefs: SubjectRef[] = moduleKinds.flatMap(({ kind }) => (moduleIds[kind] ? [{ kind, id: moduleIds[kind] }] : []));
  // The unit the picked product's quantities are in, as shown ("mL").
  const subjectUnit = (() => {
    const first = moduleKinds.find(({ kind }) => moduleIds[kind]);
    const u = first?.mk ? moduleSubject(projection, first.mk, moduleIds[first.kind] ?? '')?.unit : undefined;
    return u && first?.mk ? t(`enum.unit.${u}`, { ns: moduleNamespace(first.mk.moduleId), defaultValue: u }) : undefined;
  })();
  const animalRule = fixedSubjects ? undefined : kinds['animal'];
  const singleAnimal = animalRule?.max === 1;
  const initialSubjects = correcting?.subjects ?? [...initialModuleSubjects, ...initialAnimals.map((id) => ({ kind: 'animal', id }))];

  const [date, setDate] = useState(correcting ? correcting.occurred_at.slice(0, 10) : (initialDate ?? today()));
  const [animalIds, setAnimalIds] = useState<string[]>(initialSubjects.filter((s) => s.kind === 'animal').map((s) => s.id));
  const [groupId, setGroupId] = useState(initialSubjects.find((s) => s.kind === 'group')?.id ?? '');
  // An entry about one animal or one group (milk): pick which, then only that picker shows.
  const eitherKind = !fixedSubjects && !!kinds['animal'] && !!kinds['group'] && info?.subjects.max === 1;
  // Feed used for a batch: the group is optional unless the entry needs one.
  const groupRequired = eitherKind || !!kinds['group']?.min;
  const [subjectKind, setSubjectKind] = useState<'animal' | 'group'>(initialSubjects.some((s) => s.kind === 'group') ? 'group' : 'animal');
  const speciesOf = (id: string | undefined) => {
    const s = id ? projection?.subjects.get(id) : undefined;
    return s?.kind === 'animal' ? s.species : undefined;
  };
  /**
   * Same product as last time, for the same species (withdrawal periods differ between
   * species): prefilled and said so; the farmer changes it if needed.
   */
  const [prefilled] = useState(() => {
    const keep = ui?.prefillFromLast ?? [];
    const species = speciesOf(initialSubjects.find((s) => s.kind === 'animal')?.id) ?? (registry?.species.length === 1 ? registry.species[0]?.id : undefined);
    if (correcting || !keep.length || !species) return undefined;
    const last = effective.findLast((e) => e.type === type && e.subjects.some((s) => speciesOf(s.id) === species));
    if (!last) return undefined;
    const prev = datesToDays(fromPayload(last.payload), dayFields, last.occurred_at);
    return { species, at: last.occurred_at, product: String(last.payload['product_name'] ?? ''), values: Object.fromEntries(Object.entries(prev).filter(([k]) => keep.includes(k))) };
  });
  /** The fields of the module's record of `kind` about the entry's module subject, as form values. */
  const recordValuesFor = (kind: string): FormValues => {
    const subject = moduleSubjectRefs[0]?.id;
    const data = subject && info ? projection?.records.get(recordKey(info.moduleId, kind, subject))?.data : undefined;
    if (!data || !info) return {};
    const props = Object.keys((info.schema as { properties?: Record<string, unknown> }).properties ?? {});
    return fromPayload(Object.fromEntries(Object.entries(data).filter(([k, v]) => props.includes(k) && v !== undefined && v !== null)));
  };
  const [values, setValues] = useState<FormValues>(() => {
    if (!correcting) {
      // The usual transporter or rendering service: the last entry's, whatever the animals.
      const remember = ui?.rememberLast ?? [];
      const last = remember.length ? effective.findLast((e) => e.type === type) : undefined;
      const remembered = last ? Object.fromEntries(Object.entries(fromPayload(last.payload)).filter(([k]) => remember.includes(k))) : {};
      const followed = Object.fromEntries((ui?.followDate ?? []).map((k) => [k, date]));
      // A product's details given again ("Product details"): its current ones.
      const fromRecord = ui?.prefillFromRecord ? recordValuesFor(ui.prefillFromRecord) : {};
      return { ...fromRecord, ...followed, ...remembered, ...prefilled?.values, ...initialValues };
    }
    const v = datesToDays(fromPayload(correcting.payload), dayFields, correcting.occurred_at);
    if (addRowTo) v[addRowTo] = [...(Array.isArray(v[addRowTo]) ? (v[addRowTo] as FormValues[]) : []), {}];
    return v;
  });
  const [files, setFiles] = useState<File[]>([]);
  const [reason, setReason] = useState(initialReason);
  const [errors, setErrors] = useState<ValidationIssue[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const guard = useUnsavedGuard(!inDialog);
  // Animals, a group or a product picked with buttons don't send input events.
  const picked = animalIds.length + (groupId ? 1 : 0) + Object.values(moduleIds).filter(Boolean).length;
  const { markStarted } = guard;
  const initialSubjectCount = initialSubjects.length;
  useEffect(() => {
    if (picked > initialSubjectCount) markStarted();
  }, [picked, markStarted, initialSubjectCount]);
  // Another species picked: take the prefilled product and withdrawal back out.
  const pickedSpecies = speciesOf(animalIds[0]);
  const [prefillDropped, setPrefillDropped] = useState(false);
  if (prefilled && !prefillDropped && pickedSpecies && pickedSpecies !== prefilled.species) {
    setPrefillDropped(true);
    setValues((v) => Object.fromEntries(Object.entries(v).filter(([k]) => !(k in prefilled.values) || v[k] !== prefilled.values[k])));
  }
  /** A new date carries the `followDate` fields along, unless one was set to another date. */
  const changeDate = (next: string) => {
    setValues((v) => {
      const out = { ...v };
      for (const k of ui?.followDate ?? []) if (!out[k] || out[k] === date) out[k] = next;
      return out;
    });
    setDate(next);
  };
  /** "Save and next": how many were saved in a row, the last animal's name, and what to check about it. */
  const [run, setRun] = useState<{ count: number; last: string; warnings: ValidationIssue[] }>();
  const [round, setRound] = useState(0);
  const labels = useLabels();

  // A module's subject comes first: its records are keyed by the entry's first subject (a product's lots).
  const currentSubjects: SubjectRef[] = [
    ...moduleSubjectRefs,
    ...(eitherKind
      ? subjectKind === 'group'
        ? groupId ? [{ kind: 'group', id: groupId }] : []
        : animalIds.map((id) => ({ kind: 'animal', id }))
      : [...animalIds.map((id) => ({ kind: 'animal', id })), ...(groupId ? [{ kind: 'group', id: groupId }] : [])]),
  ];
  // Warned before saving, with the validator's own rule (milk of an animal under withdrawal).
  const liveWarnings =
    registry && info && !correcting
      ? stateCheckIssues({ type, occurred_at: occurredAtFor(date), subjects: currentSubjects, payload: values as Record<string, unknown> }, registry, {
          getAnimal: (id) => projection?.subjects.get(id),
          getGroupMembers: (id) => groupMembers(projection, id),
        }).warnings
      : [];
  const liveAnimals = liveWarnings.map((w) => {
    const a = w.params?.['animal'] ? projection?.subjects.get(w.params['animal']) : undefined;
    return a?.kind === 'animal' ? animalTitle(a, registry) : '';
  });

  /** A contact (or a product from stock) picked: its name goes into the `nameTo` field, unless something else was typed there. */
  const partyName = (id: FormValue) => {
    // A product from stock: the value is the whole product_ref.
    if (id && typeof id === 'object' && !Array.isArray(id)) {
      const item = moduleKind(modules, 'item');
      const itemId = id['item_id'];
      return item && typeof itemId === 'string' ? (moduleSubject(projection, item, itemId)?.label ?? '') : '';
    }
    // The store's latest state: a contact just created in a "New" dialog isn't in this render's yet.
    const p = typeof id === 'string' && id ? store.getSnapshot().projection?.subjects.get(id) : undefined;
    return p?.kind === 'party' ? p.name : '';
  };
  const withName = (nameTo: string | undefined, prev: FormValues, name: string, v: FormValue): FormValues => {
    const next = { ...prev, [name]: v };
    const typed = typeof prev[nameTo ?? ''] === 'string' ? (prev[nameTo ?? ''] as string) : '';
    // A name prefilled from the last entry wasn't typed here: a product picked replaces it too.
    const wasPrefilled = !!prefilled && !prefillDropped && typed === prefilled.values[nameTo ?? ''];
    if (nameTo && (!typed.trim() || typed === partyName(prev[name]) || wasPrefilled) && partyName(v)) next[nameTo] = partyName(v);
    return next;
  };

  if (!info) return <Notice tone="error">{t('notFound.title')}</Notice>;

  // A product taken from stock gives the quantity and its unit: the dose per animal is worked out from them, not typed again.
  const stockProduct = typeof values['product_ref'] === 'object' && !Array.isArray(values['product_ref']) && !!values['product_ref']?.['item_id'];
  const doseFromStock = stockProduct && fields.some((f) => f.name === 'dose');
  const visibleFields = fields.filter((f) => (!f.ui.subjectKind || f.ui.subjectKind === (eitherKind ? subjectKind : currentSubjects[0]?.kind)) && !(doseFromStock && (f.name === 'dose' || f.name === 'dose_unit')));
  const fieldIssue = (name: string) =>
    errors.find((e) => {
      const rel = payloadPath(e.path);
      return isPayload(e) && (rel === name || rel.startsWith(`${name}/`)) && !inRow(rel, name);
    });
  const fieldError = (name: string) => {
    const issue = fieldIssue(name);
    return issue ? issueText(issue) : undefined;
  };
  const nestedError = (name: string) => (sub: string) => {
    const issue = errors.find((e) => isPayload(e) && payloadPath(e.path) === `${name}/${sub}`);
    return issue ? issueText(issue) : undefined;
  };
  const subjectError = errors.find((e) => e.path === '/subjects');
  const showsOnField = (e: ValidationIssue) => {
    if (e.path === '/subjects') return true;
    if (!isPayload(e)) return false;
    const rel = payloadPath(e.path);
    return visibleFields.some((f) => rel === f.name || rel.startsWith(`${f.name}/`));
  };
  // Whatever no field on screen can show is said in the notice, never just "check the highlighted fields".
  const otherErrors = errors.filter((e) => !showsOnField(e));

  const save = async (next = false) => {
    setConfirming(false);
    setBusy(true);
    try {
      let subjects: SubjectRef[] = currentSubjects;
      const payload = toPayload(daysToDates(values, dayFields, date), info.schema as never);
      // From stock: the dose per animal is the quantity used (all lots) over the animals, in the product's unit.
      const ref = payload['product_ref'] as { item_id?: string; quantity: number; unit: string; more?: { quantity: number }[] } | undefined;
      if (doseFromStock && ref?.item_id && animalIds.length) {
        const used = ref.quantity + (ref.more ?? []).reduce((n, m) => n + m.quantity, 0);
        payload['dose'] = Math.max(0.001, Math.round((used / animalIds.length) * 1000) / 1000);
        payload['dose_unit'] = ref.unit;
      }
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
      if (result.ok) guard.markSaved();
      if (result.ok && next) {
        // Keep the date and the product; empty the animal and what changes from one animal to the next.
        const names = animalIds.map((id) => projection?.subjects.get(id)).map((a) => (a?.kind === 'animal' ? animalTitle(a, registry) : ''));
        // A delivery of several products: the product just saved is named, then the picker is emptied.
        for (const { kind, mk } of moduleKinds) if (mk && moduleIds[kind]) names.push(moduleSubject(projection, mk, moduleIds[kind])?.label ?? '');
        setRun((r) => ({ count: (r?.count ?? 0) + 1, last: names.filter(Boolean).join(', '), warnings: result.warnings }));
        setAnimalIds([]);
        setModuleIds((m) => Object.fromEntries(Object.keys(m).map((k) => [k, ''])));
        setValues((v) => Object.fromEntries(Object.entries(v).filter(([k]) => !ui?.clearOnNext?.includes(k))));
        setFiles([]);
        setErrors([]);
        setRound((n) => n + 1);
      } else if (result.ok) onDone(result);
      else setErrors(result.reason === 'forbidden' ? [{ code: 'forbidden', message: t('errors.forbidden') }] : result.errors.map((x) => ({ ...x, path: x.path })));
    } finally {
      setBusy(false);
    }
  };

  /** An exit takes animals out of the herd and the register: confirm it in plain words first. */
  const submit = (e: FormEvent, next = false) => {
    e.preventDefault();
    // A form in a dialog (a new prescription) is portalled, but React still bubbles its submit to the form below.
    e.stopPropagation();
    if (type === 'core.exit' && !correcting && typeof values['cause'] === 'string' && values['cause']) setConfirming(true);
    else void save(next);
  };
  // "Save and next" for a run of single animals (weighing the kids one by one).
  // A delivery of several products: next is the next product, not the next animal.
  const nextProduct = !!ui?.nextSubject && !fixedSubjects && !ui?.newSubject && moduleKinds.some((k) => k.mk);
  const offerNext = !correcting && type !== 'core.exit' && !inDialog && (singleAnimal || nextProduct);

  return (
    <form onSubmit={submit} className="space-y-5" noValidate {...guard.formProps}>
      {prefilled && !prefillDropped ? <Notice>{t('record.prefilled', { date: labels.date(prefilled.at), product: prefilled.product })}</Notice> : null}
      {run ? <Notice tone="success">{t(nextProduct ? 'record.savedRunProduct' : 'record.savedRun', { what: labels.eventType(type), name: run.last, count: run.count })}</Notice> : null}
      {run?.warnings.length ? <Notice tone="warning">{t('record.warnings', { list: run.warnings.map(warningText).join(' ') })}</Notice> : null}
      {errors.length ? <Notice tone="error" reveal={errors}>{otherErrors.length ? otherErrors.map(issueText).join(' ') : t('common.fixErrors')}</Notice> : null}

      <Field label={t('common.date')} htmlFor={`${uid}-date`} required>
        <Input id={`${uid}-date`} type="date" value={date} max={today()} onChange={(e) => changeDate(e.target.value)} required />
      </Field>

      {eitherKind ? (
        <ChoiceButtons
          name="subject-kind"
          legend={t('record.aboutWhat')}
          value={subjectKind}
          onChange={(v) => setSubjectKind(v === 'group' ? 'group' : 'animal')}
          options={[
            { value: 'animal', label: t('record.oneAnimal') },
            { value: 'group', label: t('record.oneGroup') },
          ]}
        />
      ) : null}

      {animalRule && (!eitherKind || subjectKind === 'animal') ? (
        singleAnimal ? (
          <Field label={t('record.animal')} htmlFor={`${uid}-animal`} required error={subjectError ? issueText(subjectError) : undefined}>
            <AnimalSelect key={round} focusOnMount={round > 0 || !initialAnimals.length} noCreate={inDialog} id={`${uid}-animal`} value={animalIds[0] ?? ''} onChange={(v) => setAnimalIds(v ? [v] : [])} required filter={{ includeExited: !!correcting || type === 'core.movement' }} />
          </Field>
        ) : (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">
              {t('record.animals')}
              {animalRule.min ? ' *' : ''}
            </legend>
            <AnimalMultiSelect noCreate={inDialog} value={animalIds} onChange={setAnimalIds} filter={{ includeExited: !!correcting || type === 'core.movement' }} outToggle={type === 'core.movement'} />
            {subjectError ? <p className="text-sm text-destructive">{issueText(subjectError)}</p> : null}
          </fieldset>
        )
      ) : null}

      {kinds['group'] && !fixedSubjects && (!eitherKind || subjectKind === 'group') ? (
        <Field label={groupRequired ? t('record.group') : t('record.groupOptional')} htmlFor={`${uid}-group`} required={groupRequired}>
          {inDialog ? (
            <GroupSelect id={`${uid}-group`} value={groupId} onChange={setGroupId} required={groupRequired} />
          ) : (
            <WithNewGroup field={t('record.group')} onCreated={setGroupId} picker={<GroupSelect id={`${uid}-group`} value={groupId} onChange={setGroupId} required={groupRequired} />} />
          )}
        </Field>
      ) : null}

      {liveWarnings.length ? (
        <Notice tone="warning">
          {/* The module's "now" wording ("keep this milk out of the tank"), else its warning. */}
          {t(`${liveWarnings[0]?.code ?? ''}_now`, {
            ns: moduleNamespace(liveWarnings[0]?.params?.['moduleId'] ?? ''),
            date: labels.date(liveWarnings[0]?.params?.['date']),
            animals: [...new Set(liveAnimals.filter(Boolean))].join(', '),
            defaultValue: liveWarnings.map(warningText).join(' '),
          })}
        </Notice>
      ) : null}

      {moduleKinds.map(({ kind, mk }) =>
        ui?.newSubject === kind || fixedSubjects || !mk ? null : (
          <Field key={kind} label={labels.module(mk.moduleId, mk.def.name)} htmlFor={`${uid}-${kind}`} required error={subjectError ? issueText(subjectError) : undefined}>
            <NativeSelect id={`${uid}-${kind}`} value={moduleIds[kind] ?? ''} onChange={(e) => setModuleIds((m) => ({ ...m, [kind]: e.target.value }))} required>
              <option value="">{t('common.choose')}</option>
              {moduleSubjects(projection, mk, { keep: moduleIds[kind] }).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
        ),
      )}

      {visibleFields.map((f) => (
        <FieldInput key={f.name} eventType={type} field={f} value={values[f.name]} onChange={(v: FormValue) => setValues((prev) => withName(f.ui.nameTo, prev, f.name, v))} error={fieldError(f.name)} nestedError={nestedError(f.name)} hiddenValues={hidden[f.name]} values={values} eventDate={date} animalIds={animalIds} noCreate={inDialog} moduleSubjectId={moduleSubjectRefs[0]?.id} unit={subjectUnit} />
      ))}

      {correcting ? (
        <Field label={t('record.correctReason')} htmlFor={`${uid}-reason`} required>
          <ReasonChips onPick={setReason} />
          <Textarea id={`${uid}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} required rows={2} />
        </Field>
      ) : (
        <AttachmentInput files={files} onChange={setFiles} />
      )}

      <FormActions sticky={!inDialog}>
        <Button type="submit" size="lg" disabled={busy || (!!correcting && !reason.trim())}>
          {t('common.save')}
        </Button>
        {offerNext ? (
          <Button type="button" variant="outline" disabled={busy} onClick={(e) => submit(e, true)}>
            {t(nextProduct ? 'record.saveAndNextProduct' : 'record.saveAndNext')}
          </Button>
        ) : null}
      </FormActions>

      {guard.dialog}
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('record.confirmExitTitle')}</DialogTitle>
            <DialogDescription>
              {t('record.confirmExit', { count: animalIds.length, cause: labels.enumValue('cause', String(values['cause'] ?? '')), date: labels.date(date) })}
            </DialogDescription>
            <p className="text-base font-medium">
              {animalIds.slice(0, 6).map((id) => {
                const s = projection?.subjects.get(id);
                return s?.kind === 'animal' ? animalTitle(s, registry) : '';
              }).filter(Boolean).join(', ')}
              {animalIds.length > 6 ? ` ${t('record.andMore', { count: animalIds.length - 6 })}` : ''}
            </p>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setConfirming(false)}>
              {t('common.back')}
            </Button>
            <Button type="button" variant="destructive" onClick={() => void save()}>
              {t('record.confirmExitButton', { cause: labels.enumValue('cause', String(values['cause'] ?? '')) })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </form>
  );
}
