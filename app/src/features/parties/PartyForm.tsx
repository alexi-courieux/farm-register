// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** The "Add a contact" form, on the Contacts page and in the "New" dialog of a contact picker. */
import { uuidv7, type ValidationIssue } from '@farm-register/core';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Field, FormActions, Notice } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useFarmStore } from '@/data/farm-context';
import { toLocalIso } from '@/data/time';
import { useLabels } from '@/lib/labels';
import { useIssueText } from '@/shell/forms/EventForm';

export const PARTY_ROLES = ['buyer', 'seller', 'transporter', 'vet', 'slaughterhouse', 'rendering', 'supplier', 'other'];
const empty = { name: '', roles: [] as string[], holding_number: '', phone: '', email: '', line1: '', postal_code: '', city: '' };

export function PartyForm({ initialRoles = [], onSaved, onChange, idPrefix = 'party', compact = false }: { initialRoles?: readonly string[]; onSaved: (id: string, name: string) => void; onChange?: () => void; idPrefix?: string; compact?: boolean }) {
  const { t } = useTranslation();
  const store = useFarmStore();
  const labels = useLabels();
  const issueText = useIssueText();
  const [start] = useState(() => ({ ...empty, roles: [...initialRoles] }));
  const [form, setForm] = useState(start);
  const [errors, setErrors] = useState<ValidationIssue[]>([]);
  const set = (patch: Partial<typeof empty>) => {
    setForm((f) => ({ ...f, ...patch }));
    onChange?.();
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    // In a dialog over an event form: the dialog is portalled, but React still bubbles the submit to the outer form.
    e.stopPropagation();
    const address = Object.fromEntries(Object.entries({ line1: form.line1, postal_code: form.postal_code, city: form.city }).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()]));
    const payload = {
      name: form.name.trim(),
      roles: form.roles,
      ...Object.fromEntries(Object.entries({ holding_number: form.holding_number, phone: form.phone, email: form.email }).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()])),
      ...(Object.keys(address).length ? { address } : {}),
    };
    const id = uuidv7();
    const result = await store.appendEvents([{ type: 'core.party_registered', occurred_at: toLocalIso(new Date()), subjects: [{ kind: 'party', id }], payload }]);
    if (result.ok) {
      setForm(start);
      setErrors([]);
      onSaved(id, payload.name);
    } else setErrors(result.errors.length ? result.errors : [{ code: 'forbidden', message: '' }]);
  };

  const fieldError = (name: string) => {
    const issue = errors.find((x) => x.path?.startsWith(`/payload/${name}`));
    return issue ? issueText(issue) : undefined;
  };
  const p = idPrefix;

  const details = (
    <>
      <Field label={labels.field('core.party_registered', 'holding_number')} htmlFor={`${p}-holding`}>
        <Input id={`${p}-holding`} value={form.holding_number} onChange={(e) => set({ holding_number: e.target.value })} />
      </Field>
      <Field label={t('parties.phone')} htmlFor={`${p}-phone`}>
        <Input id={`${p}-phone`} type="tel" value={form.phone} onChange={(e) => set({ phone: e.target.value })} />
      </Field>
      <Field label={t('parties.email')} htmlFor={`${p}-email`} error={fieldError('email')}>
        <Input id={`${p}-email`} type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} />
      </Field>
      <Field label={t('parties.line1')} htmlFor={`${p}-line1`}>
        <Input id={`${p}-line1`} value={form.line1} onChange={(e) => set({ line1: e.target.value })} />
      </Field>
      <div className="grid grid-cols-[minmax(6rem,1fr)_2fr] gap-2">
        <Field label={t('parties.postalCode')} htmlFor={`${p}-postal`}>
          <Input id={`${p}-postal`} inputMode="numeric" value={form.postal_code} onChange={(e) => set({ postal_code: e.target.value })} />
        </Field>
        <Field label={t('parties.city')} htmlFor={`${p}-city`}>
          <Input id={`${p}-city`} value={form.city} onChange={(e) => set({ city: e.target.value })} />
        </Field>
      </div>
    </>
  );

  return (
    <form onSubmit={create} className="max-w-xl space-y-4" noValidate>
      {errors.length ? <Notice tone="error">{t('common.fixErrors')}</Notice> : null}
      <Field label={t('parties.name')} htmlFor={`${p}-name`} required error={fieldError('name')}>
        <Input id={`${p}-name`} value={form.name} onChange={(e) => set({ name: e.target.value })} />
      </Field>
      <fieldset>
        <legend className="mb-1 text-sm font-medium">{t('parties.roles')} *</legend>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(9rem,1fr))] gap-x-4">
          {PARTY_ROLES.map((r) => (
            <label key={r} className="flex min-h-11 items-center gap-3">
              <input type="checkbox" className="size-5 accent-primary" checked={form.roles.includes(r)} onChange={(e) => set({ roles: e.target.checked ? [...form.roles, r] : form.roles.filter((x) => x !== r) })} />
              {labels.enumValue('roles', r)}
            </label>
          ))}
        </div>
        {fieldError('roles') ? <p className="text-sm text-destructive">{fieldError('roles')}</p> : null}
      </fieldset>
      {/* In a "New" dialog the name and role are enough to go on; the rest can wait (an email with an error stays open). */}
      {compact ? (
        <details className="rounded-xl border p-3" open={!!fieldError('email')}>
          <summary className="min-h-11 cursor-pointer content-center font-medium">{t('parties.moreDetails')}</summary>
          <div className="mt-3 space-y-4">{details}</div>
        </details>
      ) : (
        details
      )}
      <FormActions sticky={false}>
        <Button type="submit" size="lg" disabled={!form.name.trim() || !form.roles.length}>
          {t('common.save')}
        </Button>
      </FormActions>
    </form>
  );
}
