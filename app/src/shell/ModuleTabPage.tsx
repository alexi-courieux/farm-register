// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** A module's navigation tab: a table of its records of one kind, or a page drawn by its sandboxed code. */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { Notice, PageHeader } from '@/components/form';
import { useFarm } from '@/data/farm-context';
import { animalTitle } from '@/features/animals/display';
import { formatRecordValue } from '@/features/animals/AnimalDetailPage';
import { loadPluginCode } from '@/data/plugin-code';
import { useLabels } from '@/lib/labels';
import { PluginFrame } from './plugins/PluginFrame';

/** A code tab: loads the module's plugin code and runs it in its sandbox. */
function CodeTabPage({ moduleId, tabId }: { moduleId: string; tabId: string }) {
  const { t } = useTranslation();
  const { modules, farm, currentUser } = useFarm();
  const labels = useLabels();
  const manifest = modules.find((m) => m.id === moduleId);
  const tab = manifest?.contributions?.codeTabs?.find((x) => x.id === tabId);
  const [code, setCode] = useState<string | null>();
  useEffect(() => {
    if (!tab) return;
    let gone = false;
    loadPluginCode(moduleId, tab.entry)
      .then((c) => {
        if (!gone) setCode(c ?? null);
      })
      .catch(() => {
        if (!gone) setCode(null);
      });
    return () => {
      gone = true;
    };
  }, [moduleId, tab]);
  if (!manifest || !tab) return <Notice tone="error">{t('notFound.title')}</Notice>;
  const title = labels.module(moduleId, tab.title);
  return (
    <section>
      <PageHeader title={title} />
      {code === undefined ? <p className="text-muted-foreground">{t('app.loading')}</p> : code === null ? <Notice tone="error">{t('plugins.codeMissing')}</Notice> : <PluginFrame key={`${farm?.id}|${currentUser?.id}`} manifest={manifest} entry={tab.entry} code={code} title={title} />}
    </section>
  );
}

export function ModuleTabPage() {
  const { moduleId = '', tabId = '' } = useParams();
  const { t } = useTranslation();
  const { modules, projection, registry } = useFarm();
  const labels = useLabels();
  const tab = modules.find((m) => m.id === moduleId)?.contributions?.navTabs?.find((x) => x.id === tabId);
  if (!tab && modules.find((m) => m.id === moduleId)?.contributions?.codeTabs?.some((x) => x.id === tabId)) return <CodeTabPage moduleId={moduleId} tabId={tabId} />;
  if (!tab) return <Notice tone="error">{t('notFound.title')}</Notice>;
  // Newest first, by the first date column (last milked...).
  const dateColumn = tab.columns.find((c) => c.format === 'date' || c.format === 'datetime')?.field;
  const records = [...(projection?.records.values() ?? [])]
    .filter((r) => r.module_id === moduleId && r.kind === tab.record.kind)
    .toSorted((x, y) => (dateColumn ? String(y.data[dateColumn] ?? '').localeCompare(String(x.data[dateColumn] ?? '')) : 0));

  return (
    <section>
      <PageHeader title={labels.module(moduleId, tab.title)} />
      {!records.length ? <Notice>{t('plugins.noRecords')}</Notice> : null}
      <div className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm">
          <thead className="bg-secondary text-left">
            <tr>
              <th className="px-3 py-2">{t('plugins.animalOrGroup')}</th>
              {tab.columns.map((c) => (
                <th key={c.field} className="px-3 py-2">
                  {labels.module(moduleId, c.label)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {records.map((r) => {
              const s = r.subject ? projection?.subjects.get(r.subject) : undefined;
              return (
                <tr key={r.id} className="border-t">
                  <td className="px-3 py-2">{s?.kind === 'animal' ? <Link className="underline" to={`/animals/${s.id}`}>{animalTitle(s, registry)}</Link> : (s?.kind ? s.name : '–')}</td>
                  {tab.columns.map((c) => (
                    <td key={c.field} className="px-3 py-2">
                      {formatRecordValue(r.data[c.field], c.format, labels, { moduleId, name: c.field })}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
