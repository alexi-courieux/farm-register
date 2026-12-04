// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildSampleFarm } from '../../e2e-android/sample-farm.ts';
import { recordDueSchedules } from './schedules.ts';

describe('the sample farm for trying the app', () => {
  it('records without errors, and no stock lot is ever negative, even after the app records the rations', async () => {
    const now = new Date();
    const { store, events } = await buildSampleFarm(now);
    expect(events).toBeGreaterThan(200);
    // What the app does on its first start.
    expect(await recordDueSchedules(store, now)).toBeGreaterThan(0);
    const lots = [...(store.getSnapshot().projection?.records.values() ?? [])].filter((r) => r.module_id === 'stock' && r.kind === 'stock');
    expect(lots.length).toBeGreaterThan(4);
    expect(lots.filter((l) => Number(l.data['on_hand']) < 0).map((l) => l.data['lot_number'])).toEqual([]);
  });
});
