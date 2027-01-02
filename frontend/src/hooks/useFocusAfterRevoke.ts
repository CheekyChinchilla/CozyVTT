import { useEffect, useRef, type RefObject } from 'react';
import type { ApiKey } from '@/types';

/**
 * After an API key is revoked, puts the keyboard on the row that took its
 * place, or the last one, or the heading over the list. The question goes with
 * the row it was asked from, so neither can have it. Give `panelRef` to what
 * holds the list and its heading, and call `revoked` as the key is taken out.
 */
export function useFocusAfterRevoke(keys: ApiKey[] | null): { panelRef: RefObject<HTMLDivElement | null>; revoked: (id: string) => void } {
  const panelRef = useRef<HTMLDivElement>(null);
  const place = useRef<number | null>(null);
  useEffect(() => {
    if (place.current === null) return;
    const rows = panelRef.current?.querySelectorAll('li');
    const next = rows?.[Math.min(place.current, rows.length - 1)] ?? panelRef.current?.querySelector('h3');
    place.current = null;
    if (!next) return;
    next.tabIndex = -1;
    next.focus();
  }, [keys]);
  return { panelRef, revoked: (id) => { place.current = keys?.findIndex((key) => key.id === id) ?? null; } };
}
