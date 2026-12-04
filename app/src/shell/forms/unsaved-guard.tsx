// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * "Leave without saving?" for a form that was started and not saved: a tap on a tab, a link or the
 * Back gesture asks first (a gloved thumb easily hits the tab bar under the Save button), and
 * closing or reloading the page does too on the web.
 *
 *   const guard = useUnsavedGuard(!inDialog);
 *   <form {...guard.formProps}> … </form>   // any typing marks it started
 *   guard.markStarted()                     // for choices made with buttons (a picked animal)
 *   guard.markSaved()                       // before navigating away after a save
 *   return <>…{guard.dialog}</>;
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useBlocker } from 'react-router';
import { useConfirm } from '@/components/ConfirmDialog';

export function useUnsavedGuard(enabled = true): { formProps: { onInput: () => void; onChange: () => void }; markStarted: () => void; markSaved: () => void; dialog: ReactNode } {
  const { t } = useTranslation();
  const [confirm, dialog] = useConfirm();
  // A ref as well as state: a save navigates in the same tick that it marks the form saved.
  const startedRef = useRef(false);
  const [started, setStarted] = useState(false);
  const markStarted = useCallback(() => {
    startedRef.current = true;
    setStarted(true);
  }, []);
  const markSaved = useCallback(() => {
    startedRef.current = false;
    setStarted(false);
  }, []);

  const blocker = useBlocker(({ currentLocation, nextLocation }) => enabled && startedRef.current && currentLocation.pathname + currentLocation.search !== nextLocation.pathname + nextLocation.search);
  const asking = useRef(false);
  useEffect(() => {
    if (blocker.state !== 'blocked') {
      asking.current = false;
      return;
    }
    // Only a new block asks, not each render while it waits for the answer.
    if (asking.current) return;
    asking.current = true;
    void confirm({ title: t('guard.title'), text: t('guard.text'), action: t('guard.leave'), destructive: true }).then((leave) => (leave ? blocker.proceed() : blocker.reset()));
  }, [blocker, confirm, t]);

  useEffect(() => {
    if (!enabled || !started) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [enabled, started]);

  return { formProps: { onInput: markStarted, onChange: markStarted }, markStarted, markSaved, dialog };
}
