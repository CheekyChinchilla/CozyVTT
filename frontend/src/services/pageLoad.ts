import { rememberMove } from '@/services/movedByApp';
import { landByRedirect } from '@/services/passOver';

/** The browser's own ways to load a page, apart so the tests can load one without leaving theirs. */
export const browserPage = {
  replace: (url: string): void => window.location.replace(url),
  reload: (): void => window.location.reload(),
};

/**
 * A full page load, for the API client's redirects to sign in and to the
 * pages an account must visit first. A full load also drops everything the
 * page held in memory, the cached lists included. It takes the place of the
 * page in the tab's history, as the app's own redirects do, and gives way as
 * they do to a Back or Forward that would lead to the page just left
 * (services/passOver.ts). In its own module so the tests can see where a page
 * was sent without leaving it.
 */
export function loadPage(url: string): void {
  // The sign-in provider's, by way of the server, is another site's page.
  if (url.startsWith('/') && !url.startsWith('/api/')) {
    if (landByRedirect(new URL(url, window.location.origin).pathname) === 'passed') return;
    rememberMove([]);
  }
  browserPage.replace(url);
}

/** Load the page the browser is on again. */
export const reloadPage = (): void => browserPage.reload();
