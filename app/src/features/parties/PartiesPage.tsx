// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Contacts: buyers, sellers, transporters, vets, slaughterhouses, rendering services, suppliers. */
import { uuidv7, type PartyState, type ValidationIssue } from '@farm-register/core';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ActionFeedback, useAction } from '@/components/ActionFeedback';
import { Field, Notice, PageHeader } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCan, useFarmStore } from '@/data/farm-context';
import { toLocalIso } from '@/data/time';
import { useLabels } from '@/lib/labels';
import { useIssueText } from '@/shell/forms/EventForm';
import { useParties } from '@/shell/forms/pickers';

const ROLES = ['buyer', 'seller', 'transporter', 'vet', 'slaughterhouse', 'rendering', 'supplier', 'other'];
const empty = { name: '', roles: [] as string[], holding_number: '', phone: '', email: '', line1: '', postal_code: '', city: '' };

export function PartiesPage() {
  const { t } = useTranslation();
  const store = useFarmStore();
  const labels = useLabels();
  const can = useCan();
  const issueText = useIssueText();
  const parties = useParties();
  const [form, setForm] = useState(empty);
  const [errors, setErrors] = useState<ValidationIssue[]>([]);
  const added = useAction();
  const set = (patch: Partial<typeof empty>) => {
    setForm((f) => ({ ...f, ...patch }));
    added.reset();
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    const address = Object.fromEntries(Object.entries({ line1: form.line1, postal_code: form.postal_code, city: form.city }).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()]));
    const payload = {
      name: form.name.trim(),
      roles: form.roles,
      ...Object.fromEntries(Object.entries({ holding_number: form.holding_number, phone: form.phone, email: form.email }).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()])),
      ...(Object.keys(address).length ? { address } : {}),
    };
    const result = await store.appendEvents([{ type: 'core.party_registered', occurred_at: toLocalIso(new Date()), subjects: [{ kind: 'party', id: uuidv7() }], payload }]);
    if (result.ok) {
      setForm(empty);
      setErrors([]);
      added.done(t('parties.added', { name: payload.name }));
    } else setErrors(result.errors.length ? result.errors : [{ code: 'forbidden', message: '' }]);
  };

  const fieldError = (name: string) => {
    const issue = errors.find((x) => x.path?.startsWith(`/payload/${name}`));
    return issue ? issueText(issue) : undefined;
  };

  return (
    <section className="space-y-6">
      <PageHeader title={t('parties.title')} />
      {can('register.write') ? (
        <details className="rounded-lg border p-4" open={parties.length === 0}>
          <summary className="min-h-11 cursor-pointer text-lg font-semibold">{t('parties.create')}</summary>
          <form onSubmit={create} className="mt-3 max-w-xl space-y-4" noValidate>
            {errors.length ? <Notice tone="error">{t('common.fixErrors')}</Notice> : null}
            <Field label={t('parties.name')} htmlFor="party-name" required error={fieldError('name')}>
              <Input id="party-name" value={form.name} onChange={(e) => set({ name: e.target.value })} className="h-11 text-base" />
            </Field>
            <fieldset>
              <legend className="mb-1 text-sm font-medium">{t('parties.roles')} *</legend>
              <div className="grid grid-cols-2 gap-x-4">
                {ROLES.map((r) => (
                  <label key={r} className="flex min-h-11 items-center gap-3">
                    <input type="checkbox" className="size-5 accent-primary" checked={form.roles.includes(r)} onChange={(e) => set({ roles: e.target.checked ? [...form.roles, r] : form.roles.filter((x) => x !== r) })} />
                    {labels.enumValue('roles', r)}
                  </label>
                ))}
              </div>
              {fieldError('roles') ? <p className="text-sm text-destructive">{fieldError('roles')}</p> : null}
            </fieldset>
            <Field label={labels.field('core.party_registered', 'holding_number')} htmlFor="party-holding">
              <Input id="party-holding" value={form.holding_number} onChange={(e) => set({ holding_number: e.target.value })} className="h-11 text-base" />
            </Field>
            <Field label={t('parties.phone')} htmlFor="party-phone">
              <Input id="party-phone" type="tel" value={form.phone} onChange={(e) => set({ phone: e.target.value })} className="h-11 text-base" />
            </Field>
            <Field label={t('parties.email')} htmlFor="party-email" error={fieldError('email')}>
              <Input id="party-email" type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} className="h-11 text-base" />
            </Field>
            <Field label={t('parties.line1')} htmlFor="party-line1">
              <Input id="party-line1" value={form.line1} onChange={(e) => set({ line1: e.target.value })} className="h-11 text-base" />
            </Field>
            <div className="grid grid-cols-3 gap-2">
              <Field label={t('parties.postalCode')} htmlFor="party-postal">
                <Input id="party-postal" inputMode="numeric" value={form.postal_code} onChange={(e) => set({ postal_code: e.target.value })} className="h-11 text-base" />
              </Field>
              <div className="col-span-2">
                <Field label={t('parties.city')} htmlFor="party-city">
                  <Input id="party-city" value={form.city} onChange={(e) => set({ city: e.target.value })} className="h-11 text-base" />
                </Field>
              </div>
            </div>
            <Button type="submit" size="lg" className="h-12 text-base" disabled={!form.name.trim() || !form.roles.length}>
              {t('common.save')}
            </Button>
          </form>
        </details>
      ) : null}
      {/* Outside the form: it folds away once there is a first contact. */}
      <ActionFeedback action={added} className="-mt-4" />

      {parties.length === 0 ? <p className="rounded-lg border border-dashed p-8 text-center text-muted-foreground">{t('parties.empty')}</p> : null}
      <ul className="divide-y rounded-md border">
        {parties.map((p: PartyState) => (
          <li key={p.id} className="px-4 py-3">
            <span className="block font-semibold">{p.name}</span>
            <span className="block text-sm text-muted-foreground">
              {[p.roles.map((r) => labels.enumValue('roles', r)).join(', '), p.holding_number, p.phone, p.address?.['city']].filter(Boolean).join(' · ')}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
