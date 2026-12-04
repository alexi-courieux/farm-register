// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * One kidding or calving: the parents first (they give the newborns' species and breed), then
 * the day, then one row per newborn (twins and triplets are common in goats).
 */
import { duplicateBirthWarnings, uuidv7, type ValidationIssue } from '@farm-register/core';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import { ChoiceButtons, Field, FormActions, NativeSelect, Notice } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useEventsById, useFarm, useFarmStore } from '@/data/farm-context';
import type { AppendResult } from '@/data/farm-store';
import { occurredAtFor, today } from '@/data/time';
import { moduleNamespace } from '@/i18n/modules';
import { useLabels } from '@/lib/labels';
import { useWarningText } from '@/shell/Flash';
import { useIssueText } from '@/shell/forms/EventForm';
import { AnimalSelect } from '@/shell/forms/pickers';
import { useUnsavedGuard } from '@/shell/forms/unsaved-guard';
import { suggestedBreed } from '../animals/registration';

interface Row {
  sex: string;
  weight: string;
  name: string;
  breed: string;
  /** The breed came from the parents: it follows them until picked by hand. */
  breedAuto: boolean;
  stillborn: boolean;
}
const emptyRow = (breed = ''): Row => ({ sex: '', weight: '', name: '', breed, breedAuto: true, stillborn: false });

