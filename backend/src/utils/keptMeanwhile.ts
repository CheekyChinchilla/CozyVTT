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

/** What came, in bytes, what empties it, and which database it came to. */
const came = new AsyncLocalStorage<{ bytes: number; readonly letGo: () => void; readonly database: number }>();

/**
 * What V8 gives, in bytes, each thing JSON is made of. Measured on Node 26 as
 * the heap grew by, once collected, for fifty shapes of a few hundred to four
 * thousand things read from JSON, and no less than it did for any of them.
 *
 * `object`: an object or a list before what it holds. `slot`: a place in one.
 * `text`: a string before its letters, of two bytes each. `number`: one with a
 * fraction, past 31 bits or -0, and any that has a name: V8 keeps a whole one
 * so too once anything in the process has a fraction under that name. `shape`:
 * what V8 keeps of an object's names in the order they came, which others with
 * the same share, so that ten thousand walls cost their names once and as many
 * objects with names of their own each time. `loose`: a name in an object with
 * too many for a shape, or one that is a number. `numbered`: the first of
 * those in an object.
 */
const SIZES = { object: 56, slot: 8, text: 24, number: 16, shape: 136, loose: 72, numbered: 280 };
/** How many names an object may have for V8 to keep them as a shape, which it does up to 128. */
const NAMES_IN_A_SHAPE = 100;
/** How many shapes bytesOf knows again. What a page sends has a few; past this each name counts in full, and looking keeps next to nothing itself. */
const SHAPES_KNOWN = 1_000;

/** Whether a name is a number, which V8 keeps apart from an object's others. */
const isNumbered = (name: string | undefined): boolean => name !== undefined && name >= '0' && name < ':' && String(Number(name) >>> 0) === name;

/**
 * How many bytes of memory `value` takes, by the sizes above, which is as JSON
 * gives it or as a schema made it of that. Many small things take far more
 * than their text does: `{}` is two characters, and sixty-four bytes in a list.
 */
export function bytesOf(value: unknown): number {
  let bytes = 0;
  const left: unknown[] = [value];
  /** The shapes there were, by the one each adds its last name to. */
  const shapes = new Map<string, number>();
  while (left.length > 0) {
    const one = left.pop();
    if (typeof one === 'string') bytes += SIZES.text + 2 * one.length;
    else if (typeof one === 'number') bytes += Object.is(one | 0, one) ? 0 : SIZES.number;
    else if (ArrayBuffer.isView(one)) bytes += SIZES.object + one.byteLength;
    else if (Array.isArray(one)) {
      bytes += SIZES.object + SIZES.slot * one.length;
      for (const item of one) left.push(item);
    } else if (typeof one === 'object' && one !== null) {
      const entries = Object.entries(one);
      bytes += SIZES.object + entries.length * (SIZES.slot + (entries.length > NAMES_IN_A_SHAPE ? SIZES.loose : 0));
      // V8 puts the numbers first.
      if (isNumbered(entries[0]?.[0])) bytes += SIZES.numbered;
      let shape: number | undefined = 0;
      for (const [name, item] of entries) {
        if (typeof item === 'number') bytes += SIZES.number;
        else left.push(item);
        if (isNumbered(name)) {
          bytes += SIZES.loose;
          continue;
        }
        const next = `${shape} ${name}`;
        shape = shapes.get(next);
        if (shape !== undefined) continue;
        bytes += SIZES.shape + 2 * name.length;
        if (shapes.size >= SHAPES_KNOWN) continue;
        shape = shapes.size + 1;
        shapes.set(next, shape);
      }
    }
  }
  return bytes;
}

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
export const eventCameWith = <T>(args: readonly unknown[], next: () => T): T => came.run({ bytes: bytesOf(args), letGo: () => { args.forEach(empty); }, database: databaseNow() }, next);

/** Has a request let go of its body as its first change begins. After the body is read, and the session, whose store answers from outside the request. */
export const bodyKeptUntilAChange: RequestHandler = (req, _res, next) => {
  const letGo = () => { empty(req.body); req.body = undefined; };
  came.run({ bytes: bytesOf(req.body), letGo, database: databaseOf(req) }, next);
};

/** Which database the request or the event that this is asked in came to; for something with neither, the one there is. */
export const databaseCameTo = (): number => came.getStore()?.database ?? databaseNow();

/** Whether a restore has replaced the database that the request or the event this is asked in came to. What that would keep in memory is of no use then: it says nothing of the restored one. */
export const isOfADatabaseReplaced = (): boolean => databaseCameTo() !== databaseNow();

/** Count `made` among what this request's changes keep, where that is no part of its body: what was read out of a file it sent. */
export function keepsToo(made: unknown): void {
  const mine = came.getStore();
  if (mine) mine.bytes += bytesOf(made);
}

/** Empties what came with the request or the event that this is asked in, and says how many bytes what is made of it may take: all that came. */
export function keptWhileItWaits(): number {
  const mine = came.getStore();
  mine?.letGo();
  return mine?.bytes ?? 0;
}
