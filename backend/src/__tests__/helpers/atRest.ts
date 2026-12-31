/**
 * When the server has done all it was asked, and has nothing left to send.
 *
 * A test that asks what somebody is *not* sent has to know when it may stop
 * listening. These are all the ways the server goes on after an event or a
 * request, and it is at rest once there is none of them:
 *
 * - a live message whose handler is not done, or a request not answered
 *   (utils/underWay.ts);
 * - work nobody waits for, from the moment it is asked for: the map sent again
 *   a moment after a change, the order of a fight, news kept for later
 *   (utils/backgroundWork.ts);
 * - a timer that is due soon, whoever set it: the next frame of a drag, and
 *   anything sent late that is counted nowhere;
 * - a query, or a connection, that the database has not answered, whoever
 *   asked for it: work that was begun and is counted nowhere.
 *
 * The timers and the queries are seen from watchTheServer on, which
 * createWsTestServer calls.
 */

import { performance as loop } from 'perf_hooks';
import { Client } from 'pg';
import { backgroundWork } from '../../utils/backgroundWork';
import { bytesUnderWay } from '../../utils/underWay';
import { ON_ITS_WAY_MS } from './soon';

/**
 * The longest wait of a timer that is waited for: `any` timer's, and that of
 * one the process stays up for. The server does not stay up for those that let
 * go of something it kept for a second or more. The rest of the longer ones
 * are limits, or are counted as work of their own.
 */
const DUE_SOON_MS = { any: 900, staysUpFor: 2_000 };

/** How many turns of the event loop in a row have to find nothing under way: one piece of work may start the next in the turn after its own. */
const TURNS = 5;

// The timers' own, taken before they are watched or a test puts fake ones in their place.
const [setTimer, clearTimer, nextTurn] = [globalThis.setTimeout, globalThis.clearTimeout, globalThis.setImmediate];

/** Every timer that has not run, and its wait in milliseconds. */
const timers = new Map<unknown, { timer: NodeJS.Timeout; ms: number }>();
let queries = 0;
let isWatching = false;

/** How many timers wait that are due soon. */
const dueSoon = (): number => [...timers.values()].filter(({ timer, ms }) => ms <= DUE_SOON_MS.any || (ms <= DUE_SOON_MS.staysUpFor && timer.hasRef())).length;

/** How many wait that are due before any limit runs out, for one who holds the server up. */
const dueShortly = (): number => [...timers.values()].filter(({ ms }) => ms <= DUE_SOON_MS.any).length;

/** Knows the timers that wait, from now on. */
function watchTimers(): void {
  const watched = <Args extends unknown[]>(call: (...args: Args) => void, ms?: number, ...args: Args): NodeJS.Timeout => {
    const timer = setTimer(() => {
      timers.delete(timer);
      call(...args);
    }, ms);
    timers.set(timer, { timer, ms: Number(ms) || 0 });
    return timer;
  };
  // With what util.promisify asks of the timers' own.
  globalThis.setTimeout = Object.defineProperties(watched, Object.getOwnPropertyDescriptors(setTimer)) as typeof setTimeout;
  globalThis.clearTimeout = (timer) => {
    timers.delete(timer);
    clearTimer(timer);
  };
}

/** Counts what the database has been asked and has not answered, from now on: a query, or a connection, which is opened again after a while without one. */
function watchQueries(): void {
  for (const method of ['connect', 'query'] as const) {
    const ask = Client.prototype[method];
    Object.assign(Client.prototype, {
      [method](this: Client, ...args: unknown[]): unknown {
        queries += 1;
        const answered = () => { queries -= 1; };
        // Asked with a callback, or for a promise.
        const callback = args.at(-1);
        if (typeof callback === 'function') {
          args[args.length - 1] = (...answer: unknown[]) => {
            answered();
            Reflect.apply(callback, undefined, answer);
          };
        }
        const answer: unknown = Reflect.apply(ask, this, args);
        if (answer instanceof Promise) void answer.then(answered, answered);
        return answer;
      },
    });
  }
}

/** See the timers and the queries of this test file from now on. */
export function watchTheServer(): void {
  if (isWatching) return;
  isWatching = true;
  watchTimers();
  watchQueries();
}

/** What the server is still at, in words for a message. */
export function stillAtWork(): string[] {
  const due = dueSoon();
  return [
    ...(bytesUnderWay() > 0 ? ['a live message being handled, or a request being answered'] : []),
    ...backgroundWork.underWay,
    ...(due > 0 ? [`${due} timers due soon`] : []),
    ...(queries > 0 ? [`${queries} queries of the database`] : []),
  ];
}

/**
 * Wait until the server is at rest. Fails where it is not in as long as anything
 * takes (ON_ITS_WAY_MS): a test that keeps it from going on, with a lock or a
 * read it holds, has to ask something else.
 */
export async function atRest(): Promise<void> {
  const until = performance.now() + ON_ITS_WAY_MS;
  for (let still = 0; still < TURNS;) {
    const work = stillAtWork();
    if (work.length > 0 && performance.now() > until) throw new Error(`The server was still at work after ${ON_ITS_WAY_MS} ms: ${work.join('; ')}`);
    still = work.length === 0 ? still + 1 : 0;
    await new Promise<void>((resolve) => {
      if (work.length === 0) nextTurn(resolve);
      else setTimer(resolve, 2);
    });
  }
}

/** How long the server has to have nothing to do before it is taken to be held up, and how much of that it may be busy between two looks, which the looks themselves take. */
const [STANDSTILL_MS, BUSY_MS] = [100, 5];

/**
 * The same while a test holds the server up, by a read, a turn or room that it
 * lets go of afterwards: wait until the server gets no further by itself. For
 * STANDSTILL_MS no timer waits that is due before its limits run out, no query
 * is being answered and the process is idle, so all the server did besides
 * what is held has been done and sent. Work it is busy with starts that time
 * again, however slow the machine is.
 */
export async function atAStandstill(): Promise<void> {
  const until = performance.now() + ON_ITS_WAY_MS;
  let last = loop.eventLoopUtilization();
  for (let idleMs = 0; idleMs < STANDSTILL_MS;) {
    if (performance.now() > until) throw new Error(`The server was not at a standstill after ${ON_ITS_WAY_MS} ms: ${stillAtWork().join('; ')}`);
    await new Promise<void>((resolve) => { setTimer(resolve, 2); });
    const now = loop.eventLoopUtilization();
    const { idle, active } = loop.eventLoopUtilization(now, last);
    last = now;
    idleMs = dueShortly() > 0 || queries > 0 || active > BUSY_MS ? 0 : idleMs + idle;
  }
}
