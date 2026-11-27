// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Android's Back button, in the app: closes an open dialog first (which asks before
 * throwing away what was typed in it), else goes back a page (or home, when the app was
 * opened on this page), and only leaves the app from home, on a second press (a glove
 * brushing Back once shouldn't close the app). Without this, Back closed the app from
 * anywhere, losing a form.
 */
import { App } from '@capacitor/app';
import type { createBrowserRouter } from 'react-router';
import i18n from '@/i18n';

const AGAIN_MS = 2500;
let armedUntil = 0;

/** "Press Back again to leave", above the tab bar, for as long as a second press leaves. */
function showLeaveHint(): void {
  const hint = document.createElement('div');
  hint.setAttribute('role', 'status');
  hint.className = 'fixed inset-x-4 bottom-[calc(5.5rem+var(--safe-bottom))] z-50 mx-auto max-w-sm rounded-xl bg-foreground px-4 py-3 text-center text-base font-medium text-background shadow-lg';
  hint.textContent = i18n.t('app.backAgainToLeave');
  document.body.append(hint);
  setTimeout(() => hint.remove(), AGAIN_MS);
}

/** The topmost dialog closes on Escape (Radix listens on the document), like a tap beside it. */
function closeOpenDialog(): boolean {
  if (!document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) return false;
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
  return true;
}

export function installBackButton(router: ReturnType<typeof createBrowserRouter>): void {
  void App.addListener('backButton', () => {
    if (closeOpenDialog()) return;
    if (window.location.pathname === '/') {
      if (Date.now() < armedUntil) return void App.exitApp();
      armedUntil = Date.now() + AGAIN_MS;
      return showLeaveHint();
    }
    // The router numbers the app's pages in this visit; the WebView's own "can go back" missed them.
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) window.history.back();
    else void router.navigate('/', { replace: true });
  });
}
