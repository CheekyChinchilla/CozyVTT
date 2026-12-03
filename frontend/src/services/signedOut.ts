/**
 * That the person in this tab has just signed out. The sign-in page then stays
 * put once, instead of going straight to a provider that would sign them in
 * again. Storage can be refused; the page then goes on to the provider.
 */

const KEY = 'cozyvtt.signedOut';

export function rememberSignedOut(): void {
  try {
    sessionStorage.setItem(KEY, '1');
  } catch {
    // Nothing is kept.
  }
}

export function hasSignedOut(): boolean {
  try {
    return sessionStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

/** Once the sign-in page has stayed for it. */
export function forgetSignedOut(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}
