/**
 * How the tab that signed in again at the provider tells the one that asked
 * (components/profile/CurrentPasswordInput).
 */

const CHANNEL = 'cozyvtt.identityConfirmed';

/** Held where a password would be, so a form knows it may be sent. The server ignores it. */
export const CONFIRMED_WITH_PROVIDER = 'confirmed-with-provider';

/** Tell the tab that asked whether the provider confirmed. */
export function announceIdentityConfirmed(confirmed = true): void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(confirmed ? 'confirmed' : 'failed');
  channel.close();
}

/** Call `then` when another tab confirms, or says it could not. Answers how to stop listening. */
export function onIdentityConfirmed(then: (confirmed: boolean) => void): () => void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event: MessageEvent<unknown>) => then(event.data !== 'failed');
  return () => channel.close();
}
