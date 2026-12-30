/**
 * A request that is refused. What refuses one, however deep under its route,
 * throws Refused with what it is answered: a transaction that is thrown out of
 * is undone, and the route's wrapper sends the answer (middleware/route.ts).
 */

/** Why a request was refused, as it is answered. `retryAfter`: in how many seconds it may be sent again. */
export interface Refusal<Status extends number = number> {
  readonly status: Status;
  readonly error?: string;
  readonly code?: string;
  readonly message: string;
  /** What else the answer says, such as what is wrong with each part of a sheet. */
  readonly details?: Readonly<Record<string, unknown>>;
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
  tooLong: 'Someone else is changing this, so your change was not made. Try again in a moment.',
  noConnection: 'The server is busy with other requests, so your change was not made. Try again in a moment.',
} as const;

/** After how many seconds a request may be sent again that had no connection to the database in time. */
export const ASK_AGAIN_SECONDS = 5;

/** A change that was not made for what it had to wait for. */
export class NotMade extends Refused {
  constructor(message: string) {
    if (message === NOT_MADE.yours) super({ status: 429, error: 'Too Many Requests', message });
    else super({ status: 503, error: 'Service Unavailable', message, ...(message === NOT_MADE.noConnection && { retryAfter: ASK_AGAIN_SECONDS }) });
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

/**
 * What a signed-in user is told when they are not a member of the campaign a
 * route names: the 403 the membership check answers, the map routes' own
 * checks (routes/maps.ts), the leave route's answer when a removal wins the
 * race with the leave (routes/campaigns.ts), and the live table's refusal to
 * join (websocket/auth.ts).
 */
export const NOT_A_MEMBER_MESSAGE = 'You are not a member of this campaign';
export const NOT_A_MEMBER = { status: 403, error: 'Forbidden', message: NOT_A_MEMBER_MESSAGE } as const;

/** What anyone but the GM is told by a route that is the GM's: requireGM, and a map's change whose sender handed the role over while it waited (routes/maps.ts). */
export const GM_ROLE_NEEDED_MESSAGE = 'This action requires the GM role';
export const GM_ROLE_NEEDED = { status: 403, error: 'Forbidden', message: GM_ROLE_NEEDED_MESSAGE } as const;
