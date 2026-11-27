// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Light or dark look. A setting of this device only (a phone in the barn at dawn, a laptop in
 * the office), not of the farm: kept in local storage, never in the event log. "system" follows
 * the phone's own dark mode. index.html applies the same rule before the first paint.
 */
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { useSyncExternalStore } from 'react';

export type ThemePref = 'system' | 'light' | 'dark';
export type Theme = 'light' | 'dark';

const KEY = 'theme';
const THEME_COLOR: Record<Theme, string> = { light: '#3f6212', dark: '#1c1a16' };
const listeners = new Set<() => void>();
const darkQuery = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

export function getThemePref(): ThemePref {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
}

export function resolveTheme(pref: ThemePref = getThemePref()): Theme {
  if (pref !== 'system') return pref;
  return darkQuery?.matches ? 'dark' : 'light';
}

function apply() {
  const theme = resolveTheme();
  document.documentElement.classList.toggle('dark', theme === 'dark');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme]);
  // Android/iOS: the clock and battery icons follow the app's theme, not the phone's, so they
  // stay readable when someone forces dark on a light phone. "Dark" means light icons. The
  // bar's background is the page's own (body::before in index.css).
  if (Capacitor.isNativePlatform()) {
    void SystemBars.setStyle({ style: theme === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => undefined);
  }
  for (const listener of listeners) listener();
}

export function setThemePref(pref: ThemePref) {
  try {
    if (pref === 'system') localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    // No storage (private window): the choice lasts until the page is closed.
  }
  apply();
}

/** Call once at start: applies the theme and follows the phone's setting when on "system". */
export function initTheme() {
  apply();
  darkQuery?.addEventListener('change', apply);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The theme in use now ('light' or 'dark'), re-rendering when it changes. */
export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, () => resolveTheme(), () => 'light');
}

/** The saved choice, for the setting itself. */
export function useThemePref(): ThemePref {
  return useSyncExternalStore(subscribe, getThemePref, () => 'system');
}
