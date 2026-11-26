// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The dairy module's "Lactation curve" tab: plugin code, run in a sandboxed iframe like a
 * third-party plugin's (roadmap Phase 7). It sees the farm only through the RPC API, with the
 * manifest's permissions (events.read, subjects.read...), and has no network.
 */
import { connectToApp, RpcError } from '@farm-register/module-sdk/rpc-client';
import { applyTheme, el, lineChart, select } from '@farm-register/plugin-ui';

const STRINGS = {
  en: { title: 'Lactation curve', herd: 'Whole herd', show: 'Show', litres: 'Milk per day (litres)', none: 'No milk recorded yet. Record milkings from an animal or a group ("Milk recording").', days: '{{n}} days recorded', chart: 'Milk per day, {{who}}', error: 'The curve could not be drawn: {{message}}' },
  fr: { title: 'Courbe de lactation', herd: 'Tout le troupeau', show: 'Afficher', litres: 'Lait par jour (litres)', none: "Aucun lait enregistré pour l'instant. Enregistrez les traites depuis un animal ou un lot (« Contrôle laitier »).", days: '{{n}} jours enregistrés', chart: 'Lait par jour, {{who}}', error: "La courbe n'a pas pu être tracée : {{message}}" },
} as const;

interface MilkEvent {
  type: string;
  occurred_at: string;
  subjects: { kind: string; id: string }[];
  payload: { volume_l?: number };
}

const DAY = 86_400_000;
const fill = (text: string, vars: Record<string, string | number>) => text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars[k] ?? ''));
const dayOf = (iso: string) => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY);

async function main() {
  const app = await connectToApp();
  const lang = app.context.language === 'fr' ? 'fr' : 'en';
  const s = STRINGS[lang];
  applyTheme(app.context.theme);
  document.documentElement.lang = lang;
  const root = el('main');
  document.body.append(root);

  try {
    const [events, animals, groups] = await Promise.all([
      app.call('events.list', { types: ['dairy.milk_recorded'] }) as Promise<unknown> as Promise<MilkEvent[]>,
      app.call('subjects.list', { kind: 'animal' }),
      app.call('subjects.list', { kind: 'group' }),
    ]);
    const nameOf = new Map<string, string>();
    for (const a of animals) nameOf.set(a.id, String(a.data['title'] ?? a.data['name'] ?? a.id.slice(0, 8)));
    for (const g of groups) nameOf.set(g.id, String(g.data['name'] ?? g.id.slice(0, 8)));
    const recorded = [...new Set(events.flatMap((e) => e.subjects.map((x) => x.id)))].filter((id) => nameOf.has(id));
    const date = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short' });

    const draw = (who: string) => {
      const perDay = new Map<number, number>();
      for (const e of events) {
        if (who !== 'herd' && !e.subjects.some((x) => x.id === who)) continue;
        const d = dayOf(e.occurred_at);
        perDay.set(d, (perDay.get(d) ?? 0) + (e.payload.volume_l ?? 0));
      }
      const points = [...perDay.entries()].toSorted((a, b) => a[0] - b[0]).map(([x, y]) => ({ x, y: Math.round(y * 10) / 10 }));
      const label = who === 'herd' ? s.herd : (nameOf.get(who) ?? who);
      chartBox.replaceChildren(
        points.length
          ? lineChart(points, { title: fill(s.chart, { who: label }), formatX: (x) => date.format(new Date(x * DAY)) })
          : el('p', { className: 'fr-muted' }, s.none),
        el('p', { className: 'fr-muted' }, points.length ? fill(s.days, { n: points.length }) : ''),
      );
    };

    const chartBox = el('div');
    const options = [{ value: 'herd', label: s.herd }, ...recorded.map((id) => ({ value: id, label: nameOf.get(id) ?? id })).toSorted((a, b) => a.label.localeCompare(b.label))];
    root.append(el('h1', {}, s.title), el('p', { className: 'fr-muted' }, s.litres), el('div', { className: 'fr-row' }, select(s.show, options, 'herd', draw)), el('div', { className: 'fr-card' }, chartBox));
    draw('herd');
  } catch (e) {
    root.append(el('p', { className: 'fr-error' }, fill(s.error, { message: e instanceof RpcError ? e.code : String(e) })));
  }
}

void main();
