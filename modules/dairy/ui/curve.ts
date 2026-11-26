// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * The dairy module's "Lactation curve" tab: plugin code, run in a sandboxed iframe like a
 * third-party plugin's (roadmap Phase 7). It sees the farm only through the RPC API, with the
 * manifest's permissions (events.read, subjects.read...), and has no network.
 *
 * Whole herd: milk sent to the tank per day, from the groups' totals when there are any (else
 * the animals' entries). One animal: its milk per day since its lactation started.
 */
import { connectToApp } from '@farm-register/module-sdk/rpc-client';
import { applyTheme, el, lineChart, select } from '@farm-register/plugin-ui';

const STRINGS = {
  en: {
    herd: 'Whole herd (tank)',
    show: 'Show',
    litresHerd: 'Milk sent to the tank per day (litres)',
    litresAnimal: 'Milk per day since the start of lactation (litres)',
    none: 'No milk recorded yet.',
    record: 'Record milk',
    chart: 'Milk per day, {{who}}',
    summary: 'Last day: {{last}} L on {{date}} · {{n}} days recorded',
    day: 'Day {{n}}',
    group: 'Group: {{name}}',
    error: "The curve couldn't be shown. Close the tab and open it again.",
  },
  fr: {
    herd: 'Tout le troupeau (tank)',
    show: 'Afficher',
    litresHerd: 'Lait livré au tank par jour (litres)',
    litresAnimal: 'Lait par jour depuis le début de la lactation (litres)',
    none: "Aucun lait enregistré pour l'instant.",
    record: 'Saisir du lait',
    chart: 'Lait par jour, {{who}}',
    summary: 'Dernier jour : {{last}} L le {{date}} · {{n}} jours enregistrés',
    day: 'Jour {{n}}',
    group: 'Lot : {{name}}',
    error: "La courbe n'a pas pu être affichée. Fermez l'onglet puis rouvrez-le.",
  },
} as const;

interface MilkEvent {
  occurred_at: string;
  subjects: { kind: string; id: string }[];
  payload: { volume_l?: number; destination?: string };
}

const DAY = 86_400_000;
const dayOf = (iso: string) => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) / DAY);
const fill = (text: string, vars: Record<string, string | number>) => text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars[k] ?? ''));

async function main() {
  const app = await connectToApp();
  const lang = app.context.language === 'fr' ? 'fr' : 'en';
  const s = STRINGS[lang];
  applyTheme(app.context.theme);
  document.documentElement.lang = lang;
  const root = el('main');
  document.body.append(root);

  try {
    const [events, animals, groups, lactations] = await Promise.all([
      app.call('events.list', { types: ['dairy.milk_recorded'] }) as Promise<unknown> as Promise<MilkEvent[]>,
      app.call('subjects.list', { kind: 'animal' }),
      app.call('subjects.list', { kind: 'group' }),
      app.call('records.query', { kind: 'lactation' }),
    ]);
    const nameOf = new Map<string, string>();
    for (const a of animals) nameOf.set(a.id, String(a.data['title'] ?? a.data['name'] ?? a.id.slice(0, 8)));
    const groupIds = new Set(groups.map((g) => g.id));
    for (const g of groups) nameOf.set(g.id, fill(s.group, { name: String(g.data['name'] ?? g.id.slice(0, 8)) }));
    const startOf = new Map(lactations.flatMap((l) => (l.subject && typeof l.data['started_at'] === 'string' ? [[l.subject, dayOf(l.data['started_at'])] as const] : [])));
    const number = new Intl.NumberFormat(lang, { maximumFractionDigits: 1 });
    const date = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short' });

    if (!events.length) {
      const button = el('button', { className: 'fr-button', type: 'button' }, s.record);
      button.addEventListener('click', () => void app.call('ui.navigate', { to: '/record' }));
      root.append(el('p', {}, s.none), button);
      return;
    }

    const recorded = [...new Set(events.flatMap((e) => e.subjects.map((x) => x.id)))].filter((id) => nameOf.has(id));
    const byGroup = events.some((e) => e.subjects.some((x) => groupIds.has(x.id)));
    const chartBox = el('div');
    const intro = el('p', { className: 'fr-muted' });

    const draw = (who: string) => {
      const perDay = new Map<number, number>();
      for (const e of events) {
        const subject = e.subjects[0]?.id ?? '';
        if (who === 'herd') {
          // The tank: groups' totals if the farm records them, else the animals' entries, never both.
          if (e.payload.destination !== 'tank' || groupIds.has(subject) !== byGroup) continue;
        } else if (subject !== who) continue;
        const d = dayOf(e.occurred_at);
        perDay.set(d, (perDay.get(d) ?? 0) + (e.payload.volume_l ?? 0));
      }
      const start = who === 'herd' ? undefined : startOf.get(who);
      const days = [...perDay.entries()].filter(([d]) => start === undefined || d >= start).toSorted((a, b) => a[0] - b[0]);
      const points = days.map(([d, y]) => ({ x: start === undefined ? d : d - start + 1, y: Math.round(y * 10) / 10 }));
      const label = who === 'herd' ? s.herd : (nameOf.get(who) ?? who);
      intro.textContent = who === 'herd' || start === undefined ? s.litresHerd : s.litresAnimal;
      const last = days.at(-1);
      // As wide as the screen allows, so text keeps its size on a phone.
      const width = Math.max(280, Math.min(800, chartBox.clientWidth || root.clientWidth || 320));
      chartBox.replaceChildren(
        points.length
          ? lineChart(points, {
              title: fill(s.chart, { who: label }),
              width,
              height: Math.round(width * 0.6),
              formatX: (x) => (start === undefined ? date.format(new Date(x * DAY)) : fill(s.day, { n: x })),
              formatY: (y) => number.format(y),
              gapOver: 1,
            })
          : el('p', { className: 'fr-muted' }, s.none),
        el('p', {}, last ? fill(s.summary, { last: number.format(last[1]), date: date.format(new Date(last[0] * DAY)), n: points.length }) : ''),
      );
    };

    const options = [{ value: 'herd', label: s.herd }, ...recorded.map((id) => ({ value: id, label: nameOf.get(id) ?? id })).toSorted((a, b) => a.label.localeCompare(b.label))];
    root.append(el('div', { className: 'fr-row' }, select(s.show, options, 'herd', draw)), intro, chartBox);
    draw('herd');
  } catch {
    root.append(el('p', { className: 'fr-error' }, s.error));
  }
}

void main();
