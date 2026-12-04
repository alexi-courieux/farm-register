// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** History entries: effective events (corrections applied, cancelled ones hidden), newest first. */
import { effectiveEvents, requiredScope, type AnimalState, type AttachmentRef, type FarmEvent } from '@farm-register/core';
import { PencilIcon, PlusIcon, StrikethroughIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Field } from '@/components/form';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useCan, useEventsById, useFarm, useFarmStore } from '@/data/farm-context';
import { animalTitle } from '@/features/animals/display';
import { useLabels, type Labels } from '@/lib/labels';
import { ReasonChips } from '@/shell/forms/ReasonChips';
import { moduleKind } from '@/data/module-subjects';

const SKIP = new Set(['offspring', 'items', 'attributes', 'product_ref', 'prescription_id', 'target_event_id', 'changes', 'address', 'reminders', 'scope']);

/** One line summarising an event's payload, with ids turned into names. */
export function useSummary(): (e: FarmEvent) => string {
  const { t } = useTranslation();
  const { projection, registry, modules } = useFarm();
  const labels = useLabels();
  return (e) => {
    // Reminders marked done: how many (their keys mean nothing to a reader).
    if (e.type === 'core.reminder_done') return t('reminders.doneSummary', { count: (e.payload['reminders'] as unknown[]).length });
    const parts: string[] = [];
    for (const [k, v] of Object.entries(e.payload)) {
      if (SKIP.has(k) || v === undefined || v === null) continue;
      if (typeof v === 'string' && k.endsWith('_id')) {
        const s = projection?.subjects.get(v);
        if (s?.kind === 'party' || s?.kind === 'group') parts.push(`${labels.field(e.type, k)}: ${s.name}`);
        else if (s?.kind === 'animal') parts.push(`${labels.field(e.type, k)}: ${animalTitle(s, registry)}`);
        continue;
      }
      parts.push(formatValue(e.type, k, v, labels));
    }
    // A product taken from stock (a treatment's product_ref): how much, and from which lot.
    const ref = e.payload['product_ref'] as { item_id?: string; lot_number?: string; quantity?: number; unit?: string; more?: { lot_number?: string; quantity: number }[] } | undefined;
    const items = moduleKind(modules, 'item');
    if (ref && typeof ref.quantity === 'number') {
      const unit = items && ref.unit ? labels.module(items.moduleId, `enum.unit.${ref.unit}`) : (ref.unit ?? '');
      const more = Array.isArray(ref.more) ? ref.more : [];
      if (more.length) {
        // Several lots: the total, then each lot with its share.
        const shares = [{ lot_number: ref.lot_number, quantity: ref.quantity }, ...more];
        const total = Math.round(shares.reduce((n, l) => n + l.quantity, 0) * 1e9) / 1e9;
        parts.push(t('record.fromStockLots', { quantity: labels.number(total), unit, lots: shares.map((l) => `${l.lot_number ?? t('record.noLot')}: ${labels.number(l.quantity)}`).join(' + ') }));
      } else parts.push(t(ref.lot_number ? 'record.fromStockLot' : 'record.fromStockNoLot', { quantity: labels.number(ref.quantity), unit, lot: ref.lot_number }));
    }
    if (Array.isArray(e.payload['offspring'])) parts.unshift(`${labels.field(e.type, 'offspring')}: ${(e.payload['offspring'] as unknown[]).length}`);
    return parts.join(' · ');
  };
}

function formatValue(type: string, k: string, v: unknown, labels: Labels): string {
  if (typeof v === 'boolean') return v ? labels.field(type, k) : '';
  if (Array.isArray(v)) return v.map((x) => labels.enumValue(k, String(x), type)).join(', ');
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return `${labels.field(type, k)}: ${labels.date(v)}`;
  if (k === 'weight_kg' && typeof v === 'number') return labels.weight(v);
  const s = String(v);
  const label = labels.enumValue(k, s, type);
  return label !== s ? label : `${labels.field(type, k)}: ${s}`;
}

export function AttachmentLink({ attachment }: { attachment: AttachmentRef }) {
  const { t } = useTranslation();
  const store = useFarmStore();
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let objectUrl: string | undefined;
    void store.getAttachment(attachment.id).then((blob) => {
      if (blob) setUrl((objectUrl = URL.createObjectURL(blob)));
    });
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [store, attachment.id]);
  const name = attachment.name ?? attachment.media_type;
  if (!url) return <span className="text-sm text-muted-foreground">{name}</span>;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 text-sm underline" aria-label={t('common.openAttachment', { name })}>
      {attachment.media_type.startsWith('image/') ? <img src={url} alt="" className="size-14 rounded object-cover" /> : null}
      {name}
    </a>
  );
}

/**
 * Entries as cards. One "Change" button per entry the current profile may change opens the
 * choices in big labelled buttons: correct it, add a newborn to a birth, or strike it out (with a
 * reason; the entry stays in the log). `showSubjects` names the
 * animals an entry is about, for lists that mix animals (the farm's History).
 */
