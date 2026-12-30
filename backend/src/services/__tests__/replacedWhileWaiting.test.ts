/**
 * A change that came before a restore replaced the database is not made on the
 * restored one: not where it waited for a row as the load began, and not where
 * its request or its event only comes to it afterwards.
 */

import type { NextFunction, Request, Response } from 'express';
import { countAsItsSenders } from '../../middleware/itsSenders';
import { refuseWhileDatabaseIsReplaced } from '../../middleware/restoreGate';
import { prisma, createTestUser, cleanupUsers } from '../../__tests__/helpers/db';
import { takeRows } from '../../__tests__/helpers/lockWaits';
import { restored } from '../../__tests__/helpers/restored';
import { soon } from '../../__tests__/helpers/soon';
import { asWorkOf } from '../../utils/whoseWork';
import { changesWaiting, changeThatWaits, untilFree, WaitedTooLong } from '../changeThatWaits';
import { beginAsAdmin } from '../platformAdmins';
import { endRestore, RESTORING_MESSAGE, startReplacingDatabase, startRestore } from '../restoreState';
import { Refused } from '../../utils/refused';

const REFUSED = { status: 503, error: 'Service Unavailable', message: RESTORING_MESSAGE };
const answerOf = (change: Promise<unknown>) => change.then(() => 'made', (error: unknown) => (error instanceof Refused ? error.refusal : error));

/** Goes on as a request does once the gate has let it through, and its session is read. */
function requestCame<T>(next: () => T): { goOn: () => T } {
  const req = { body: {} } as Request;
  const res = {} as Response;
  let through = false;
  refuseWhileDatabaseIsReplaced(req, res, () => { through = true; });
  expect(through).toBe(true);
  return {
    goOn: () => {
      let came: { value: T } | undefined;
      const go: NextFunction = () => { came = { value: next() }; };
      countAsItsSenders(req, res, go);
      if (!came) throw new Error('The request did not go on');
      return came.value;
    },
  };
}

let userId: string;
beforeAll(async () => { userId = (await createTestUser({ displayName: 'Ada' })).id; });
afterAll(async () => { await cleanupUsers([userId]); });

const rename = jest.fn((displayName: string) => changeThatWaits(userId, (tx) => tx.user.update({ where: { id: userId }, data: { displayName } })));
const nameNow = async () => (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).displayName;

it('a change that waited for a row as the load began is refused, and not made once the restore has ended', async () => {
  const hold = takeRows(prisma, (tx) => tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId} FOR UPDATE`);
  await hold.taken();
  const answer = answerOf(rename('Changed'));
  try {
    await soon(() => changesWaiting() > 0);
    expect(changesWaiting()).toBe(1);
    await restored();
  } finally {
    await hold.letGo();
  }
  expect(await answer).toEqual(REFUSED);
  expect(await nameNow()).toBe('Ada');
});

it('a change of a request that came before the load is refused during it and after it, and one of a request that came after it is made', async () => {
  const before = requestCame(() => answerOf(rename('Changed')));
  await restored(async () => { expect(await before.goOn()).toEqual(REFUSED); });
  expect(await before.goOn()).toEqual(REFUSED);
  expect(await nameNow()).toBe('Ada');

  expect(await requestCame(() => answerOf(rename('Ada again'))).goOn()).toBe('made');
  expect(await nameNow()).toBe('Ada again');
});

it('a change of a request that came before a load that failed is refused during it, and made after it', async () => {
  const before = requestCame(() => answerOf(rename('Ada')));
  await restored(async () => { expect(await before.goOn()).toEqual(REFUSED); }, true);
  expect(await before.goOn()).toBe('made');
});

it('a change of an event of the live table that came before the load is refused after it', async () => {
  let goOn = () => {};
  const read = new Promise<void>((resolve) => { goOn = resolve; });
  const answer = asWorkOf(userId, async () => { await read; return answerOf(rename('Changed')); });
  await restored();
  goOn();
  expect(await answer).toEqual(REFUSED);
  expect(await asWorkOf(userId, () => answerOf(rename('Ada')))).toBe('made');
});

it('a change that waited in the database while it was replaced is undone, and what one begins that no transaction undoes is not refused after it', async () => {
  const came = jest.fn();
  const waitedMeanwhile = changeThatWaits(userId, async (tx, waitForTheRest) => {
    await waitForTheRest();
    await restored();
    await tx.user.update({ where: { id: userId }, data: { displayName: 'Changed' } });
    came();
  });
  expect(await answerOf(waitedMeanwhile)).toEqual(REFUSED);
  expect(came).toHaveBeenCalledTimes(1);
  expect(await nameNow()).toBe('Ada');

  await prisma.user.update({ where: { id: userId }, data: { platformRole: 'ADMIN' } });
  expect(startRestore()).toBe(true);
  try {
    expect(await answerOf(beginAsAdmin(userId, startReplacingDatabase))).toBe('made');
  } finally {
    endRestore();
  }
});

it('a write that waits for a game system package is not tried again once the load has begun', async () => {
  const busy = new Error('busy');
  const attempt = jest.fn(async () => { startReplacingDatabase(); return Promise.reject(busy); });
  expect(startRestore()).toBe(true);
  try {
    const refused = untilFree(userId, attempt, { until: Date.now() + 1_000, isHeld: (error) => error === busy });
    await expect(refused).rejects.toBeInstanceOf(WaitedTooLong);
    expect(attempt).toHaveBeenCalledTimes(1);
  } finally {
    endRestore();
  }
});
