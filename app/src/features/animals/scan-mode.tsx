// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

/**
 * "Scan mode" for a stick reader paired as a keyboard: the search field takes focus as soon as the
 * screen opens (the reader types into it) and the on-screen keyboard stays away. A per-device
 * choice: on a phone without a reader the keyboard would only get in the way.
 */
import { ScanLine } from 'lucide-react';
import { useEffect, useRef, useState, type FocusEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';

const KEY = 'farm-register.scan-mode';

export function useScanMode(): [boolean, () => void] {
  const [on, setOn] = useState(() => {
    try {
      return localStorage.getItem(KEY) === '1';
    } catch {
      return false;
    }
  });
  const toggle = () => {
    setOn(!on);
    try {
      localStorage.setItem(KEY, on ? '0' : '1');
    } catch {
      // Blocked storage: the choice only lasts until the page closes.
    }
  };
  return [on, toggle];
}

/**
 * Props for the search field: focused when scan mode is on, on arrival and when it is switched on,
 * and again when a tap on empty space takes the focus away (the reader would type into nothing).
 * A tap on another field or button keeps the focus where the person put it.
 */
export function useScanFocus(on: boolean) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (on) ref.current?.focus();
  }, [on]);
  return {
    ref,
    onBlur: (e: FocusEvent<HTMLInputElement>) => {
      if (on && !e.relatedTarget) setTimeout(() => ref.current?.focus(), 0);
    },
  };
}

export function ScanModeToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  return (
    <Button type="button" variant={on ? 'default' : 'outline'} className="shrink-0" aria-pressed={on} onClick={onToggle} title={t('scan.help')}>
      <ScanLine aria-hidden="true" />
      {t(on ? 'scan.on' : 'scan.off')}
    </Button>
  );
}
