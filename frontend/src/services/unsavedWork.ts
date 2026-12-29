/**
 * Unsaved changes on screen, or a secret shown once (useShownOnce), and
 * whether the server has signed this browser out while they were there.
 *
 * A request refused for want of a session sends the page to sign-in, which
 * throws away whatever an editor holds. While any editor holds unsaved
 * changes the page stays where it is instead: the request still fails, and
 * the editors say the browser was signed out, so the changes can be saved
 * once it signs in again (in another tab; the session cookie is shared).
 *
 * While the server is making a secret, a page that has to be left waits for
 * its answer: refused, nothing is lost and the page goes; made, it is on the
 * page and holds it there.
 */

import { isPublicPath } from '@/utils/publicRoutes';

let holders = 0;
let signedOut = false;
const listeners = new Set<(signedOut: boolean) => void>();
const releaseListeners = new Set<() => void>();
let making = 0;
/** Leaves the page, once no secret is being made. */
let waitingToGo: (() => void) | null = null;

function setSignedOut(value: boolean): void {
  if (signedOut === value) return;
  signedOut = value;
  listeners.forEach((listener) => listener(value));
}

/** Held while an editor has unsaved changes. Returns the release. */
export function holdUnsavedWork(): () => void {
  holders += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders -= 1;
    // Nothing left to protect, so a later refusal goes to sign-in as usual.
    if (holders === 0) {
      setSignedOut(false);
      releaseListeners.forEach((listener) => listener());
    }
  };
}

/**
 * Hears each time the last hold is released: saved, discarded, or its editor
 * gone. Another may be taken in the same moment, so ask `hasUnsavedWork`
 * again before acting on it. Returns the way to stop hearing.
 */
export function onUnsavedWorkReleased(listener: () => void): () => void {
  releaseListeners.add(listener);
  return () => {
    releaseListeners.delete(listener);
  };
}

/**
 * Holds the page until `reading` has ended. For the account read again as the
 * server hands over a secret: its refusal may come before the secret is on
 * the page to hold it there.
 */
export function holdWhile(reading: Promise<unknown>): void {
  const release = holdUnsavedWork();
  void reading.finally(release);
}

export function hasUnsavedWork(): boolean {
  return holders > 0;
}

/** Held while the server is asked for a secret shown once. Returns the release, for once it has answered. */
export function holdWhileMaking(): () => void {
  making += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    making -= 1;
    if (making > 0) return;
    const go = waitingToGo;
    waitingToGo = null;
    go?.();
  };
}

/**
 * Leaves the page by `go`: at once, or after the answer with a secret being
 * made. It then stays with the secret on it, or where the person has gone to
 * another page meanwhile.
 */
export function goOnceAnswered(go: () => void): void {
  if (making === 0) {
    go();
    return;
  }
  const from = window.location.pathname;
  waitingToGo = () => {
    if (!hasUnsavedWork() && window.location.pathname === from) go();
  };
}

export function isSignedOut(): boolean {
  return signedOut;
}

/**
 * A save was refused for want of a session. Marks the browser signed out, as
 * long as there are unsaved changes to keep. The API client's 401 handling
 * does this for every request; an editor whose save was refused says so too,
 * so it does not depend on how that request was made.
 */
export function reportSignedOut(): void {
  if (hasUnsavedWork()) setSignedOut(true);
}

/** A request that needs a session has succeeded, so the browser is signed in. */
export function reportSignedIn(): void {
  setSignedOut(false);
}

export function subscribeSignedOut(listener: (signedOut: boolean) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** What a 401 on this page does. */
export function handleUnauthorized(pathname: string, goToSignIn: () => void): void {
  // Expected on a page anyone may open: nobody has signed in yet.
  if (isPublicPath(pathname)) return;
  if (hasUnsavedWork()) {
    reportSignedOut();
    return;
  }
  goOnceAnswered(goToSignIn);
}
