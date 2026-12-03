/**
 * The time budgets of the tests that measure work: as written on a
 * developer's machine, SLOW_RUN_FACTOR times longer on CI or under coverage.
 */

import { SLOW_RUN_FACTOR, timeBudget, timeFactor } from './helpers/timeBudget';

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
