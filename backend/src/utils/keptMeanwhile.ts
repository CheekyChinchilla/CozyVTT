/**
 * How much of this process's memory what a request brought, or an event of the
 * live table, takes once it is read. Its change may wait (utils/waitingRoom.ts)
 * and keeps what it is to change meanwhile, which is never more than came. A
 * sender may keep so much there and no more, as may everyone together.
 *
 * A megabyte of JSON can hold a few hundred thousand empty objects under a name
 * that nothing reads, which take twenty times as much in memory. Express keeps
 * a body on its request until that is answered, and a function that waits keeps
 * all it was given and has a name for, whether it reads that again or not. So
 * what came is emptied as its first change begins, which may wait. Whoever
 * makes one has read it by then, and has no name for a part of it, only for
 * what a schema made of it (keepsNoBody.test.ts).
 *
 * This goes with the request or the event wherever that goes on to, so whoever
 * makes a change need not hand it down, and so does which database it came to,
 * which a restore may have replaced by then. Something with neither, such as a
 * change the server makes at an hour of its own, keeps next to nothing.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { RequestHandler } from 'express';
import { databaseNow, databaseOf } from '../services/restoreState';
import { bytesHeld } from './bytesHeld';

/** What came, in bytes, what empties it, and which database it came to. */
const came = new AsyncLocalStorage<{ bytes: number; readonly letGo: () => void; readonly database: number }>();

/** Takes everything out of what JSON gave, for whoever still has it. */
function empty(value: unknown): void {
  if (Array.isArray(value)) value.length = 0;
  else if (typeof value === 'object' && value !== null && !ArrayBuffer.isView(value)) for (const name of Object.keys(value)) Reflect.deleteProperty(value, name);
}

/** Takes the sheet out of a checked body, whose schema leaves it as it was sent (validators/characters.ts). For its game system's own to read, and for no one to keep. */
export function takeSheet(checked: { data?: unknown }): unknown {
  const { data } = checked;
  delete checked.data;
  return data;
}

/** Run `next`, and all it goes on to, as what an event that came with `args` asks for. */
export const eventCameWith = <T>(args: readonly unknown[], next: () => T): T => came.run({ bytes: bytesHeld(args), letGo: () => { args.forEach(empty); }, database: databaseNow() }, next);

/** Has a request let go of its body as its first change begins. After the body is read, and the session, whose store answers from outside the request. */
export const bodyKeptUntilAChange: RequestHandler = (req, _res, next) => {
  const letGo = () => { empty(req.body); req.body = undefined; };
  came.run({ bytes: bytesHeld(req.body), letGo, database: databaseOf(req) }, next);
};

/** Which database the request or the event that this is asked in came to; for something with neither, the one there is. */
export const databaseCameTo = (): number => came.getStore()?.database ?? databaseNow();

/** Whether a restore has replaced the database that the request or the event this is asked in came to. What that would keep in memory is of no use then: it says nothing of the restored one. */
export const isOfADatabaseReplaced = (): boolean => databaseCameTo() !== databaseNow();

/** Count `made` among what this request's changes keep, where that is no part of its body: what was read out of a file it sent. */
export function keepsToo(made: unknown): void {
  const mine = came.getStore();
  if (mine) mine.bytes += bytesHeld(made);
}

/** Empties what came with the request or the event that this is asked in, and says how many bytes what is made of it may take: all that came. */
export function keptWhileItWaits(): number {
  const mine = came.getStore();
  mine?.letGo();
  return mine?.bytes ?? 0;
}
