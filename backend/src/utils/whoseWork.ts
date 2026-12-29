/**
 * Whose work the code that is running does: the signed-in person whose request
 * or live event it is of. It goes with the work through whatever that awaits,
 * so that what everybody shares, the connections to the database above all,
 * can be shared out between people where it is taken (config/sharedPool.ts).
 * The reader of uploads keeps it too, for what is done once one has arrived.
 */

import { AsyncLocalStorage } from 'async_hooks';

const person = new AsyncLocalStorage<string>();

/** Run `work`, and whatever it starts, as this person's. */
export const asWorkOf = <T>(userId: string, work: () => T): T => person.run(userId, work);

/** Whose work this is, or undefined for nobody's: a sign-in, or what the server does by itself. */
export const whoseWork = (): string | undefined => person.getStore();
