// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Contacts: buyers, sellers, transporters, vets, slaughterhouses, rendering services, suppliers. */
import type { PartyState } from '@farm-register/core';
import { useTranslation } from 'react-i18next';
import { ActionFeedback, useAction } from '@/components/ActionFeedback';
import { PageHeader } from '@/components/form';
import { useCan } from '@/data/farm-context';
import { useLabels } from '@/lib/labels';
import { useParties } from '@/shell/forms/pickers';
import { PartyForm } from './PartyForm';

export function PartiesPage() {
  const { t } = useTranslation();
  const labels = useLabels();
  const can = useCan();
  const parties = useParties();
  const added = useAction();

  return (
    <section className="space-y-6">
      <PageHeader title={t('parties.title')} />
      {can('register.write') ? (
        <details className="rounded-xl border bg-card p-4" open={parties.length === 0}>
          <summary className="min-h-11 cursor-pointer text-lg font-semibold">{t('parties.create')}</summary>
          <div className="mt-3">
            <PartyForm onSaved={(_, name) => added.done(t('parties.added', { name }))} onChange={() => added.reset()} />
          </div>
        </details>
      ) : null}
      {/* Outside the form: it folds away once there is a first contact. */}
      <ActionFeedback action={added} className="-mt-4" />

      {parties.length === 0 ? <p className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">{t('parties.empty')}</p> : null}
      <ul className="divide-y rounded-xl border bg-card">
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
