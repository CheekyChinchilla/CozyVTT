/**
 * A request judged again from its start has one limit for all of it, so that
 * none is answered after its sender has stopped waiting.
 */

import type { Response } from 'express';
import type { AuthenticatedRequest } from '../../middleware/rbac';
import { JUDGED_AGAIN_AT_MOST } from '../../websocket/mapAccess';
import { WAITING_TRANSACTION } from '../changeThatWaits';
import { JudgedByWhatWas, judgedAsItIsNow } from '../judgedAgain';

const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
const res = {} as Response;
const req = {} as AuthenticatedRequest;

afterEach(() => { jest.restoreAllMocks(); });

it('is judged again a few times, with the same limit each time, and then given up on', async () => {
  const limits: number[] = [];
  const gaveUp = jest.fn((given: Response) => given);
  const before = Date.now();
  await judgedAsItIsNow(async (_req, _res, until) => {
    limits.push(until);
    await pause(5);
    throw new JudgedByWhatWas();
  }, gaveUp)(req, res);
  expect(limits).toHaveLength(JUDGED_AGAIN_AT_MOST);
  expect(new Set(limits).size).toBe(1);
  expect(limits[0] - before).toBeGreaterThanOrEqual(WAITING_TRANSACTION.timeout);
  expect(gaveUp).toHaveBeenCalledTimes(1);
});

it('is given what was sent each time, though the time before let go of it', async () => {
  const body = { name: 'Ada', walls: [{ x: 1 }] };
  const asked = { body } as AuthenticatedRequest;
  const given: unknown[] = [];
  await judgedAsItIsNow(async (again) => {
    given.push(again.body);
    again.body = undefined;
    throw new JudgedByWhatWas();
  }, (answered) => answered)(asked, res);
  expect(given).toEqual(Array.from({ length: JUDGED_AGAIN_AT_MOST }, () => ({ name: 'Ada', walls: [{ x: 1 }] })));
  // Kept as text meanwhile.
  expect(given.slice(1)).not.toContain(body);
});

it('is not judged again once its time is over', async () => {
  jest.replaceProperty(WAITING_TRANSACTION, 'timeout', 20);
  const answer = jest.fn(async () => {
    await pause(30);
    throw new JudgedByWhatWas();
  });
  const gaveUp = jest.fn((given: Response) => given);
  await judgedAsItIsNow(answer, gaveUp)(req, res);
  expect(answer).toHaveBeenCalledTimes(1);
  expect(gaveUp).toHaveBeenCalledTimes(1);
});
