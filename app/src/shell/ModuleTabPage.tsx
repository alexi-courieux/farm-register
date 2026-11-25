// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** A module's navigation tab: a table of its records of one kind (declarative; code pages arrive in Phase 7). */
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { Notice, PageHeader } from '@/components/form';
import { useFarm } from '@/data/farm-context';
import { animalTitle } from '@/features/animals/display';
import { formatRecordValue } from '@/features/animals/AnimalDetailPage';
import { useLabels } from '@/lib/labels';

export function ModuleTabPage() {
  const { moduleId = '', tabId = '' } = useParams();
  const { t } = useTranslation();
  const { modules, projection, registry } = useFarm();
  const labels = useLabels();
  const tab = modules.find((m) => m.id === moduleId)?.contributions?.navTabs?.find((x) => x.id === tabId);
  if (!tab) return <Notice tone="error">{t('notFound.title')}</Notice>;
  const records = [...(projection?.records.values() ?? [])].filter((r) => r.module_id === moduleId && r.kind === tab.record.kind);

  return (
    <section>
      <PageHeader title={labels.module(moduleId, tab.title)} />
      <div className="overflow-x-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="bg-secondary text-left">
            <tr>
              <th className="px-3 py-2">{t('record.animal')}</th>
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
                      {formatRecordValue(r.data[c.field], c.format, labels)}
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
