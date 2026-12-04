// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** A module's navigation tab: a table of its records of one kind, or a page drawn by its sandboxed code. */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import type { RecordTableTab } from '@farm-register/module-sdk';
import { Notice, PageHeader } from '@/components/form';
import { Button } from '@/components/ui/button';
import { fromValue, moduleSubject } from '@/data/module-subjects';
import { useRecordableTypes } from '@/features/events/RecordEventPage';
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

/**
 * A module's records of one kind as a table. The first column is what each record is about: an
 * animal or group, or a subject of a module kind (a product), linked to its page. Archived
 * products are left out, unless the table is about one of them (`subject`).
 */
export function RecordTable({ moduleId, tab, subject }: { moduleId: string; tab: RecordTableTab; subject?: string }) {
  const { t } = useTranslation();
  const { modules, projection, registry } = useFarm();
  const labels = useLabels();
  // Newest first, by the first date column (last milked...); else by name.
  const dateColumn = tab.columns.find((c) => c.format === 'date' || c.format === 'datetime')?.field;
  const kinds = modules.flatMap((m) => (m.subjectKinds ?? []).map((def) => ({ moduleId: m.id, def })));
  const named = (id: string | undefined) => {
    for (const k of kinds) {
      const s = id ? moduleSubject(projection, k, id) : undefined;
      if (s) return { kind: k.def.kind, ...s };
    }
    return undefined;
  };
  const rows = [...(projection?.records.values() ?? [])]
    .filter((r) => r.module_id === moduleId && r.kind === tab.record.kind && (subject ? r.subject === subject : !named(r.subject)?.archived))
    .filter((r) => !tab.hideWhenZero || r.data[tab.hideWhenZero] !== 0)
    .map((r) => ({ r, label: named(r.subject) }))
    .toSorted((x, y) => {
      if (tab.sort) {
        // Empty values last, whatever the direction (a lot without a use-by date).
        const [a, b] = [x.r.data[tab.sort.field], y.r.data[tab.sort.field]].map((v) => (v === undefined || v === null ? '' : String(v)));
        if (!a || !b) return a ? -1 : b ? 1 : 0;
        return tab.sort.dir === 'asc' ? (a as string).localeCompare(b as string) : (b as string).localeCompare(a as string);
      }
      return dateColumn ? String(y.r.data[dateColumn] ?? '').localeCompare(String(x.r.data[dateColumn] ?? '')) : (x.label?.label ?? '').localeCompare(y.label?.label ?? '');
    });
  if (!rows.length) return <Notice>{t('plugins.noRecords')}</Notice>;
  // A column that already names the subject (a product's name) makes the first one redundant.
  const showsSubject = rows.some((x) => x.label) && tab.columns.some((c) => c.field === kinds.find((k) => k.def.kind === rows[0]?.label?.kind)?.def.label?.field);
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full text-sm">
        <thead className="bg-secondary text-left">
          <tr>
            {showsSubject ? null : <th className="px-3 py-2">{t('plugins.animalOrGroup')}</th>}
            {tab.columns.map((c) => (
              <th key={c.field} className="px-3 py-2">
                {labels.module(moduleId, c.label)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ r, label }) => {
            const s = r.subject ? projection?.subjects.get(r.subject) : undefined;
            const link = label && !subject ? `/s/${label.kind}/${label.id}` : undefined;
            // Running low: the flagged column's number is at or below the record's own threshold.
            const flagged = tab.flag ? tab.columns.find((c) => c.field === tab.flag?.field) : undefined;
            const level = flagged ? (flagged.from ? fromValue(projection, moduleId, flagged.from, flagged.field, r.subject) : r.data[flagged.field]) : undefined;
            const threshold = tab.flag ? r.data[tab.flag.atMost] : undefined;
            const low = !!tab.flag && typeof level === 'number' && typeof threshold === 'number' && level <= threshold;
            return (
              <tr key={r.id} className="border-t">
                {showsSubject ? null : <td className="px-3 py-2">{s?.kind === 'animal' ? <Link className="underline" to={`/animals/${s.id}`}>{animalTitle(s, registry)}</Link> : link ? <Link className="underline" to={link}>{label?.label}</Link> : s?.kind ? s.name : (label?.label ?? '–')}</td>}
                {tab.columns.map((c, i) => {
                  const value = c.from ? fromValue(projection, moduleId, c.from, c.field, r.subject) : r.data[c.field];
                  const unit = c.unitField ? r.data[c.unitField] : undefined;
                  // An id of an animal, group or contact shows as its name.
                  const target = c.format === 'subject' && typeof value === 'string' ? projection?.subjects.get(value) : undefined;
                  const text = (c.format === 'subject' ? (target ? (target.kind === 'animal' ? animalTitle(target, registry) : target.name) : '–') : formatRecordValue(value, c.format, labels, { moduleId, name: c.field })) + (typeof unit === 'string' && value !== undefined && value !== null ? ` ${labels.module(moduleId, `enum.${c.unitField}.${unit}`)}` : '');
                  return (
                    <td key={c.field} className="px-3 py-2">
                      {showsSubject && i === 0 && link ? <Link className="font-medium underline" to={link}>{text}</Link> : text}
                      {low && tab.flag && c.field === tab.flag.field ? (
                        <span className="ml-2 rounded-full bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive">{labels.module(moduleId, tab.flag.label)}</span>
                      ) : null}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function ModuleTabPage() {
  const { moduleId = '', tabId = '' } = useParams();
  const { t } = useTranslation();
  const { modules } = useFarm();
  const labels = useLabels();
  const tab = modules.find((m) => m.id === moduleId)?.contributions?.navTabs?.find((x) => x.id === tabId);
  if (!tab && modules.find((m) => m.id === moduleId)?.contributions?.codeTabs?.some((x) => x.id === tabId)) return <CodeTabPage moduleId={moduleId} tabId={tabId} />;
  if (!tab) return <Notice tone="error">{t('notFound.title')}</Notice>;
  // A tab about a module's own subjects (products) offers to add one.
  const kind = modules.find((m) => m.id === moduleId)?.subjectKinds?.find((k) => k.label?.record === tab.record.kind);
  const newType = kind ? Object.entries(modules.find((m) => m.id === moduleId)?.uiSchemas ?? {}).find(([, u]) => u.newSubject === kind.kind)?.[0] : undefined;
  return (
    <section className="space-y-4">
      <PageHeader title={labels.module(moduleId, tab.title)} />
      <div className="flex flex-wrap gap-2">
        {newType ? <EventButton type={newType} /> : null}
        {(tab.actions ?? []).map((type) => (
          <EventButton key={type} type={type} />
        ))}
      </div>
      <RecordTable moduleId={moduleId} tab={tab} />
    </section>
  );
}

/** A button to record an entry ("New product", "Daily ration"): shown to people who may record it. */
function EventButton({ type }: { type: string }) {
  const labels = useLabels();
  const types = useRecordableTypes();
  if (!types.includes(type)) return null;
  return (
    <Button asChild>
      <Link to={`/record?type=${encodeURIComponent(type)}`}>{labels.eventType(type)}</Link>
    </Button>
  );
}
