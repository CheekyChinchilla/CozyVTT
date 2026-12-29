// ============================================
// Pages this tab can no longer use
//
// Removed from a campaign, left it, or its campaign deleted: Back must not
// lead to it again. Whoever learns of it says so here, and the app's router
// (AppRouter.tsx) puts the next page in its place, whichever way it is left,
// and passes over any other entry of it further back. Kept with the tab,
// since its history outlives a full page load.
// ============================================

import { optionalSessionStorage } from '@/utils/optionalStorage';

const KEY = 'cozyvtt.gonePages';

function kept(): string[] {
  try {
    const paths: unknown = JSON.parse(optionalSessionStorage.getItem(KEY) ?? '[]');
    return Array.isArray(paths) ? paths.filter((path) => typeof path === 'string') : [];
  } catch {
    return [];
  }
}

const gone = new Set<string>(kept());
const keep = () => {
  if (gone.size === 0) optionalSessionStorage.removeItem(KEY);
  else optionalSessionStorage.setItem(KEY, JSON.stringify([...gone]));
};

/** The page the browser is on can no longer be used. */
export function markPageGone(): void {
  gone.add(window.location.pathname);
  keep();
}

/** The page is being opened or read again, so whether it can be used is not known. */
export function forgetGonePage(path = window.location.pathname): void {
  if (gone.delete(path)) keep();
}

/** Signed out: the next person here may be able to use them all. */
export function forgetGonePages(): void {
  gone.clear();
  keep();
}

export const isPageGone = (path = window.location.pathname): boolean => gone.has(path);
