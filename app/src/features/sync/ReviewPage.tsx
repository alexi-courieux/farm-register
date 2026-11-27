// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Entries the server refused (ADR 0010): they stay on this device, out of the register, until
 * someone records them again (as a person allowed to) or dismisses them. Nothing is dropped silently.
 */
import { authorizeEvent } from '@farm-register/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useConfirm } from '@/components/ConfirmDialog';
import { Notice, PageHeader } from '@/components/form';
import { Button } from '@/components/ui/button';
import { useEventsById, useFarm, useFarmStore } from '@/data/farm-context';
import { membershipOf, type RejectedEvent } from '@/data/farm-store';
import { animalTitle } from '@/features/animals/display';
import { useSummary } from '@/features/events/Timeline';
import { useLabels } from '@/lib/labels';

export function ReviewPage() {
  const { t } = useTranslation();
  const [confirm, confirmDialog] = useConfirm();
  const store = useFarmStore();
  const labels = useLabels();
  const { rejected, currentUser, registry, projection } = useFarm();
  const byId = useEventsById();
  const summary = useSummary();
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string }>();

  const subjectsText = (r: RejectedEvent) =>
    r.event.subjects
      .map((s) => {
        const subject = projection?.subjects.get(s.id);
        return subject?.kind === 'animal' ? animalTitle(subject, registry) : '';
      })
      .filter(Boolean)
      .join(', ');

  // An invalid entry would be refused again as it is; only refusals about who recorded it can be taken over.
  const mayRecord = (r: RejectedEvent) => ['missing_scope', 'inactive_membership', 'not_a_member', 'author_mismatch'].includes(r.reason) && !!currentUser && !!registry && authorizeEvent({ ...r.event, occurred_at: r.event.occurred_at }, membershipOf(currentUser), registry, { getEvent: (id) => byId.get(id) }).ok;

  /** The fields the server found wrong, by their labels (its messages are for developers). */
  const issueFields = (r: RejectedEvent) =>
    [...new Set((r.issues ?? []).map((i) => i.path?.split('/').filter(Boolean).at(-1)).filter((f): f is string => !!f && !/^\d+$/.test(f)))]
      .map((f) => labels.field(r.event.type, f))
      .join(', ');

  const recordAgain = async (r: RejectedEvent) => {
    const { type, occurred_at, subjects, payload, attachments } = r.event;
    const result = await store.appendEvents([{ type, occurred_at, subjects, payload, ...(attachments ? { attachments } : {}) }]);
    if (result.ok) {
      await store.dismissRejection(r.event.id);
      setMessage({ tone: 'success', text: t('review.recorded') });
    } else setMessage({ tone: 'error', text: result.reason === 'invalid' ? t('review.stillInvalid') : t('common.notAllowed') });
  };

  return (
    <div className="max-w-2xl space-y-4">
      {confirmDialog}
      <PageHeader title={t('review.title')} />
      <p className="text-muted-foreground">{t('review.intro')}</p>
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      {!rejected.length ? <Notice tone="success">{t('review.empty')}</Notice> : null}
      <ul className="space-y-3">
        {rejected.map((r) => (
          <li key={r.event.id} className="space-y-2 rounded-xl border bg-card p-4">
            <p className="font-medium">
              {labels.eventType(r.event.type)} · {labels.date(r.event.occurred_at)}
            </p>
            {subjectsText(r) ? <p className="text-sm">{subjectsText(r)}</p> : null}
            {summary(r.event) ? <p className="text-sm">{summary(r.event)}</p> : null}
            <p className="text-sm text-muted-foreground">{t('common.by', { name: labels.user(r.event.author) })}</p>
            <Notice tone="warning">
              {t(`review.reasons.${r.reason}`, { defaultValue: t('review.reasons.other', { reason: r.reason }) })}
              {issueFields(r) ? <span className="block text-xs">{t('review.fields', { fields: issueFields(r) })}</span> : null}
            </Notice>
            <div className="flex flex-wrap gap-2">
              {mayRecord(r) ? (
                <Button onClick={() => void recordAgain(r)}>
                  {t('review.recordAgain', { name: currentUser?.name })}
                </Button>
              ) : null}
              <Button
                variant="outline"
                onClick={async () => {
                  if (await confirm({ title: t('review.dismiss'), text: t('review.dismissConfirm'), action: t('review.dismiss'), destructive: true })) void store.dismissRejection(r.event.id);
                }}
              >
                {t('review.dismiss')}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
