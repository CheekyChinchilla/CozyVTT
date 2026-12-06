/**
 * That someone has signed out in this browser. The sign-in page and the
 * front page then stay put, where they would go straight to a provider:
 * one still signed in there would sign the same person back in with no
 * password asked. It is kept for every tab, and until someone is signed in
 * again, by the provider's button or a password. Storage can be refused;
 * the pages then go on to the provider.
 */

const KEY = 'cozyvtt.signedOut';

export function rememberSignedOut(): void {
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    // Nothing is kept.
  }
}

export function hasSignedOut(): boolean {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

/** Once someone is signed in. */
export function forgetSignedOut(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}
