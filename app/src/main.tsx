// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { Capacitor } from '@capacitor/core';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import wasmUrl from 'sql.js/dist/sql-wasm.wasm?url';
import { answerBackgroundJob, isBackgroundPage, runBackgroundPage } from './data/background-sync';
import { FarmsManager } from './data/farms';
import { IndexedDbFileStore } from './data/files';
import { BUILT_IN_MODULES } from './data/modules';
import { deviceSecrets } from './data/secrets';
import { openSqlJs } from './data/sql';
import { StorageLock } from './data/storage-lock';
import { DeviceProvider } from './data/sync-context';
import { SyncEngine } from './data/sync';
import './i18n';
import { registerModuleStrings } from './i18n/modules';
import './index.css';
import { installBackButton } from './lib/back-button';
import { initTheme } from './lib/theme';
import { routes } from './routes';
import { StorageGate } from './shell/StorageGate';

registerModuleStrings(BUILT_IN_MODULES);

// After an update, a page still running the previous version can't load its lazy parts (the PDF
// maker): their files are gone. Reload once to get the new version; data is kept in the browser.
window.addEventListener('vite:preloadError', (event) => {
  try {
    const last = Number(sessionStorage.getItem('reloadedForUpdate') ?? 0);
    if (Date.now() - last < 30_000) return;
    sessionStorage.setItem('reloadedForUpdate', String(Date.now()));
  } catch {
    // No session storage: reload anyway, the error would be shown otherwise.
  }
  event.preventDefault();
  window.location.reload();
});

// Offline on the web: a service worker keeps the app shell. Not in the Android/iOS app, which
// serves its files itself: there a service worker kept serving the previous version after an
// update. Builds before 2026-11-26 registered one in the app; remove it and its caches.
// The hidden page of the Android background sync (ADR 0011) is not the app: no service worker.
const background = isBackgroundPage();
if (Capacitor.isNativePlatform()) void dropServiceWorker();
else if (background) {
  // Synced below, without showing anything.
} else if ('serviceWorker' in navigator) window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js', { scope: '/' }));

async function dropServiceWorker(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const registrations = await navigator.serviceWorker.getRegistrations();
  if (!registrations.length) return;
  await Promise.all(registrations.map((r) => r.unregister()));
  if ('caches' in window) for (const key of await caches.keys()) await caches.delete(key);
  // This page may itself have come from the old cache: load it again from the app.
  if (navigator.serviceWorker.controller) window.location.reload();
}

// The farms on this device, each in its own database, and their sync with a server (ADR 0010).
const files = new IndexedDbFileStore();
// Account tokens in the Android Keystore (ADR 0014); in a browser, in the device record.
const farms = new FarmsManager({ openDb: (data) => openSqlJs(data, wasmUrl), files, modules: BUILT_IN_MODULES, secrets: deviceSecrets(background) });
const sync = new SyncEngine(farms);

if (background) void runBackgroundPage(farms, sync);
else startApp();

function startApp(): void {
  initTheme();
  // An invitation link (/join#token=…, from the invitation email; ?token= from older emails) opens the join screen.
  const joinToken = window.location.pathname === '/join' ? (new URLSearchParams(window.location.hash.slice(1)).get('token') ?? new URLSearchParams(window.location.search).get('token') ?? undefined) : undefined;
  if (window.location.pathname === '/join') window.history.replaceState(null, '', '/');
  // One page at a time on the storage (ADR 0011): the farms load once this page has it. On
  // Android a background sync may be finishing; in a browser another tab may have the register.
  const lock = new StorageLock({ wait: Capacitor.isNativePlatform(), onRelease: () => files.freeze() });
  void lock.start();
  void lock.whenHeld().then(() => farms.init(joinToken));
  answerBackgroundJob(sync);

  const root = document.getElementById('root');
  if (!root) throw new Error('Missing #root element');
  const router = createBrowserRouter(routes);
  if (Capacitor.isNativePlatform()) installBackButton(router);

  createRoot(root).render(
    <StrictMode>
      <StorageGate lock={lock}>
        <DeviceProvider farms={farms} sync={sync} loading={<p className="p-8 text-center text-muted-foreground">…</p>}>
          <RouterProvider router={router} />
        </DeviceProvider>
      </StorageGate>
    </StrictMode>,
  );
}
