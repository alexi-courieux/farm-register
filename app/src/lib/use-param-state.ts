// SPDX-FileCopyrightText: Farm Register contributors
// SPDX-License-Identifier: AGPL-3.0-only

import { useCallback, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router';

/**
 * Filters kept in the address (`?species=goat&sex=female`): Back after opening an animal
 * returns to the same list, and a link can open a list already filtered.
 */
export function useParamState(): { get: (key: string) => string; set: (updates: Record<string, string | undefined>) => void; params: URLSearchParams } {
  const [params, setParams] = useSearchParams();
  // The latest address, also between two quick changes (clear the filters, then type a search):
  // setSearchParams doesn't queue updates like setState, so each one starts from this.
  const latest = useRef(params);
  useEffect(() => {
    latest.current = params;
  }, [params]);
  const get = useCallback((key: string) => params.get(key) ?? '', [params]);
  const set = useCallback(
    (updates: Record<string, string | undefined>) => {
      const next = new URLSearchParams(latest.current);
      for (const [key, value] of Object.entries(updates)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      latest.current = next;
      setParams(next, { replace: true });
    },
    [setParams],
  );
  return { get, set, params };
}
