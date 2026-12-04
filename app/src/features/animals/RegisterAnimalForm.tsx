// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Register an animal already on the farm or bought in: registration + its official IDs, in one
 * atomic save. On its own page, and in the "New" dialog of an animal picker.
 */
import { normalizeIdentifier, uuidv7, type AnimalState, type ValidationIssue } from '@farm-register/core';
import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { ChoiceButtons, Field, FormActions, NativeSelect, Notice } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useFarm, useFarmStore } from '@/data/farm-context';
import type { EventDraft } from '@/data/farm-store';
import { occurredAtFor, toLocalIso } from '@/data/time';
import { useLabels } from '@/lib/labels';
import { useIssueText } from '@/shell/forms/EventForm';
import { AnimalSelect } from '@/shell/forms/pickers';
import { useUnsavedGuard } from '@/shell/forms/unsaved-guard';
import { registrationDrafts, suggestedBreed } from './registration';

export interface RegisterAnimalInitial {
  national?: string;
  eid?: string;
  sex?: string;
  species?: string;
}

export function RegisterAnimalForm({ initial = {}, inDialog = false, onSaved }: { initial?: RegisterAnimalInitial; inDialog?: boolean; onSaved: (id: string, name: string) => void }) {
  const { t } = useTranslation();
  const store = useFarmStore();
  // Unique per form: in a dialog, the form sits over another one.
  const uid = useId();
  const { registry, projection, events } = useFarm();
  const labels = useLabels();
  const issueText = useIssueText();
  const guard = useUnsavedGuard(!inDialog);
  const species = registry?.species ?? [];
  const [form, setForm] = useState({ species: initial.species ?? (species.length === 1 ? (species[0]?.id ?? '') : ''), sex: initial.sex ?? '', birth_date: '', breed: '', name: '', national: initial.national ?? '', eid: initial.eid ?? '', origin: 'initial_inventory', dam: '', sire: '' });
  const [errors, setErrors] = useState<ValidationIssue[]>([]);
  const [saved, setSaved] = useState<string>();
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const breeds = species.find((s) => s.id === form.species)?.breeds ?? [];
  // With a mother and a birth date, it's recorded as her birth: born on the farm (registration.ts).
  const bornHere = !!form.dam && !!form.birth_date;
  const animalById = (id: string) => {
    const s = id ? projection?.subjects.get(id) : undefined;
    return s?.kind === 'animal' ? s : undefined;
  };
  /** The breed last filled in from the parents: replaced when they change, unlike one picked by hand. */
  const [autoBreed, setAutoBreed] = useState('');
  /**
   * The parents come first: the young takes their species, and its mother's breed, or
   * "crossbred" when the father is of another breed. Still editable.
   */
  const pickParents = (patch: { dam?: string; sire?: string }) => {
    const next = { ...form, ...patch };
    const mother = animalById(next.dam);
    const father = animalById(next.sire);
    const speciesId = form.species || mother?.species || father?.species || '';
    const suggestion = suggestedBreed(mother?.breed, father?.breed, species.find((s) => s.id === speciesId)?.breeds ?? []) ?? '';
    const breedIsAuto = !form.breed || form.breed === autoBreed;
    set({ ...patch, species: speciesId, ...(breedIsAuto ? { breed: suggestion } : {}) });
    if (breedIsAuto) setAutoBreed(suggestion);
  };

  const save = async (another: boolean) => {
    setBusy(true);
    const id = uuidv7();
    const at = toLocalIso(new Date());
    const subjects = [{ kind: 'animal', id }];
    const plan = registrationDrafts(form, id, events, at, form.birth_date ? occurredAtFor(form.birth_date) : at, t('animals.joinedBirthReason'));
    if (!plan.ok) {
      setBusy(false);
      setErrors([{ code: plan.code, message: '', path: '/payload/sire_id' }]);
      return;
    }
    const drafts: EventDraft[] = [...plan.drafts];
    if (form.national.trim()) drafts.push({ type: 'core.identification', occurred_at: at, subjects, payload: { scheme: 'national_id', value: normalizeIdentifier(form.national), carrier: 'ear_tag', reason: 'initial' } });
    if (form.eid.trim()) drafts.push({ type: 'core.identification', occurred_at: at, subjects, payload: { scheme: 'eid', value: normalizeIdentifier(form.eid), reason: 'initial' } });

    const result = await store.appendEvents(drafts);
    setBusy(false);
    if (!result.ok) {
      // A birth holds the animal's fields under its offspring: point them back at the form.
      setErrors(result.reason === 'forbidden' ? [{ code: 'forbidden', message: '' }] : result.errors.map((x) => (x.path?.startsWith(plan.fieldPath) ? { ...x, path: `/payload/${x.path.slice(plan.fieldPath.length)}` } : x)));
      return;
    }
    setErrors([]);
    guard.markSaved();
    if (another) {
      setSaved(form.name.trim() || normalizeIdentifier(form.national) || t('common.saved'));
      set({ sex: '', birth_date: '', name: '', national: '', eid: '', dam: '', sire: '' });
    } else onSaved(id, form.name.trim() || normalizeIdentifier(form.national) || normalizeIdentifier(form.eid));
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    // In a dialog over an event form: the dialog is portalled, but React still bubbles the submit to the outer form.
    e.stopPropagation();
    void save(false);
  };
  const fieldError = (field: string) => {
    const issue = errors.find((e) => e.path === `/payload/${field}`);
    return issue ? issueText(issue) : undefined;
  };
  const idError = errors.find((e) => e.code === 'invalid_identifier');
  const typedId = normalizeIdentifier(form.national);
  const existing =
    typedId.length >= 6
      ? [...(projection?.subjects.values() ?? [])].find((s): s is AnimalState => s.kind === 'animal' && s.identifiers.some((i) => !i.replaced_at && normalizeIdentifier(i.value) === typedId))
      : undefined;

  return (
    <>
      {guard.dialog}
      <form onSubmit={onSubmit} className="max-w-xl space-y-5" noValidate {...guard.formProps}>
        {saved ? <Notice tone="success">{t('animals.savedNamed', { name: saved })}</Notice> : null}
        {errors.length ? <Notice tone="error">{t('common.fixErrors')}</Notice> : null}

        {/* Parents first: they fill in the species and the breed below. */}
        <Field label={t('animals.dam')} htmlFor={`${uid}-dam`}>
          <AnimalSelect noCreate={inDialog} id={`${uid}-dam`} value={form.dam} onChange={(dam) => pickParents({ dam })} filter={{ sex: 'female', species: form.species || undefined, includeExited: true }} />
        </Field>
        <Field label={t('animals.sire')} htmlFor={`${uid}-sire`} error={fieldError('sire_id')}>
          <AnimalSelect noCreate={inDialog} id={`${uid}-sire`} value={form.sire} onChange={(sire) => pickParents({ sire })} filter={{ sex: 'male', species: form.species || undefined, includeExited: true }} />
        </Field>
        <Field label={labels.field('core.subject_registered', 'species')} htmlFor={`${uid}-species`} required error={fieldError('species')}>
          <NativeSelect id={`${uid}-species`} value={form.species} onChange={(e) => set({ species: e.target.value, breed: '' })}>
            <option value="">{t('common.choose')}</option>
            {species.map((s) => (
              <option key={s.id} value={s.id}>
                {labels.species(s.id)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={t('animals.nationalId')} htmlFor={`${uid}-national`} help={t('animals.nationalIdHelp')} error={idError ? issueText(idError) : undefined}>
          <Input id={`${uid}-national`} value={form.national} autoCapitalize="characters" onChange={(e) => set({ national: e.target.value })} />
        </Field>
        {existing ? (
          <Notice tone="warning">
            <p>{existing.status === 'exited' ? t('animals.idBelongsToExited', { name: existing.name ?? typedId }) : t('animals.idBelongsTo', { name: existing.name ?? typedId })}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {existing.status === 'exited' ? (
                <Button asChild>
                  <Link onClick={guard.markSaved} to={`/record?type=core.movement&animal=${existing.id}&direction=in`}>{t('animals.bringBackNamed', { name: existing.name ?? typedId })}</Link>
                </Button>
              ) : null}
              <Button asChild variant="outline">
                <Link onClick={guard.markSaved} to={`/animals/${existing.id}`}>{t('animals.openNamed', { name: existing.name ?? typedId })}</Link>
              </Button>
            </div>
          </Notice>
        ) : null}
        <ChoiceButtons
          legend={labels.field('core.subject_registered', 'sex')}
          options={['female', 'male'].map((v) => ({ value: v, label: labels.enumValue('sex', v) }))}
          value={form.sex}
          onChange={(v) => set({ sex: v })}
          required
          error={fieldError('sex')}
        />
        <Field label={labels.field('core.subject_registered', 'birth_date')} htmlFor={`${uid}-birth`}>
          <Input id={`${uid}-birth`} type="date" value={form.birth_date} onChange={(e) => set({ birth_date: e.target.value })} />
        </Field>
        <Field label={labels.field('core.subject_registered', 'breed')} htmlFor={`${uid}-breed`}>
          <NativeSelect id={`${uid}-breed`} value={form.breed} onChange={(e) => set({ breed: e.target.value })} disabled={!breeds.length}>
            <option value="">{t('common.choose')}</option>
            {breeds.map((b) => (
              <option key={b.id} value={b.id}>
                {labels.breed(form.species, b.id)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={labels.field('core.subject_registered', 'name')} htmlFor={`${uid}-name`}>
          <Input id={`${uid}-name`} value={form.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label={labels.field('core.subject_registered', 'origin')} htmlFor={`${uid}-origin`} help={bornHere ? t('animals.originFromBirth') : undefined}>
          <NativeSelect id={`${uid}-origin`} value={bornHere ? 'born_on_farm' : form.origin} onChange={(e) => set({ origin: e.target.value })} disabled={bornHere}>
            {['initial_inventory', 'purchased', 'born_on_farm', 'other'].map((v) => (
              <option key={v} value={v}>
                {labels.enumValue('origin', v)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label={t('animals.eid')} htmlFor={`${uid}-eid`}>
          <Input id={`${uid}-eid`} inputMode="numeric" value={form.eid} onChange={(e) => set({ eid: e.target.value })} />
        </Field>

        <FormActions sticky={!inDialog}>
          <Button type="submit" size="lg" disabled={busy}>
            {t('common.save')}
          </Button>
          {inDialog ? null : (
            <Button type="button" variant="outline" disabled={busy} onClick={() => void save(true)}>
              {t('animals.saveAndAnother')}
            </Button>
          )}
        </FormActions>
      </form>
    </>
  );
}
