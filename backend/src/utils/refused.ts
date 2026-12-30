/**
 * A request that is refused. What refuses one, however deep under its route,
 * throws Refused with what it is answered: a transaction that is thrown out of
 * is undone, and the route's wrapper sends the answer (middleware/route.ts).
 */

/** Why a request was refused, as it is answered. `retryAfter`: in how many seconds it may be sent again. */
export interface Refusal<Status extends number = number> {
  readonly status: Status;
  readonly error: string;
  readonly code?: string;
  readonly message: string;
  readonly retryAfter?: number;
}

export class Refused extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal.message);
  }
}

/** What the one who sent a change is told where it was not made for what it had to wait for. Each says that nothing was changed, which is so: the change was undone, or never begun. */
export const NOT_MADE = {
  yours: 'You have too many changes waiting already. This one was not made: try again in a moment.',
  everyones: 'The server has too many changes waiting already. This one was not made: try again in a moment.',
  tooLarge: 'This change is too large to wait for others just now, so it was not made. Try again in a moment.',
  tooLong: 'Someone else is changing this, so your change was not made. Try again in a moment.',
  noConnection: 'The server is busy with other requests, so your change was not made. Try again in a moment.',
} as const;

/** A change that was not made for what it had to wait for. */
export class NotMade extends Refused {
  constructor(message: string) {
    super(message === NOT_MADE.yours ? { status: 429, error: 'Too Many Requests', message } : { status: 503, error: 'Service Unavailable', message });
  }
}

/** What an event answers whose change was not made for what it had to wait for; null for any other error. */
export const notMade = (error: unknown): string | null => (error instanceof NotMade ? error.message : null);

/** What a request is answered whose turn did not come in the time it could wait, or that had no connection to the database in time. */
export const NO_TURN = {
  status: 503,
  error: 'Service Unavailable',
  message: 'The server is busy with other requests, so nothing was done. Try again in a moment.',
} as const;
