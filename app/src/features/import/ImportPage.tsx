// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Herd import: a spreadsheet saved as CSV, one row per animal. Choose the file, check which
 * column is which, see what will be recorded and what is wrong (nothing is saved yet), then
 * import. An import can be undone: its entries are struck out, never deleted.
 */
import { cn } from '@/lib/utils';
import { Upload } from 'lucide-react';
import { uuidv7, type AnimalState, type GroupState } from '@farm-register/core';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { Field, NativeSelect, Notice, PageHeader } from '@/components/form';
import { Button, buttonVariants } from '@/components/ui/button';
import { useCan, useFarm, useFarmStore } from '@/data/farm-context';
import { toLocalIso, today } from '@/data/time';
import { downloadFile } from '@/lib/download';
import { useLabels } from '@/lib/labels';
import { useIssueText } from '@/shell/forms/EventForm';
import { decodeText, parseCsv, toCsv } from './csv';
import { draftsFor, guessMapping, hasErrors, IMPORT_FIELDS, planImport, type ImportField, type ImportPlan, type ImportProblem, type Mapping } from './plan';

type Origin = 'initial_inventory' | 'purchased' | 'other';
interface Checked {
  plan: ImportPlan;
  /** Problems found by the full checks (formats, country rules), per row. */
  extra: Map<number, ImportProblem[]>;
  keep: Set<number>;
  drafts: Parameters<ReturnType<typeof useFarmStore>['importHerd']>[0];
}

