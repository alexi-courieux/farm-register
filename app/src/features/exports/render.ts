// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Turns a module's export definition and the core's register rows into labelled tables. */
import type { RegisterRow } from '@farm-register/core';
import type { ExportDefinition, ExportFormat, ExportSection } from '@farm-register/module-sdk';
import { useTranslation } from 'react-i18next';
import { useLabels } from '@/lib/labels';

export interface ExportTable {
  id: string;
  title: string;
  headers: string[];
  widths: number[];
  rows: { cells: string[]; voided: boolean }[];
}

export function useExportTables(): (def: ExportDefinition & { moduleId: string }, rowsFor: (section: ExportSection) => RegisterRow[]) => ExportTable[] {
  const { i18n } = useTranslation();
  const labels = useLabels();
  // Registers use short numeric dates: 25/11/2026.
  const dateFmt = new Intl.DateTimeFormat(i18n.resolvedLanguage, { day: '2-digit', month: '2-digit', year: 'numeric' });
  const format = (moduleId: string, row: RegisterRow, value: unknown, fmt: ExportFormat | undefined): string => {
    if (value === undefined || value === null || value === '') return '';
    const v = String(value);
    if (fmt === 'date') {
      const d = new Date(`${v.slice(0, 10)}T12:00:00`);
      return Number.isNaN(d.getTime()) ? v : dateFmt.format(d);
    }
    if (fmt === 'species') return labels.species(v);
    if (fmt === 'breed') return labels.breed(String(row['species'] ?? ''), v);
    // The module's own words first (stock units), then the core's (sex, register causes).
    if (fmt?.startsWith('enum:')) return labels.enumValue(fmt.slice(5), v, `${moduleId}.export`);
    if (fmt === 'number' && typeof value === 'number') return labels.number(value);
    return v;
  };
  return (def, rowsFor) =>
    def.sections.map((section) => ({
      id: section.id,
      title: labels.module(def.moduleId, section.title),
      headers: section.columns.map((c) => labels.module(def.moduleId, c.label)),
      widths: section.columns.map((c) => c.width ?? 1),
      rows: rowsFor(section).map((row) => ({ cells: section.columns.map((c) => format(def.moduleId, row, row[c.field], c.format)), voided: row['voided'] === 'yes' })),
    }));
}
