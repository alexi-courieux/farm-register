// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, useEffect, useState, type RefObject } from 'react';

/** Scrolling less than this does nothing, so a shaky thumb doesn't make the bar flicker. */
const THRESHOLD = 8;

/**
 * Whether a sticky bar should get out of the way: hidden while scrolling down, back as soon as
 * the page scrolls up. Only once the page has scrolled past the bar's own place (`start`, an
 * empty element just above it): before that it isn't covering anything. Never hidden while focus
 * is inside it: a stick reader types into the search.
 */
/** Returns whether the bar is hidden, and a way to bring it back (a tag read, the filters opened). */
export function useHideOnScroll(bar: RefObject<HTMLElement | null>, start: RefObject<HTMLElement | null>): [boolean, () => void] {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const y = window.scrollY;
        const delta = y - last;
        const past = !!start.current && !!bar.current && start.current.getBoundingClientRect().top + bar.current.offsetHeight < 0;
        if (!past) {
          last = y;
          setHidden(false);
          return;
        }
        if (Math.abs(delta) < THRESHOLD) return;
        last = y;
        setHidden(delta > 0 && !bar.current?.contains(document.activeElement));
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [bar, start]);
  const show = useCallback(() => setHidden(false), []);
  return [hidden, show];
}
