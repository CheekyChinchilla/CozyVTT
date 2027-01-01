/**
 * The time budgets of the tests that measure work: as written on a
 * developer's machine, SLOW_RUN_FACTOR times longer on CI or under coverage,
 * and no longer than the limit the work has where a budget is a share of one.
 */

import { SLOW_RUN_FACTOR, timeBudget, timeFactor, type timeBudgetWithin } from './helpers/timeBudget';

it('keeps a budget as written in a local run without coverage', () => {
  expect(timeFactor({})).toBe(1);
  expect(timeFactor({ CI: 'false', COZYVTT_TEST_COVERAGE: '0' })).toBe(1);
  expect(timeFactor({ CI: '' })).toBe(1);
});

it('stretches every budget on CI and under coverage', () => {
  expect(SLOW_RUN_FACTOR).toBeGreaterThan(1);
  expect(timeFactor({ CI: 'true' })).toBe(SLOW_RUN_FACTOR);
  expect(timeFactor({ CI: '1' })).toBe(SLOW_RUN_FACTOR);
  expect(timeFactor({ COZYVTT_TEST_COVERAGE: '1' })).toBe(SLOW_RUN_FACTOR);
});

it('knows in a worker whether this run collects coverage, and budgets by it', () => {
  // Instrumented code, this file's helper among it, records what runs here.
  const covered = typeof (globalThis as { __coverage__?: unknown }).__coverage__ === 'object';
  expect(process.env.COZYVTT_TEST_COVERAGE).toBe(covered ? '1' : '0');
  expect(timeBudget(100)).toBe(100 * timeFactor(process.env));
});

describe('a budget that is a share of a limit', () => {
  /** timeBudgetWithin as a run with this environment has it. */
  function withinIn(env: NodeJS.ProcessEnv): typeof timeBudgetWithin {
    const real = process.env;
    process.env = { ...real, CI: '', COZYVTT_TEST_COVERAGE: '0', ...env };
    try {
      let loaded: typeof import('./helpers/timeBudget') | undefined;
      jest.isolateModules(() => { loaded = require('./helpers/timeBudget') as typeof import('./helpers/timeBudget'); });
      if (!loaded) throw new Error('The helper was not loaded');
      return loaded.timeBudgetWithin;
    } finally {
      process.env = real;
    }
  }

  it('keeps the share as written in a local run without coverage', () => {
    expect(withinIn({})(300, 900)).toBe(300);
  });

  it.each([{ CI: 'true' }, { COZYVTT_TEST_COVERAGE: '1' }])('grows in a slow run, and no further than the limit: %o', (env) => {
    const within = withinIn(env);
    expect(within(300, 900)).toBe(900);
    expect(within(100, 900)).toBe(100 * SLOW_RUN_FACTOR);
  });
});
