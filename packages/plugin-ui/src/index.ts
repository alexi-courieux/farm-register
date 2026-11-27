// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: MIT

/**
 * Look-and-feel for plugin code in its sandbox (Phase 7): the app's design tokens, light and
 * dark, and a few small components without a framework, so a plugin page looks like the app
 * and stays small. MIT licensed: closed plugins may use it (ADR 0002).
 */

const TOKENS = {
  // The app's "pasture" palette (app/src/index.css): keep the two in step.
  light: { background: '#f7f4ec', foreground: '#2b2620', muted: '#5e5648', border: '#ddd4c1', input: '#8c8270', secondary: '#e9dfc4', primary: '#3f6212', primaryForeground: '#ffffff', accent: '#3f6212', danger: '#a8321e', card: '#fdfbf6' },
  dark: { background: '#1c1a16', foreground: '#f1ece0', muted: '#b5ac99', border: '#3d382f', input: '#7a705e', secondary: '#3a3428', primary: '#9cc25f', primaryForeground: '#1c1a16', accent: '#9cc25f', danger: '#f08a72', card: '#26231d' },
} as const;

export type Theme = keyof typeof TOKENS;

/** Puts the app's tokens and base styles in the page. Call once, with the theme from the plugin context. */
export function applyTheme(theme: Theme = 'light', doc: Document = document): void {
  const t = TOKENS[theme];
  const css = `
:root { --fr-bg: ${t.background}; --fr-fg: ${t.foreground}; --fr-muted: ${t.muted}; --fr-border: ${t.border};
  --fr-secondary: ${t.secondary}; --fr-primary: ${t.primary}; --fr-primary-fg: ${t.primaryForeground};
  --fr-accent: ${t.accent}; --fr-danger: ${t.danger}; --fr-input: ${t.input}; --fr-card: ${t.card};
  --fr-radius: 12px; color-scheme: ${theme}; }
* { box-sizing: border-box; }
body { margin: 0; padding: 4px 0; background: var(--fr-bg); color: var(--fr-fg);
  font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
h1, h2, h3 { margin: 0 0 12px; line-height: 1.25; }
h1 { font-size: 1.5rem; } h2 { font-size: 1.125rem; }
p { margin: 0 0 12px; }
.fr-muted { color: var(--fr-muted); font-size: 0.875rem; }
.fr-card { border: 1px solid var(--fr-border); border-radius: var(--fr-radius); background: var(--fr-card); padding: 16px; margin-bottom: 16px; }
.fr-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: end; margin-bottom: 12px; }
.fr-field { display: flex; flex-direction: column; gap: 4px; font-weight: 500; }
.fr-select, .fr-button { min-height: 48px; border-radius: 10px; font: inherit; padding: 0 12px; }
.fr-select:focus-visible, .fr-button:focus-visible { outline: 3px solid var(--fr-accent); outline-offset: 2px; }
.fr-select { border: 2px solid var(--fr-input); background: var(--fr-card); color: var(--fr-fg); }
.fr-button { border: 0; background: var(--fr-primary); color: var(--fr-primary-fg); font-weight: 600; cursor: pointer; }
.fr-chart { width: 100%; height: auto; display: block; }
.fr-chart text { fill: var(--fr-fg); font-size: 14px; }
.fr-error { color: var(--fr-danger); }
`;
  const style = doc.createElement('style');
  style.textContent = css;
  doc.head.append(style);
}

type Child = Node | string | null | undefined | false;

/** Creates an element: `el('p', { className: 'fr-muted' }, 'Hello')`. Text is never parsed as HTML. */
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<Omit<HTMLElementTagNameMap[K], 'style'>> & { style?: string } = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  const { style, ...rest } = props;
  Object.assign(node, rest);
  if (style) node.setAttribute('style', style);
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}

/** A labelled native select (big, works with gloves and screen readers). */
export function select(label: string, options: readonly { value: string; label: string }[], value: string, onChange: (value: string) => void): HTMLLabelElement {
  const s = el('select', { className: 'fr-select' });
  for (const o of options) s.append(el('option', { value: o.value, selected: o.value === value }, o.label));
  s.addEventListener('change', () => onChange(s.value));
  return el('label', { className: 'fr-field' }, label, s);
}

export interface ChartPoint {
  x: number;
  y: number;
}

export interface LineChartOptions {
  /** Accessible description of the chart. */
  title: string;
  formatX?: (x: number) => string;
  formatY?: (y: number) => string;
  /** Width and height in CSS pixels: pass the container's width so text keeps its size on a phone. */
  width?: number;
  height?: number;
  /** Break the line where consecutive points are more than this far apart on x (missing days). */
  gapOver?: number;
}

const SVG = 'http://www.w3.org/2000/svg';

function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, text?: string): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

/** A simple line chart in SVG: one series, axes with a few labels. */
export function lineChart(points: readonly ChartPoint[], options: LineChartOptions): SVGSVGElement {
  const width = options.width ?? 640;
  const height = options.height ?? 280;
  const pad = { left: 48, right: 16, top: 12, bottom: 32 };
  const root = svg('svg', { viewBox: `0 0 ${width} ${height}`, class: 'fr-chart', role: 'img', 'aria-label': options.title });
  root.append(svg('title', {}, options.title));
  if (!points.length) return root;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const y1 = Math.max(...ys) * 1.1 || 1;
  const sx = (x: number) => pad.left + (x1 === x0 ? 0.5 : (x - x0) / (x1 - x0)) * (width - pad.left - pad.right);
  const sy = (y: number) => height - pad.bottom - (y / y1) * (height - pad.top - pad.bottom);
  const fx = options.formatX ?? String;
  const fy = options.formatY ?? ((y: number) => String(Math.round(y * 10) / 10));
  for (let i = 0; i <= 4; i++) {
    const y = (y1 * i) / 4;
    root.append(svg('line', { x1: pad.left, x2: width - pad.right, y1: sy(y), y2: sy(y), stroke: 'var(--fr-border)' }));
    root.append(svg('text', { x: pad.left - 6, y: sy(y) + 4, 'text-anchor': 'end' }, fy(y)));
  }
  for (const x of x0 === x1 ? [x0] : [x0, x0 + (x1 - x0) / 2, x1]) root.append(svg('text', { x: sx(x), y: height - 8, 'text-anchor': 'middle' }, fx(x)));
  const gap = options.gapOver;
  const d = points.map((p, i) => `${i && !(gap !== undefined && p.x - (points[i - 1]?.x ?? p.x) > gap) ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(' ');
  root.append(svg('path', { d, fill: 'none', stroke: 'var(--fr-accent)', 'stroke-width': 3, 'stroke-linejoin': 'round' }));
  for (const p of points) root.append(svg('circle', { cx: sx(p.x), cy: sy(p.y), r: 4, fill: 'var(--fr-accent)' }));
  return root;
}
