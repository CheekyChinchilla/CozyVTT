/**
 * How the tab that signed in again at the provider tells the one that asked
 * (components/profile/CurrentPasswordInput).
 */

const CHANNEL = 'cozyvtt.identityConfirmed';

/** Held where a password would be, so a form knows it may be sent. The server ignores it. */
export const CONFIRMED_WITH_PROVIDER = 'confirmed-with-provider';

export function announceIdentityConfirmed(): void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage('confirmed');
  channel.close();
}

/** Call `then` when another tab confirms. Answers how to stop listening. */
export function onIdentityConfirmed(then: () => void): () => void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = then;
  return () => channel.close();
}
