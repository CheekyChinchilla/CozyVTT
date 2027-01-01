/**
 * The time a test gives work it measures.
 *
 * A budget is written for a developer's machine running the suite without
 * coverage, with room for a loaded one. CI's runner is slower, and the
 * backend's coverage counts every line as it runs: there, three of the
 * backend's budgets were overrun by up to about twice (510 ms against 250,
 * 591 against 500 and 1,189 against 1,000). On CI or under the backend's
 * coverage every budget is multiplied by SLOW_RUN_FACTOR, twice the largest
 * overrun seen, since one run is one sample. A run without coverage on a
 * developer's machine keeps the budget as written, so work that has grown
 * slower still fails there, and work grown by an order of magnitude fails
 * everywhere.
 *
 * Only a budget for how long work takes goes through timeBudget. A bound
 * that must stay under a time something else sets keeps its number: a lock
 * held for a known time, a timeout of the app's, or the time the slow
 * version took. Stretched, it would let through what it is there to catch.
 * Work that must end inside such a time and is asked to leave room in it on a
 * developer's machine, a third of it say, has that share as its budget through
 * timeBudgetWithin: a slow run may use up the room, and never more than the
 * time itself.
 *
 * GitHub's runners set CI. The backend's jest.globalSetup.ts sets
 * COZYVTT_TEST_COVERAGE for a run with coverage, and its workers inherit it;
 * the frontend's coverage, read from the engine's own counters, costs
 * little, and nothing sets it there. The frontend holds the same file, for
 * the tests both projects share (keepInStep.test.ts).
 */

export const SLOW_RUN_FACTOR = 4;

/** What every budget is multiplied by in a run with this environment. */
export function timeFactor(env: Record<string, string | undefined>): number {
  const slow = /^(1|true)$/i.test(env.CI ?? '') || env.COZYVTT_TEST_COVERAGE === '1';
  return slow ? SLOW_RUN_FACTOR : 1;
}

// Read through globalThis: the frontend's code is typed without Node's.
const FACTOR = timeFactor((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env ?? {});

/** What a budget of `ms`, written for a developer's machine, gives in this run. */
export function timeBudget(ms: number): number {
  return ms * FACTOR;
}

/** What a budget of `ms` gives in this run, where the work has `limit` at most in any: a share of a timeout of the app's, and that timeout. */
export function timeBudgetWithin(ms: number, limit: number): number {
  return Math.min(timeBudget(ms), limit);
}