export function ImportPage() {
  const { t } = useTranslation();
  const store = useFarmStore();
  const { registry, projection, modules, imports, events } = useFarm();
  const can = useCan();
  const labels = useLabels();
  const issueText = useIssueText();
  const [file, setFile] = useState<{ name: string; rows: string[][]; encoding: string }>();
  const [mapping, setMapping] = useState<Mapping>({});
  const [species, setSpecies] = useState(registry?.species.length === 1 ? (registry.species[0]?.id ?? '') : '');
  const [origin, setOrigin] = useState<Origin>('initial_inventory');
  const [checked, setChecked] = useState<Checked>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string }>();
  const [undoing, setUndoing] = useState<string>();

  const headers = file?.rows[0] ?? [];
  const data = useMemo(() => file?.rows.slice(1) ?? [], [file]);

  /** Names of species and breeds in every language the modules have, to recognise "Chèvre" or "Alpine". */
  const moduleLabels = (key: string) => modules.flatMap((m) => Object.values(m.i18n ?? {}).map((strings) => strings[key]).filter((x): x is string => !!x));

  const problemText = (p: ImportProblem) => t(`import.problems.${p.code}`, { value: p.value ?? '', field: p.field ? t(`import.fields.${p.field}`) : '', defaultValue: p.value ? `${p.code}: ${p.value}` : p.code });

  const check = async () => {
    if (!registry || !file) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const animals = [...(projection?.subjects.values() ?? [])].filter((s): s is AnimalState => s.kind === 'animal');
      const groups = [...(projection?.subjects.values() ?? [])].filter((s): s is GroupState => s.kind === 'group');
      const ctx = { registry, animals, groups, origin, occurredAt: toLocalIso(new Date()), today: today(), newId: () => uuidv7(), ...(species && mapping.species === undefined ? { defaultSpecies: species } : {}) };
      const plan = planImport(data, mapping, ctx, (id) => moduleLabels(`species.${id}`), (_s, b) => moduleLabels(`breed.${b}`));
      const keep = new Set(plan.rows.flatMap((r, n) => (hasErrors(r) ? [] : [n])));
      const extra = new Map<number, ImportProblem[]>();
      // The same checks as recording (ID formats, country rules), without saving. A row that
      // fails is left out and the rest is checked again.
      let drafts = draftsFor(plan, keep, ctx);
      for (let round = 0; round < 5 && keep.size; round++) {
        const result = await store.appendEvents(drafts.drafts, { dryRun: true });
        if (!result.ok && result.reason === 'forbidden') {
          setMessage({ tone: 'error', text: t('errors.forbidden') });
          return;
        }
        const issues = result.ok ? result.warnings.map((w) => ({ ...w, severity: 'warning' as const })) : result.errors.map((e) => ({ ...e, severity: 'error' as const }));
        for (const issue of issues) {
          const row = issue.index === undefined ? -1 : (drafts.rowOf[issue.index] ?? -1);
          if (row < 0) continue;
          const list = extra.get(row) ?? [];
          const text = issueText(issue);
          if (!list.some((x) => x.value === text)) list.push({ code: 'check', severity: issue.severity, value: text });
          extra.set(row, list);
          if (issue.severity === 'error') keep.delete(row);
        }
        if (result.ok) break;
        drafts = draftsFor(plan, keep, ctx);
      }
      setChecked({ plan, extra, keep, drafts: drafts.drafts });
    } finally {
      setBusy(false);
    }
  };

  const doImport = async () => {
    if (!checked || !file) return;
    setBusy(true);
    const result = await store.importHerd(checked.drafts, file.name, checked.keep.size);
    setBusy(false);
    if (result.ok) {
      setMessage({ tone: 'success', text: t('import.done', { count: checked.keep.size }) });
      setFile(undefined);
      setChecked(undefined);
    } else setMessage({ tone: 'error', text: result.errors.map(issueText).join(' ') || t('common.fixErrors') });
  };

  const problemsOf = (n: number) => [...(checked?.plan.rows[n]?.problems ?? []), ...(checked?.extra.get(n) ?? [])];
  const report = () => {
    if (!checked) return;
    const rows = checked.plan.rows.flatMap((r, n) => problemsOf(n).map((p) => [r.line, r.label, t(`import.severity.${p.severity}`), problemText(p)]));
    void downloadFile(`import-report-${today()}.csv`, toCsv([[t('import.line'), t('import.animal'), t('import.severityLabel'), t('import.problem')], ...rows]), 'text/csv');
  };

  if (!can('register.write')) return <Notice tone="error">{t('common.notAllowed')}</Notice>;

  const withProblems = checked ? checked.plan.rows.map((r, n) => ({ r, n, problems: problemsOf(n) })).filter((x) => x.problems.length) : [];
  const skipped = checked ? checked.plan.rows.length - checked.keep.size : 0;

  return (
    <section className="max-w-3xl space-y-6">
      <PageHeader title={t('import.title')} />
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}

      <div className="space-y-2">
        <p className="text-muted-foreground">{t('import.intro')}</p>
        <label className={cn(buttonVariants({ variant: 'outline' }), 'w-fit cursor-pointer has-focus-visible:ring-[3px] has-focus-visible:ring-ring has-focus-visible:ring-offset-2')}>
          <Upload aria-hidden="true" />
          {file ? t('import.otherFile') : t('import.chooseFile')}
          <input
            type="file"
            accept=".csv,.tsv,.txt,text/csv,text/plain"
            className="sr-only"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              const { text, encoding } = decodeText(new Uint8Array(await f.arrayBuffer()));
              const rows = parseCsv(text);
              setChecked(undefined);
              setMessage(rows.length < 2 ? { tone: 'error', text: t('import.empty') } : undefined);
              if (rows.length < 2) return;
              setFile({ name: f.name, rows, encoding });
              setMapping(guessMapping(rows[0] ?? []));
            }}
          />
        </label>
      </div>

      {file ? (
        <div className="space-y-4 rounded-xl border bg-card p-4">
          <h2 className="text-lg font-semibold">{t('import.columns', { file: file.name, count: data.length })}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {IMPORT_FIELDS.map((field: ImportField) => (
              <Field key={field} label={t(`import.fields.${field}`)} htmlFor={`map-${field}`}>
                <NativeSelect
                  id={`map-${field}`}
                  value={mapping[field] === undefined ? '' : String(mapping[field])}
                  onChange={(e) => {
                    setChecked(undefined);
                    setMapping((m) => {
                      const next = { ...m };
                      if (e.target.value === '') delete next[field];
                      else next[field] = Number(e.target.value);
                      return next;
                    });
                  }}
                >
                  <option value="">{t('import.notInFile')}</option>
                  {headers.map((h, i) => (
                    <option key={i} value={i}>
                      {h || t('import.columnN', { n: i + 1 })}
                      {data[0]?.[i] ? ` (${data[0][i]})` : ''}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            ))}
            {mapping.species === undefined ? (
              <Field label={t('import.speciesForAll')} htmlFor="import-species" required>
                <NativeSelect id="import-species" value={species} onChange={(e) => {
                    setChecked(undefined);
                    setSpecies(e.target.value);
                  }}>
                  <option value="">{t('common.choose')}</option>
                  {registry?.species.map((s) => (
                    <option key={s.id} value={s.id}>
                      {labels.species(s.id)}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            ) : null}
            <Field label={labels.field('core.subject_registered', 'origin')} htmlFor="import-origin">
              <NativeSelect id="import-origin" value={origin} onChange={(e) => {
                  setChecked(undefined);
                  setOrigin(e.target.value as Origin);
                }}>
                {(['initial_inventory', 'purchased', 'other'] as const).map((v) => (
                  <option key={v} value={v}>
                    {labels.enumValue('origin', v)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
          <Button size="lg" disabled={busy || (mapping.species === undefined && !species)} onClick={() => void check()}>
            {t('import.check')}
          </Button>
          {mapping.species === undefined && !species ? <p className="text-sm text-muted-foreground">{t('import.chooseSpecies')}</p> : null}
        </div>
      ) : null}

      {checked ? (
        <div className="space-y-3 rounded-xl border bg-card p-4">
          <h2 className="text-lg font-semibold">{t('import.preview')}</h2>
          <Notice tone={skipped ? 'warning' : 'success'}>
            {t('import.ready', { count: checked.keep.size })} {skipped ? t('import.skipped', { count: skipped }) : ''}
          </Notice>
          <p className="text-sm font-medium">{t('import.sample')}</p>
          <div className="overflow-auto rounded-xl border bg-card">
            <table className="w-full text-sm">
              <thead className="bg-secondary text-left">
                <tr>
                  {(['national_id', 'name', 'sex', 'birth_date', 'species', 'breed'] as const).map((f) => (
                    <th key={f} className="px-3 py-2">
                      {t(`import.fields.${f}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {checked.plan.rows
                  .filter((_, n) => checked.keep.has(n))
                  .slice(0, 5)
                  .map((r) => {
                    const reg = r.drafts[0]?.payload ?? {};
                    const id = r.drafts.find((d) => d.type === 'core.identification' && d.payload['scheme'] === 'national_id')?.payload['value'];
                    const sp = String(reg['species'] ?? '');
                    return (
                      <tr key={r.line} className="border-t">
                        <td className="px-3 py-2">{String(id ?? '')}</td>
                        <td className="px-3 py-2">{String(reg['name'] ?? '')}</td>
                        <td className="px-3 py-2">{labels.enumValue('sex', String(reg['sex'] ?? ''))}</td>
                        <td className="px-3 py-2">{reg['birth_date'] ? labels.date(String(reg['birth_date'])) : ''}</td>
                        <td className="px-3 py-2">{labels.species(sp)}</td>
                        <td className="px-3 py-2">{labels.breed(sp, reg['breed'] as string | undefined)}</td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
          {withProblems.length ? (
            <>
              <div className="max-h-96 overflow-auto rounded-xl border bg-card">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-secondary text-left">
                    <tr>
                      <th className="px-3 py-2">{t('import.line')}</th>
                      <th className="px-3 py-2">{t('import.animal')}</th>
                      <th className="px-3 py-2">{t('import.problem')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {withProblems.map(({ r, n, problems }) => (
                      <tr key={n} className="border-t align-top">
                        <td className="px-3 py-2 tabular-nums">{r.line}</td>
                        <td className="px-3 py-2">{r.label}</td>
                        <td className="px-3 py-2">
                          <ul>
                            {problems.map((p, i) => (
                              <li key={i} className={p.severity === 'error' ? 'text-destructive' : 'text-muted-foreground'}>
                                {p.severity === 'error' ? t('import.notImported') : t('import.warning')}: {problemText(p)}
                              </li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Button variant="outline" onClick={report}>
                {t('import.downloadReport')}
              </Button>
            </>
          ) : null}
          <div>
            <Button size="lg" disabled={busy || !checked.keep.size} onClick={() => void doImport()}>
              {t('import.importN', { count: checked.keep.size })}
            </Button>
          </div>
        </div>
      ) : null}

      {imports.length ? (
        <div className="space-y-2">
          <h2 className="text-lg font-semibold">{t('import.history')}</h2>
          <ul className="divide-y rounded-xl border bg-card">
            {imports.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                <span>
                  <span className="block font-medium">{b.file}</span>
                  <span className="block text-sm text-muted-foreground">
                    {t('import.batch', { count: b.animals, date: labels.date(b.at), name: labels.user(b.author) })}
                    {b.undone_at ? ` · ${t('import.undoneOn', { date: labels.date(b.undone_at) })}` : ''}
                  </span>
                </span>
                {!b.undone_at && b.event_ids.some((id) => events.some((e) => e.id === id)) ? (
                  undoing === b.id ? (
                    <span className="flex gap-2">
                      <Button variant="outline" onClick={() => setUndoing(undefined)}>
                        {t('record.keep')}
                      </Button>
                      <Button
                        variant="destructive"
                        disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          const r = await store.undoImport(b.id, t('import.undoReason', { file: b.file }));
                          setBusy(false);
                          setUndoing(undefined);
                          setMessage(r.ok ? { tone: 'success', text: t('import.undone', { count: b.animals }) } : { tone: 'error', text: t('common.notAllowed') });
                        }}
                      >
                        {t('import.confirmUndo', { count: b.animals })}
                      </Button>
                    </span>
                  ) : (
                    <Button variant="outline" onClick={() => setUndoing(b.id)}>
                      {t('import.undo')}
                    </Button>
                  )
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="text-sm text-muted-foreground">
        <Link to="/animals" className="underline">
          {t('import.backToAnimals')}
        </Link>
      </p>
    </section>
  );
}
