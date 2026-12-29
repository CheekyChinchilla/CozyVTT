/**
 * What a person is told when a file could not be made or fetched for them:
 * what failed, whose answer it was, and what to do next.
 *
 * The server's own refusal is said as it was sent. An answer that carries
 * none is not CozyVTT's: something in front of it, as a proxy whose backend
 * is restarting, answered in its place with a page of its own.
 */

import { apiErrorMessage, apiErrorStatus } from './errors';

export function downloadFailure(err: unknown, what: string): string {
  const said = apiErrorMessage(err);
  if (said) return said;
  const failed = `Failed to ${what}.`;
  const status = apiErrorStatus(err);
  if (status !== undefined) {
    return `${failed} Something in front of the server, such as a proxy, answered in its place (error ${status}). Try again in a moment, and tell whoever runs this server if it goes on.`;
  }
  // The browser's word for a file it could not write, as on a full disk.
  if (err instanceof DOMException) return `${failed} The file could not be written. Check that there is room for it, then try again.`;
  return `${failed} No answer came from the server. Check your connection, then try again.`;
}