export function EventList({ events, showSubjects = false }: { events: readonly FarmEvent[]; showSubjects?: boolean }) {
  const { t } = useTranslation();
  const store = useFarmStore();
  const { registry, projection } = useFarm();
  const byId = useEventsById();
  const labels = useLabels();
  const can = useCan();
  const summary = useSummary();
  // The entry being changed, and whether the farmer chose to strike it out (then a reason is asked).
  const [changing, setChanging] = useState<FarmEvent>();
  const [voiding, setVoiding] = useState(false);
  const [reason, setReason] = useState('');
  const close = () => {
    setChanging(undefined);
    setVoiding(false);
    setReason('');
  };

  const mayChange = (e: FarmEvent) => {
    if (!registry) return false;
    const r = requiredScope(e, registry, (id) => byId.get(id));
    return r.ok && can(r.scope);
  };
  const animalsOf = (e: FarmEvent) =>
    [...e.subjects.map((s) => s.id), ...((e.payload['offspring'] as { id?: string }[] | undefined) ?? []).flatMap((o) => (o.id ? [o.id] : []))]
      .map((id) => projection?.subjects.get(id))
      .filter((s, n, all): s is AnimalState => s?.kind === 'animal' && all.indexOf(s) === n);

  return (
    <>
      <ol className="space-y-2">
        {events.map((e) => {
          const animals = showSubjects ? animalsOf(e) : [];
          return (
            <li key={e.id} className="rounded-xl border bg-card p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-medium">
                  {labels.eventType(e.type)}
                  {projection?.corrected_by.has(e.id) ? (
                    <Badge variant="secondary" className="ml-2">
                      {t('record.corrected')}
                    </Badge>
                  ) : null}
                </span>
                <span className="text-sm text-muted-foreground">
                  {labels.date(e.occurred_at)} · {t('common.by', { name: labels.user(e.author) })}
                </span>
              </div>
              {animals.length ? (
                <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                  {animals.slice(0, 8).map((a) => (
                    <Link key={a.id} to={`/animals/${a.id}`} className="inline-flex min-h-12 items-center rounded-xl border bg-card px-3 text-base font-medium hover:bg-secondary">
                      {animalTitle(a, registry)}
                    </Link>
                  ))}
                  {animals.length > 8 ? <span className="text-muted-foreground">{t('history.moreAnimals', { count: animals.length - 8 })}</span> : null}
                </p>
              ) : null}
              {summary(e) ? <p className="mt-1 text-sm">{summary(e)}</p> : null}
              {e.attachments?.length ? (
                <div className="mt-2 flex flex-wrap gap-3">
                  {e.attachments.map((a) => (
                    <AttachmentLink key={a.id} attachment={a} />
                  ))}
                </div>
              ) : null}
              {mayChange(e) ? (
                <Button variant="outline" className="mt-3 gap-2" onClick={() => setChanging(e)} aria-label={t('record.changeNamed', { type: labels.eventType(e.type), date: labels.date(e.occurred_at) })}>
                  <PencilIcon aria-hidden="true" className="size-5" />
                  {t('record.change')}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ol>

      <Dialog open={!!changing} onOpenChange={(open) => !open && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{voiding ? t('record.voidTitle') : t('record.changeTitle')}</DialogTitle>
            <DialogDescription>{changing ? `${labels.eventType(changing.type)} · ${labels.date(changing.occurred_at)}` : ''}</DialogDescription>
          </DialogHeader>
          {changing && !voiding ? (
            <div className="grid gap-3">
              <Button asChild variant="outline" className="min-h-14 justify-start gap-3">
                <Link to={`/record?correct=${changing.id}`}>
                  <PencilIcon aria-hidden="true" className="size-5" />
                  {t('record.correct')}
                </Link>
              </Button>
              {changing.type === 'core.birth' ? (
                <Button asChild variant="outline" className="min-h-14 justify-start gap-3">
                  <Link to={`/record?correct=${changing.id}&add=offspring`}>
                    <PlusIcon aria-hidden="true" className="size-5" />
                    {t('record.addOffspring')}
                  </Link>
                </Button>
              ) : null}
              {/* Struck out, not deleted: the entry stays in the register with the reason. */}
              <Button variant="destructive-outline" className="min-h-14 justify-start gap-3" onClick={() => setVoiding(true)}>
                <StrikethroughIcon aria-hidden="true" className="size-5" />
                {t('record.void')}
              </Button>
              <p className="text-sm text-muted-foreground">{t('record.voidHelp')}</p>
              <DialogFooter>
                <Button variant="outline" onClick={close}>
                  {t('common.cancel')}
                </Button>
              </DialogFooter>
            </div>
          ) : (
            <>
              <Field label={t('record.voidReason')} htmlFor="void-reason" required>
                <ReasonChips onPick={setReason} />
                <Textarea id="void-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={2} />
              </Field>
              <DialogFooter>
                <Button variant="outline" onClick={close}>
                  {t('record.keep')}
                </Button>
                <Button
                  variant="destructive"
                  disabled={!reason.trim()}
                  onClick={async () => {
                    if (changing) await store.voidEvent(changing, reason.trim());
                    close();
                  }}
                >
                  {t('record.voidConfirm')}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** A subject's history, newest first; with `limit`, only the latest entries and a link to all of them. */
export function Timeline({ eventIds, limit, seeAllTo }: { eventIds: readonly string[]; limit?: number; seeAllTo?: string }) {
  const { t } = useTranslation();
  const { events } = useFarm();
  const effective = useMemo(() => new Map(effectiveEvents(events).events.map((e) => [e.id, e])), [events]);
  const list = eventIds.map((id) => effective.get(id)).filter((e): e is FarmEvent => !!e).toReversed();
  const shown = limit !== undefined ? list.slice(0, limit) : list;
  return (
    <>
      <EventList events={shown} />
      {seeAllTo && list.length > shown.length ? (
        <Button asChild variant="outline" className="w-full">
          <Link to={seeAllTo}>{t('history.seeAll', { count: list.length })}</Link>
        </Button>
      ) : null}
    </>
  );
}
