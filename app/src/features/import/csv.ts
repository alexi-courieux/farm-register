// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * A small CSV reader and writer for herd imports and register exports. Spreadsheets in
 * French save CSV with `;` (the comma is the decimal separator), so the delimiter is
 * detected from the first line. Handles quoted fields, doubled quotes, CRLF and a BOM.
 */

export function detectDelimiter(text: string): string {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  const counts = [';', ',', '\t'].map((d) => ({ d, n: first.split(d).length - 1 }));
  return counts.toSorted((a, b) => b.n - a.n)[0]?.n ? (counts.toSorted((a, b) => b.n - a.n)[0]?.d ?? ',') : ',';
}

/** Rows of cells; blank lines are dropped. */
export function parseCsv(input: string, delimiter = detectDelimiter(input.replace(/^﻿/, ''))): string[][] {
  const text = input.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === delimiter) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some((x) => x !== ''));
}

function csvCell(v: string | number | undefined): string {
  const s = v === undefined ? '' : String(v);
  return /[";\n\r,]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

/** CSV for spreadsheets: `;` and a BOM so Excel in French opens accents and columns right. */
export function toCsv(rows: readonly (readonly (string | number | undefined)[])[], delimiter = ';'): string {
  return '﻿' + rows.map((r) => r.map(csvCell).join(delimiter)).join('\r\n') + '\r\n';
}
