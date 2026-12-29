// Whether the server has said this browser is not signed in, on a page that
// stays where it is: a form that checks the password shows the refusal itself,
// and a page showing something once is kept (services/unsavedWork.ts). The API
// client tells it (services/api.ts); SignInAgain shows it.

/** What the server's 401 is called when nobody is signed in. A wrong password or code has another name. */
export const NOT_SIGNED_IN = 'Unauthorized';

/** Answered to anyone, so an answer says nothing about the sign-in. */
const FOR_ANYONE = /^\/api\/(?:config|setup|health|auth\/(?:registration-status|appearance|openid$|logout|forgot-password|reset-password))/;

let ended = false;
const listeners = new Set<() => void>();

function set(value: boolean): void {
  if (ended === value) return;
  ended = value;
  listeners.forEach((listener) => listener());
}

/** A request was refused with a 401, its body called `error`. */
export function heardRefusal(error: unknown): void {
  if (error === NOT_SIGNED_IN) set(true);
}

/** A request to `url` was answered as asked, which most are only for someone signed in. */
export function heardAnswer(url: string | undefined): void {
  if (url !== undefined && !FOR_ANYONE.test(url)) set(false);
}

export const signInHasEnded = (): boolean => ended;

export function onSignInEnded(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
