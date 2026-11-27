// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * "Are you sure?" in the app's own dialog, instead of the browser's OK / Cancel box: big
 * buttons, the action named on its button (not "OK"), translated, and the same order everywhere
 * (Cancel, then the action).
 *
 *   const [confirm, confirmDialog] = useConfirm();
 *   if (await confirm({ text, action: t('…') , destructive: true })) remove();
 *   return <>…{confirmDialog}</>;
 */
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';

export interface ConfirmOptions {
  /** The question, as a short title. */
  title: string;
  /** What will happen, in a sentence or two. */
  text?: string;
  /** The action's button, named for what it does ("Remove the account"). */
  action: string;
  /** Removes or blocks something: a red button. */
  destructive?: boolean;
}

export function useConfirm(): [(options: ConfirmOptions) => Promise<boolean>, ReactNode] {
  const { t } = useTranslation();
  const [options, setOptions] = useState<ConfirmOptions>();
  const resolver = useRef<(ok: boolean) => void>(undefined);

  const confirm = useCallback(
    (next: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        resolver.current?.(false);
        resolver.current = resolve;
        setOptions(next);
      }),
    [],
  );
  const close = (ok: boolean) => {
    resolver.current?.(ok);
    resolver.current = undefined;
    setOptions(undefined);
  };

  const dialog = (
    <Dialog open={!!options} onOpenChange={(open) => (open ? undefined : close(false))}>
      {options ? (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{options.title}</DialogTitle>
            {options.text ? <DialogDescription>{options.text}</DialogDescription> : null}
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="button" variant={options.destructive ? 'destructive' : 'default'} onClick={() => close(true)}>
              {options.action}
            </Button>
          </DialogFooter>
        </DialogContent>
      ) : null}
    </Dialog>
  );
  return [confirm, dialog];
}
