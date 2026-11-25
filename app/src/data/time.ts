// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/** Local date-time helpers. Events store ISO 8601 with the device's offset, so the calendar date is the farmer's. */

const pad = (n: number, width = 2) => String(Math.abs(n)).padStart(width, '0');

/** `2025-03-01T14:05:00+01:00` for a Date, in the device's time zone. */
export function toLocalIso(date: Date): string {
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
  );
}

/** Today's date (YYYY-MM-DD) in the device's time zone. */
export function today(now: Date = new Date()): string {
  return toLocalIso(now).slice(0, 10);
}

/**
 * The occurred_at for a date picked in a form: that day at the current local time
 * (or noon for past days), so ordering within a day follows recording order.
 */
export function occurredAtFor(date: string, now: Date = new Date()): string {
  if (date === today(now)) return toLocalIso(now);
  const [y, m, d] = date.split('-').map(Number);
  return toLocalIso(new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1, 12, 0, 0));
}

/** A calendar date `days` after `date` (both YYYY-MM-DD). */
export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + days));
  return t.toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (YYYY-MM-DD), negative if `to` is earlier. */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to.slice(0, 10)}T00:00:00Z`) - Date.parse(`${from.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
}
