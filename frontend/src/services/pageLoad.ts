import { optionalSessionStorage } from '@/utils/optionalStorage';

const LOADED_BY_APP = 'cozyvtt.loadedByApp';

/**
 * A full page load, for the API client's redirects to sign in and to the
 * pages an account must visit first. A full load also drops everything the
 * page held in memory, the cached lists included. It takes the page's place
 * in the tab's history, as the app's own redirects do. In its own module so
 * the tests can see where a page was sent without leaving it.
 */
export function loadPage(url: string): void {
  optionalSessionStorage.setItem(LOADED_BY_APP, '1');
  window.location.replace(url);
}

/** Whether the app loaded this page itself. Told once, so a reload is the person's own. */
export function takeLoadedByApp(): boolean {
  const loadedByApp = optionalSessionStorage.getItem(LOADED_BY_APP) !== null;
  optionalSessionStorage.removeItem(LOADED_BY_APP);
  return loadedByApp;
}

/** Longer than the browser takes to ask its own question, which it does before a load begins. */
const LOAD_BEGINS_MS = 1000;
let loadingAway = false;

/** The page is on its way to a full load the person was asked about, so the browser need not ask again. */
export function beginLoadingAway(): void {
  loadingAway = true;
  setTimeout(() => { loadingAway = false; }, LOAD_BEGINS_MS);
}

export const isLoadingAway = (): boolean => loadingAway;
