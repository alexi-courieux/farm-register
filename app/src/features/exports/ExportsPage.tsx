// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Exports declared by the modules (the French register...): PDF to print, CSV per table. */
import { registerRows, sectionRows, type PartyState } from '@farm-register/core';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Field, Notice, PageHeader } from '@/components/form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCan, useFarm, useFarmStore } from '@/data/farm-context';
import { today } from '@/data/time';
import { toCsv } from '@/features/import/csv';
import { downloadFile, fileName } from '@/lib/download';
import { useLabels } from '@/lib/labels';
import { useExportTables } from './render';

export function ExportsPage() {
  const { t } = useTranslation();
  const store = useFarmStore();
  const { registry, events, farm, projection, currentUser, lastExports } = useFarm();
  const can = useCan();
  const labels = useLabels();
  const tables = useExportTables();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState(today());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  /** A PDF was downloaded: the farmer confirms once it is printed and filed. */
  const [downloaded, setDownloaded] = useState<string>();
  const exports = (registry?.exports ?? []).filter((x) => can(x.scope ?? 'exports.run'));

  if (!exports.length) return <Notice>{t('exports.none')}</Notice>;

  const run = async (def: (typeof exports)[number], kind: 'pdf' | { section: string }) => {
    if (!registry) return;
    setBusy(true);
    setFailed(false);
    try {
      const options = { ...(from ? { from } : {}), to, ...(def.species ? { species: def.species } : {}) };
      const data = registerRows(events, registry, options);
      const built = tables(def, (s) => (s.rows === 'events' || s.rows === 'records' ? sectionRows(s, def.moduleId, events, registry, options) : data[s.rows]));
      const title = labels.module(def.moduleId, def.title);
      if (kind === 'pdf') {
        const vets = [...(projection?.subjects.values() ?? [])].filter((s): s is PartyState => s.kind === 'party' && s.roles.includes('vet')).map((v) => v.name);
        const species = (registry.species ?? []).filter((s) => !def.species || def.species.includes(s.id)).map((s) => labels.species(s.id));
        // pdf-lib is loaded only when someone prints: it keeps the app's first load small.
        const { buildPdf } = await import('./pdf');
        const pdf = await buildPdf({
          title,
          cover: [
            farm?.name ?? '',
            t('exports.cover.holding', { value: farm?.holding_number ?? '–' }),
            t('exports.cover.address', { value: farm?.address ?? '–' }),
            t('exports.cover.holder', { value: farm?.holder ?? '–' }),
            t('exports.cover.species', { value: species.join(', ') }),
            t('exports.cover.vets', { value: vets.join(', ') || '–' }),
            t('exports.cover.period', { from: from ? labels.date(from) : t('exports.cover.start'), to: labels.date(to) }),
            t('exports.cover.printed', { date: labels.date(today()), name: currentUser?.name ?? '' }),
          ],
          notes: (def.pdf?.coverNotes ?? []).map((n) => labels.module(def.moduleId, n)),
          tables: built,
          ...(def.pdf?.signaturePage ? { signatures: { title: t('exports.signatures.title'), headers: [t('exports.signatures.date'), t('exports.signatures.name'), t('exports.signatures.quality'), t('exports.signatures.observations'), t('exports.signatures.signature')], rows: 12 } } : {}),
          pageLabel: (n, total) => t('exports.page', { n, total }),
          footer: `${title} · ${farm?.name ?? ''}${farm?.holding_number ? ` · ${farm.holding_number}` : ''}`,
          emptyTable: t('exports.emptyTable'),
        });
        await downloadFile(fileName(farm?.name, def.id, to, 'pdf'), pdf, 'application/pdf');
        setDownloaded(`${def.moduleId}/${def.id}`);
      } else {
        const table = built.find((x) => x.id === kind.section);
        if (!table) return;
        const rows = [table.headers, ...table.rows.map((r) => (r.voided ? [...r.cells.slice(0, -1), `${r.cells.at(-1) ?? ''} [${t('exports.voided')}]`] : r.cells))];
        await downloadFile(fileName(farm?.name, `${def.id}-${kind.section}`, to, 'csv'), toCsv(rows), 'text/csv');
      }
    } catch (error) {
      // Only the kind of error, never data from the register.
      console.error('Export failed', error instanceof Error ? error.name : 'unknown');
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="max-w-3xl space-y-6">
      <PageHeader title={t('exports.title')} />
      {failed ? <Notice tone="error">{t('common.fileFailed')}</Notice> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={t('exports.from')} htmlFor="export-from" help={t('exports.fromHelp')}>
          <Input id="export-from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label={t('exports.to')} htmlFor="export-to">
          <Input id="export-to" type="date" value={to} max={today()} onChange={(e) => setTo(e.target.value || today())} />
        </Field>
      </div>
      {exports.map((def) => {
        const last = lastExports[`${def.moduleId}/${def.id}`];
        return (
          <div key={`${def.moduleId}/${def.id}`} className="space-y-3 rounded-xl border bg-card p-4">
            <h2 className="text-lg font-semibold">{labels.module(def.moduleId, def.title)}</h2>
            {def.description ? <p className="text-sm text-muted-foreground">{labels.module(def.moduleId, def.description)}</p> : null}
            <p className="text-sm">{last ? t('exports.lastPrinted', { date: labels.date(last) }) : t('exports.neverPrinted')}</p>
            <div className="flex flex-wrap gap-2">
              <Button size="lg" disabled={busy} onClick={() => void run(def, 'pdf')}>
                {t('exports.pdf')}
              </Button>
              {def.sections.map((s) => (
                <Button key={s.id} variant="outline" disabled={busy} onClick={() => void run(def, { section: s.id })}>
                  {t('exports.csv', { what: labels.module(def.moduleId, s.title) })}
                </Button>
              ))}
            </div>
            {downloaded === `${def.moduleId}/${def.id}` ? (
              <Button
                variant="secondary"
                onClick={async () => {
                  await store.markExported(`${def.moduleId}/${def.id}`);
                  setDownloaded(undefined);
                }}
              >
                {t('exports.printed')}
              </Button>
            ) : null}
            {def.source ? (
              <a href={def.source} target="_blank" rel="noreferrer" className="block text-sm underline">
                {t('reminders.source')}
              </a>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}
