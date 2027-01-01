/**
 * A campaign's turn is given back by whoever holds it too long.
 *
 * Changes of a campaign's row, and steps of its session, are made one at a
 * time. A query that never came back kept the turn, and every later change of
 * that campaign waited for it until the server was started again.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { prisma as appPrisma } from '../../config/database';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { sessionOf, untilBlockedBy, waitingFor } from '../../__tests__/helpers/lockWaits';
import { timeBudget } from '../../__tests__/helpers/timeBudget';
import { ASKING, IN_TURN, WaitedTooLong, WAITING_TRANSACTION } from '../changeThatWaits';
import { campaignChangesWaitingFor, changeCampaignAsGm } from '../gmNow';
import { sessionStepsWaitingFor, withSessionsHeld } from '../sessionState';

jest.setTimeout(20_000);

let gmId: string;
let campaignId: string;

beforeAll(async () => {
  gmId = (await createTestUser({ displayName: 'GM' })).id;
  campaignId = (await createTestCampaign(gmId, { name: 'Turns' })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
});

afterEach(async () => {
  jest.restoreAllMocks();
  await prisma.campaign.update({ where: { id: campaignId }, data: { description: null } });
});

afterAll(async () => {
  await cleanupCampaigns([campaignId]);
  await cleanupUsers([gmId]);
  await prisma.$disconnect();
});

const sender = () => ({ campaignId, userId: gmId, role: 'GM', isSignedIn: null });
const never = () => new Promise<never>(() => undefined);
const failure = (work: Promise<unknown>) => work.then(() => 'made', (error: unknown) => error);
const description = async () => (await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } })).description;
/** The next transaction asked for never ends, as one whose connection hangs. */
const nextNeverEnds = () => jest.spyOn(appPrisma, '$transaction').mockImplementationOnce(never as never);

/** Hold the campaign's row, as another process or a deletion does, while `during` runs. */
async function whileHeld(during: (pid: number, letGo: () => void) => Promise<void>): Promise<void> {
  let letGo!: () => void;
  const free = new Promise<void>((resolve) => { letGo = resolve; });
  let held!: (pid: number) => void;
  const session = new Promise<number>((resolve) => { held = resolve; });
  const holding = prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaignId} FOR UPDATE`;
    held(await sessionOf(tx));
    await free;
  }, { timeout: 15_000 });
  try {
    await during(await session, letGo);
  } finally {
    letGo();
    await holding;
  }
}

/** A limit that is over soon, and what is given beside it. */
const SOON = { maxWait: 500, timeout: 200, workMs: 200 };
const LATE = new Error('A change was still being made when its turn was over');

describe.each<[string, (work: () => Promise<unknown>, time?: typeof WAITING_TRANSACTION) => Promise<unknown>, () => number]>([
  ['a change of the campaign’s row', (work, time) => changeCampaignAsGm(sender(), work, time), () => campaignChangesWaitingFor(campaignId)],
  ['a step of the session', async (work, time) => {
    const limits = Object.entries(time ?? {}).map(([key, ms]) => jest.replaceProperty(WAITING_TRANSACTION, key as keyof typeof WAITING_TRANSACTION, ms));
    const step = withSessionsHeld(sender(), work);
    // It has read how long it is given.
    for (const limit of limits) limit.restore();
    return step;
  }, () => sessionStepsWaitingFor(campaignId)],
])('the turn of %s', (_what, make, waiting) => {
  it('goes to the next one where one does not end, which is undone', async () => {
    jest.replaceProperty(IN_TURN, 'endMs', 100);
    let started!: () => void;
    const under = new Promise<void>((resolve) => { started = resolve; });
    const stuck = failure(make(() => { started(); return never(); }, SOON));
    await under;
    const next = make(async () => description());
    expect(waiting()).toBe(1);
    expect(await stuck).toEqual(LATE);
    expect(await next).toBeNull();
    expect(waiting()).toBe(0);
  });

  it('goes to the next one where the transaction of one never ends', async () => {
    jest.replaceProperty(IN_TURN, 'endMs', 100);
    nextNeverEnds();
    const stuck = failure(make(async () => 'made', SOON));
    const next = make(async () => 'made');
    expect(await stuck).toEqual(LATE);
    expect(await next).toBe('made');
  });

  it('is waited for with no connection held, and given up with it where the row is held for as long as they may wait', async () => {
    const opened = jest.spyOn(appPrisma, '$transaction');
    await whileHeld(async (pid) => {
      const time = { maxWait: 500, timeout: 400, workMs: 200 };
      const outcomes = Promise.all([0, 1, 2].map(() => failure(make(async () => 'made', time))));
      await untilBlockedBy(prisma, pid, 'the change');
      expect(waiting()).toBe(2);
      const asked = opened.mock.calls.length;
      const started = Date.now();
      expect((await outcomes).map((error) => error instanceof WaitedTooLong)).toEqual([true, true, true]);
      // One limit for the turn and the row: no other asks before the first has waited for the row once, and none begins a limit of its own once it has the turn.
      const given = opened.mock.calls.map(([, limits]) => limits?.timeout ?? Infinity);
      expect(Math.max(...given.slice(1))).toBeLessThanOrEqual(time.timeout - ASKING.askMs);
      expect(Date.now() - started).toBeLessThan(timeBudget(800));
      expect(opened.mock.calls.length - asked).toBeLessThan(10);
      expect(await waitingFor(prisma, pid)).toEqual([]);
    });
    expect(await make(async () => 'made')).toBe('made');
  });

  it('is kept until whoever holds the row lets it go', async () => {
    await whileHeld(async (pid, letGo) => {
      const change = make(async () => 'made');
      await untilBlockedBy(prisma, pid, 'the change');
      await new Promise((resolve) => { setTimeout(resolve, 300); });
      letGo();
      expect(await change).toBe('made');
    });
  });

  it('ends nothing but itself where a change it gave up on fails later', async () => {
    jest.replaceProperty(IN_TURN, 'endMs', 50);
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      let fail!: (error: Error) => void;
      const late = new Promise<never>((_resolve, reject) => { fail = reject; });
      expect(await failure(make(() => late, SOON))).toEqual(LATE);
      fail(new Error('Connection terminated unexpectedly'));
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.removeListener('unhandledRejection', unhandled);
    }
  });
});

it('a change that waits for a map keeps nobody from the campaign meanwhile, and is made once the map is free', async () => {
  const { id: mapId } = await prisma.map.create({ data: { campaignId, name: 'Held', imageUrl: '', baseLayerUrl: '', width: 5, height: 5, tokens: [], annotations: [] } });
  let letGo!: () => void;
  const free = new Promise<void>((resolve) => { letGo = resolve; });
  let held!: (pid: number) => void;
  const session = new Promise<number>((resolve) => { held = resolve; });
  const holding = prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Map" WHERE id = ${mapId} FOR UPDATE`;
    held(await sessionOf(tx));
    await free;
  }, { timeout: 15_000 });
  try {
    const deleting = changeCampaignAsGm(sender(), (tx) => tx.map.delete({ where: { id: mapId } }));
    await untilBlockedBy(prisma, await session, 'the deletion');
    const started = Date.now();
    await prisma.campaign.update({ where: { id: campaignId }, data: { description: 'meanwhile' } });
    // The map is let go only after this, so one kept waiting for it would wait until the holder's 15 seconds are over.
    expect(Date.now() - started).toBeLessThan(timeBudget(500));
    letGo();
    expect((await deleting).id).toBe(mapId);
  } finally {
    letGo();
    await holding;
  }
});