export function BirthForm({ damId = '', onDone }: { damId?: string; onDone: (r: Extract<AppendResult, { ok: true }>) => void }) {
  const { t } = useTranslation();
  const store = useFarmStore();
  const { projection, registry } = useFarm();
  const labels = useLabels();
  const issueText = useIssueText();
  const breedOf = (id: string) => {
    const s = projection?.subjects.get(id);
    return s?.kind === 'animal' ? s.breed : undefined;
  };
  const breedFor = (motherId: string, sireId: string) => {
    const d = projection?.subjects.get(motherId);
    const breeds = registry?.species.find((s) => s.id === (d?.kind === 'animal' ? d.species : undefined))?.breeds ?? [];
    return suggestedBreed(breedOf(motherId), breedOf(sireId), breeds) ?? '';
  };
  const [date, setDate] = useState(today());
  const [dam, setDam] = useState(damId);
  const [sire, setSire] = useState('');
  const [ease, setEase] = useState('');
  const [rows, setRows] = useState<Row[]>(() => [emptyRow(breedFor(damId, ''))]);
  const [errors, setErrors] = useState<ValidationIssue[]>([]);
  const [busy, setBusy] = useState(false);
  const guard = useUnsavedGuard();
  const warningText = useWarningText();
  // The same kidding entered twice? Said before saving (a late newborn is added to the birth instead).
  const byId = useEventsById();
  const duplicate = dam ? duplicateBirthWarnings({ id: '', type: 'core.birth', occurred_at: occurredAtFor(date), payload: { dam_id: dam } }, { getAnimal: (id) => projection?.subjects.get(id), getEvent: (id) => byId.get(id) }) : [];

  const damState = projection?.subjects.get(dam);
  const species = damState?.kind === 'animal' ? damState.species : undefined;
  const speciesDef = registry?.species.find((s) => s.id === species);
  /** "Kid 1" for goats, "Calf 1" for cattle, "Newborn 1" otherwise. */
  const newbornLabel = (n: number) =>
    speciesDef?.newborn ? t(speciesDef.newborn, { ns: moduleNamespace(speciesDef.moduleId), n, defaultValue: t('record.newborn', { n }) }) : t('record.newborn', { n });
  const update = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  /** The mother's breed, or crossbred with a father of another breed; a breed picked by hand is kept. */
  const pickParents = (patch: { dam?: string; sire?: string }) => {
    const nextDam = patch.dam ?? dam;
    const nextSire = patch.sire ?? sire;
    if (patch.dam !== undefined) setDam(patch.dam);
    if (patch.sire !== undefined) setSire(patch.sire);
    const breed = breedFor(nextDam, nextSire);
    const next = projection?.subjects.get(nextDam);
    // Another species: breeds picked by hand don't apply any more.
    const otherSpecies = next?.kind === 'animal' && next.species !== species;
    setRows((rs) => rs.map((r) => (r.breedAuto || otherSpecies ? { ...r, breed, breedAuto: true } : r)));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // Said in words, like every other form, instead of a Save button that stays grey.
    if (!dam) return setErrors([{ code: 'dam_required', message: t('record.damRequired'), path: '/dam_id' }]);
    setBusy(true);
    const offspring = rows.map((r) => ({
      id: uuidv7(),
      sex: r.sex || 'unknown',
      ...(r.weight ? { weight_kg: Number(r.weight.replace(',', '.')) } : {}),
      ...(r.name.trim() ? { name: r.name.trim() } : {}),
      ...(r.breed ? { breed: r.breed } : {}),
      ...(r.stillborn ? { stillborn: true } : {}),
    }));
    const result = await store.appendEvents([
      {
        type: 'core.birth',
        occurred_at: occurredAtFor(date),
        subjects: [{ kind: 'animal', id: dam }, ...offspring.map((o) => ({ kind: 'animal', id: o.id }))],
        payload: { dam_id: dam, ...(sire ? { sire_id: sire } : {}), ...(ease ? { ease } : {}), offspring },
      },
    ]);
    setBusy(false);
    if (result.ok) {
      guard.markSaved();
      onDone(result);
    }
    else setErrors(result.reason === 'forbidden' ? [{ code: 'forbidden', message: '' }] : result.errors);
  };

  return (
    <form onSubmit={submit} className="space-y-5" noValidate {...guard.formProps}>
      {guard.dialog}
      {errors.length ? <Notice tone="error" reveal={errors}>{errors.map(issueText).join(' ')}</Notice> : null}
      {duplicate.length ? <Notice tone="warning">{duplicate.map(warningText).join(' ')}</Notice> : null}
      <Field label={t('record.dam')} htmlFor="birth-dam" required error={!dam && errors.length ? t('record.damRequired') : undefined}>
        <AnimalSelect id="birth-dam" value={dam} onChange={(v) => pickParents({ dam: v })} filter={{ sex: 'female' }} required />
      </Field>
      <Field label={labels.field('core.birth', 'sire_id')} htmlFor="birth-sire">
        <AnimalSelect id="birth-sire" value={sire} onChange={(v) => pickParents({ sire: v })} filter={{ sex: 'male', species, includeExited: true }} />
      </Field>
      <Field label={t('common.date')} htmlFor="birth-date" required>
        <Input id="birth-date" type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
      </Field>
      <Field label={labels.field('core.birth', 'ease')} htmlFor="birth-ease">
        <NativeSelect id="birth-ease" value={ease} onChange={(e) => setEase(e.target.value)}>
          <option value="">{t('common.choose')}</option>
          {['unassisted', 'assisted', 'difficult', 'caesarean'].map((v) => (
            <option key={v} value={v}>
              {labels.enumValue('ease', v)}
            </option>
          ))}
        </NativeSelect>
      </Field>

      {rows.map((r, i) => (
        <fieldset key={i} className="space-y-3 rounded-xl border bg-card p-3">
          <legend className="px-1 text-sm font-semibold">{newbornLabel(i + 1)}</legend>
          <ChoiceButtons
            legend={labels.field('core.birth', 'sex')}
            name={`kid-${i}-sex`}
            options={['female', 'male', 'unknown'].map((v) => ({ value: v, label: labels.enumValue('sex', v) }))}
            value={r.sex}
            onChange={(v) => update(i, { sex: v })}
          />
          <Field label={labels.field('core.birth', 'weight_kg')} htmlFor={`kid-${i}-weight`}>
            <Input id={`kid-${i}-weight`} inputMode="decimal" value={r.weight} onChange={(e) => update(i, { weight: e.target.value })} />
          </Field>
          <Field label={labels.field('core.birth', 'breed')} htmlFor={`kid-${i}-breed`}>
            <NativeSelect id={`kid-${i}-breed`} value={r.breed} onChange={(e) => update(i, { breed: e.target.value, breedAuto: !e.target.value })} disabled={!speciesDef?.breeds.length}>
              <option value="">{t('common.choose')}</option>
              {(speciesDef?.breeds ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {labels.breed(species ?? '', b.id)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label={labels.field('core.birth', 'name')} htmlFor={`kid-${i}-name`} help={t('record.newbornNameHelp')}>
            <Input id={`kid-${i}-name`} value={r.name} onChange={(e) => update(i, { name: e.target.value })} />
          </Field>
          <label className="flex min-h-11 items-center gap-3">
            <input type="checkbox" className="size-5 accent-primary" checked={r.stillborn} onChange={(e) => update(i, { stillborn: e.target.checked })} />
            {labels.field('core.birth', 'stillborn')}
          </label>
          {rows.length > 1 ? (
            <Button type="button" variant="ghost" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
              {t('common.remove')}
            </Button>
          ) : null}
        </fieldset>
      ))}
      <Button type="button" variant="outline" onClick={() => setRows([...rows, emptyRow(breedFor(dam, sire))])}>
        <Plus aria-hidden="true" />
        {t('record.addOffspring')}
      </Button>
      <FormActions>
        <Button type="submit" size="lg" disabled={busy}>
          {t('common.save')}
        </Button>
      </FormActions>
    </form>
  );
}
