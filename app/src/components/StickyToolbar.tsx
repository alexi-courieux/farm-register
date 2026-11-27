// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useHideOnScroll } from '@/lib/use-hide-on-scroll';
import { cn } from '@/lib/utils';

/**
 * Lets what is inside the bar (an open filter panel) stop it from sticking, so it never covers
 * the list. The page then scrolls back to the bar, so the panel opens where the farmer looks.
 */
const UnstickContext = createContext<(unstuck: boolean) => void>(() => {});
export const useUnstick = () => useContext(UnstickContext);

const typing = (el: Element | null) => !!el && (el.matches('input, textarea, select, [contenteditable="true"]') || !!el.closest('[role="dialog"]'));

/**
 * Search and filters that stay under the app header: they slide away while scrolling down the
 * list and come back on the first scroll up. A stick reader (keyboard mode) typing while focus is
 * nowhere brings the bar back and types into its search, so a read is never lost.
 */
export function StickyToolbar({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const start = useRef<HTMLDivElement>(null);
  const [unstuck, setUnstuck] = useState(false);
  const [scrolledAway, show] = useHideOnScroll(ref, start);
  const hidden = scrolledAway && !unstuck;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || e.key === ' ' || typing(document.activeElement)) return;
      const search = ref.current?.querySelector<HTMLInputElement>('input[type="search"]');
      if (!search) return;
      // Visible and focusable before the key lands: the character then goes into the search.
      flushSync(show);
      search.focus();
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [show]);

  const unstick = useCallback(
    (value: boolean) => {
      setUnstuck(value);
      if (value) {
        show();
        if (start.current && start.current.getBoundingClientRect().top < 0) start.current.scrollIntoView({ block: 'start' });
      }
    },
    [show],
  );
  const context = useMemo(() => unstick, [unstick]);

  return (
    <UnstickContext.Provider value={context}>
      <div ref={start} aria-hidden="true" style={{ scrollMarginTop: 'calc(var(--safe-top) + var(--app-header-h, 0px))' }} />
      <div
        ref={ref}
        inert={hidden}
        className={cn('z-[5] -mx-4 mb-4 space-y-2 border-b bg-background px-4 py-2 transition-transform duration-200 motion-reduce:transition-none', !unstuck && 'sticky')}
        style={{
          top: 'calc(var(--safe-top) + var(--app-header-h, 0px))',
          transform: hidden ? 'translateY(calc(-100% - var(--app-header-h, 0px)))' : undefined,
        }}
      >
        {children}
      </div>
    </UnstickContext.Provider>
  );
}
