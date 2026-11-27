// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Phone notifications for reminders (Android/iOS app only; the web shows them on the home page).
 * Whenever the reminders change, the pending notifications are replaced: one per upcoming
 * reminder, or per group of them (a whole group's booster), at 8:00 on its first due day.
 * Nothing leaves the phone.
 */
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { groupReminders } from '@farm-register/core';
import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useReminders, useReminderText } from './Reminders';

const MAX = 50;

/** A stable 31-bit id for a reminder key (notification ids are integers). */
export function notificationId(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (Math.imul(31, h) + key.charCodeAt(i)) | 0;
  return Math.abs(h) % 2_147_483_647 || 1;
}

export function useReminderNotifications(): void {
  const { t } = useTranslation();
  const reminders = useReminders();
  const text = useReminderText();
  // What to schedule, as a string, so the effect runs only when it actually changes.
  const groups = useMemo(() => groupReminders(reminders), [reminders]);
  const planned = JSON.stringify(
    groups.slice(0, MAX).map((g) => {
      const first = g.reminders[0];
      const one = g.reminders.length === 1 && first?.animal_id;
      return { id: notificationId(g.key), due: g.due, title: t('reminders.title'), body: first ? text(first, g.reminders.length) : '', path: one ? `/animals/${first.animal_id}` : '/' };
    }),
  );

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let cancelled = false;
    void (async () => {
      try {
        const list = JSON.parse(planned) as { id: number; due: string; title: string; body: string; path: string }[];
        const permission = await LocalNotifications.checkPermissions();
        if (list.length && permission.display === 'prompt') await LocalNotifications.requestPermissions();
        if ((await LocalNotifications.checkPermissions()).display !== 'granted' || cancelled) return;
        const pending = await LocalNotifications.getPending();
        if (pending.notifications.length) await LocalNotifications.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
        const now = Date.now();
        const notifications = list.flatMap((n) => {
          const [y, m, d] = n.due.split('-').map(Number);
          const at = new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1, 8, 0, 0);
          return at.getTime() > now ? [{ id: n.id, title: n.title, body: n.body, schedule: { at, allowWhileIdle: true }, extra: { path: n.path } }] : [];
        });
        if (notifications.length && !cancelled) await LocalNotifications.schedule({ notifications });
      } catch {
        // Notifications are a convenience: the reminders stay on the home page.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [planned]);
}
