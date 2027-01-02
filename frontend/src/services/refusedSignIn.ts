// How the server says that it does not accept a live connection's sign-in.

/** The server's answer to a socket whose sign-in it does not accept. */
export function isSignInRefusal(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { message?: unknown }).message === 'Unauthorized';
}

/**
 * Whether a connection failed because the server does not accept its sign-in.
 * It says so as it refuses to open one, in the body of a 403, which a browser
 * lets a page read of a connection tried by polling: the last way tried
 * (`tryAllTransports`), and the one whose error the page is given.
 *
 * To be asked as the error is given: socket.io lets go of the answer after.
 */
export function isRefusedSignIn(error: unknown): boolean {
  const { description, context } = (error ?? {}) as { description?: unknown; context?: { responseText?: unknown } | null };
  if (description !== 403 || typeof context?.responseText !== 'string') return false;
  try {
    return isSignInRefusal(JSON.parse(context.responseText));
  } catch {
    return false;
  }
}
