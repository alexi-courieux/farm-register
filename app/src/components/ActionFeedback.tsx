// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * Feedback right next to the button that was pressed: "Saving…", then "✓ Saved" (kept until the
 * form changes again) or what went wrong. A message at the top of a long page is missed on a phone.
 */
import { CheckIcon } from 'lucide-react';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';

export type ActionState = { status: 'idle' } | { status: 'busy' } | { status: 'done'; message: string } | { status: 'error'; message: string };

export interface Action {
  state: ActionState;
  busy: boolean;
  /** Runs `fn`; it returns the success message, or throws (its message is shown). */
  run: (fn: () => Promise<string>) => Promise<void>;
  done: (message: string) => void;
  fail: (message: string) => void;
  /** Forget the last result: call it when the form is edited again. */
  reset: () => void;
}

export function useAction(): Action {
  const { t } = useTranslation();
  const [state, setState] = useState<ActionState>({ status: 'idle' });
  const run = useCallback(
    async (fn: () => Promise<string>) => {
      setState({ status: 'busy' });
      try {
        setState({ status: 'done', message: await fn() });
      } catch (err) {
        setState({ status: 'error', message: t('common.error', { message: err instanceof Error ? err.message : String(err) }) });
      }
    },
    [t],
  );
  const done = useCallback((message: string) => setState({ status: 'done', message }), []);
  const fail = useCallback((message: string) => setState({ status: 'error', message }), []);
  const reset = useCallback(() => setState((s) => (s.status === 'idle' || s.status === 'busy' ? s : { status: 'idle' })), []);
  return { state, busy: state.status === 'busy', run, done, fail, reset };
}

export function ActionFeedback({ action, className }: { action: Action; className?: string }) {
  const { t } = useTranslation();
  const { state } = action;
  // Always rendered (empty when idle) so screen readers announce each change.
  return (
    <span role={state.status === 'error' ? 'alert' : 'status'} className={cn('inline-flex items-center gap-1.5 text-base font-medium', state.status !== 'idle' && 'min-h-12', className)}>
      {state.status === 'busy' ? <span className="text-muted-foreground">{t('common.saving')}</span> : null}
      {state.status === 'done' ? (
        <span className="inline-flex items-center gap-1.5 text-green-800 dark:text-green-300">
          <CheckIcon aria-hidden="true" className="size-5" />
          {state.message}
        </span>
      ) : null}
      {state.status === 'error' ? <span className="text-destructive">{state.message}</span> : null}
    </span>
  );
}
