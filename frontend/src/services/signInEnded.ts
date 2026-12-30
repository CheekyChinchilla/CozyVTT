// Whether the server has said this browser is not signed in, on a page that
// stays where it is: one holding unsaved work (services/unsavedWork.ts), or a
// form that checks the password and shows the refusal itself. The API client
// (services/api.ts) reports what each answer says of it. Editors show it with
// SignedOutNotice, other pages with SignInAgain.

/** What the server's 401 is called when nobody is signed in. A wrong password or code has another name. */
export const NOT_SIGNED_IN = 'Unauthorized';

let signedOut = false;
const listeners = new Set<() => void>();

function set(value: boolean): void {
  if (signedOut === value) return;
  signedOut = value;
  listeners.forEach((listener) => listener());
}

/** A request was refused for want of a session. */
export const reportSignedOut = (): void => set(true);

/** A request that needs a session has succeeded. */
export const reportSignedIn = (): void => set(false);

export const isSignedOut = (): boolean => signedOut;

export function subscribeSignedOut(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
