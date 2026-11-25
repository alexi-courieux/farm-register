// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Printable register (pdf-lib, MIT): a cover page, one table per section with the header
 * repeated on every page, struck-out rows kept and crossed through, numbered pages
 * ("Page 3 / 12", as the French register asks), and an optional page for visits and signatures.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import type { ExportTable } from './render';

export interface PdfInput {
  title: string;
  /** Lines under the title: farm, holding number, species, period, vets... */
  cover: string[];
  notes: string[];
  tables: ExportTable[];
  signatures?: { title: string; headers: string[]; rows: number };
  /** e.g. (n, total) => `Page ${n} / ${total}` */
  pageLabel: (n: number, total: number) => string;
  footer: string;
  emptyTable: string;
}

const PAGE: [number, number] = [841.89, 595.28]; // A4 landscape
const MARGIN = 28;
const SIZE = 7.5;
const LINE = SIZE * 1.25;
const PAD = 3;

/** The standard PDF fonts only cover Windows-1252: keep its characters, replace the rest. */
const CP1252_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
export function pdfSafe(text: string): string {
  return text
    .replace(/[   ]/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/./gu, (c) => {
      const code = c.codePointAt(0) ?? 0;
      return (code >= 0x20 && code <= 0x7e) || (code >= 0xa1 && code <= 0xff) || CP1252_EXTRA.has(c) ? c : '?';
    });
}

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of pdfSafe(text).split(' ')) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= width) {
      line = candidate;
      continue;
    }
    if (line) lines.push(line);
    // A word wider than the column (a long ID): break it.
    let rest = word;
    while (font.widthOfTextAtSize(rest, size) > width && rest.length > 1) {
      let n = rest.length - 1;
      while (n > 1 && font.widthOfTextAtSize(rest.slice(0, n), size) > width) n--;
      lines.push(rest.slice(0, n));
      rest = rest.slice(n);
    }
    line = rest;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

export async function buildPdf(input: PdfInput): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(pdfSafe(input.title));
  doc.setCreator('Farm Register');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const [pw, ph] = PAGE;
  const usable = pw - 2 * MARGIN;

  // Cover page.
  let page = doc.addPage(PAGE);
  let y = ph - MARGIN - 20;
  page.drawText(pdfSafe(input.title), { x: MARGIN, y, size: 20, font: bold });
  y -= 30;
  for (const l of input.cover) {
    for (const w of wrap(l, font, 11, usable)) {
      page.drawText(w, { x: MARGIN, y, size: 11, font });
      y -= 15;
    }
  }
  y -= 10;
  for (const n of input.notes) {
    for (const w of wrap(n, font, 9, usable)) {
      page.drawText(w, { x: MARGIN, y, size: 9, font, color: rgb(0.25, 0.25, 0.25) });
      y -= 12;
    }
    y -= 4;
  }

  const drawTable = (title: string, headers: string[], widths: number[], rows: { cells: string[]; voided: boolean }[], minRowHeight = 0) => {
    const total = widths.reduce((a, b) => a + b, 0);
    const cols = widths.map((w) => (w / total) * usable);
    const header = () => {
      page = doc.addPage(PAGE);
      y = ph - MARGIN;
      page.drawText(pdfSafe(title), { x: MARGIN, y: y - 12, size: 12, font: bold });
      y -= 22;
      const lines = headers.map((h, i) => wrap(h, bold, SIZE, (cols[i] ?? 0) - 2 * PAD));
      const h = Math.max(...lines.map((l) => l.length)) * LINE + 2 * PAD;
      page.drawRectangle({ x: MARGIN, y: y - h, width: usable, height: h, color: rgb(0.9, 0.9, 0.9) });
      drawRow(page, lines, h, bold, false);
      y -= h;
    };
    const drawRow = (p: PDFPage, lines: string[][], h: number, f: PDFFont, voided: boolean) => {
      let x = MARGIN;
      for (const [i, cell] of lines.entries()) {
        cell.forEach((t, n) => p.drawText(t, { x: x + PAD, y: y - PAD - SIZE - n * LINE, size: SIZE, font: f, color: voided ? rgb(0.45, 0.45, 0.45) : rgb(0, 0, 0) }));
        x += cols[i] ?? 0;
      }
      p.drawRectangle({ x: MARGIN, y: y - h, width: usable, height: h, borderColor: rgb(0.7, 0.7, 0.7), borderWidth: 0.5 });
      if (voided) p.drawLine({ start: { x: MARGIN, y: y - h / 2 }, end: { x: MARGIN + usable, y: y - h / 2 }, thickness: 0.8, color: rgb(0.3, 0.3, 0.3) });
    };
    header();
    if (!rows.length) page.drawText(pdfSafe(input.emptyTable), { x: MARGIN, y: y - 14, size: 9, font });
    for (const row of rows) {
      const lines = row.cells.map((c, i) => wrap(c, font, SIZE, (cols[i] ?? 0) - 2 * PAD));
      const h = Math.max(minRowHeight, Math.max(...lines.map((l) => l.length)) * LINE + 2 * PAD);
      if (y - h < MARGIN + 16) header();
      drawRow(page, lines, h, font, row.voided);
      y -= h;
    }
  };

  for (const t of input.tables) drawTable(t.title, t.headers, t.widths, t.rows);
  if (input.signatures) {
    const s = input.signatures;
    drawTable(s.title, s.headers, [0.7, 1.4, 1, 3, 1.2], Array.from({ length: s.rows }, () => ({ cells: s.headers.map(() => ''), voided: false })), 34);
  }

  const pages = doc.getPages();
  pages.forEach((p, i) => {
    const label = pdfSafe(input.pageLabel(i + 1, pages.length));
    p.drawText(label, { x: pw - MARGIN - font.widthOfTextAtSize(label, 8), y: MARGIN / 2, size: 8, font });
    p.drawText(pdfSafe(input.footer), { x: MARGIN, y: MARGIN / 2, size: 8, font, color: rgb(0.35, 0.35, 0.35) });
  });
  return doc.save();
}
