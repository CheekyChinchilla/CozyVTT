/**
 * A campaign's turn is given back by whoever holds it too long.
 *
 * Changes of a campaign's row, and steps of its session, are made one at a
 * time. A query that never came back kept the turn, and every later change of
 * that campaign waited for it: for the 150 seconds its transaction is given,
 * or until the server was started again where the transaction never ended.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { prisma as appPrisma } from '../../config/database';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns } from '../../__tests__/helpers/db';
import { sessionOf, untilBlockedBy } from '../../__tests__/helpers/lockWaits';
import { lockWaitRanOut } from '../../utils/errors';
import { CAMPAIGN_TURN_LIMITS, WAITING_TRANSACTION, campaignChangesWaitingFor, changeCampaignAsGm } from '../gmNow';
import { REPLACING_TRANSACTION } from '../installedGameSystems';
import { SESSION_STEP, sessionStepsWaitingFor, withSessionsHeld } from '../sessionState';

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

const sender = () => ({ campaignId, userId: gmId, role: 'GM' });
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

describe('the turn of a change of the campaign’s row', () => {
  it('goes to the next change where one does not end, which is undone', async () => {
    const limits = jest.replaceProperty(CAMPAIGN_TURN_LIMITS, 'workMs', 1_000);
    let started!: () => void;
    const under = new Promise<void>((resolve) => { started = resolve; });
    const stuck = failure(changeCampaignAsGm(sender(), async (tx) => {
      await tx.campaign.update({ where: { id: campaignId }, data: { description: 'stuck' } });
      started();
      await never();
    }));
    await under;
    // The next one is given what it always is, so a slow machine does not end it too.
    limits.restore();
    const next = changeCampaignAsGm(sender(), async () => description());
    expect(await stuck).toEqual(new Error('Making a change of a campaign took longer than 1 seconds'));
    expect(await next).toBeNull();
    expect(campaignChangesWaitingFor(campaignId)).toBe(0);
  });

  it('goes to the next change where the transaction of one never ends', async () => {
    jest.replaceProperty(WAITING_TRANSACTION, 'timeout', 100);
    jest.replaceProperty(WAITING_TRANSACTION, 'maxWait', 50);
    jest.replaceProperty(CAMPAIGN_TURN_LIMITS, 'endMs', 50);
    nextNeverEnds();
    const stuck = failure(changeCampaignAsGm(sender(), async () => 'made'));
    // It has the turn, and has read how long it is given.
    await new Promise((resolve) => { setImmediate(resolve); });
    jest.replaceProperty(WAITING_TRANSACTION, 'maxWait', 2_000);
    jest.replaceProperty(WAITING_TRANSACTION, 'timeout', 5_000);
    const next = changeCampaignAsGm(sender(), async () => 'made');
    expect(await stuck).toEqual(new Error('Waiting for a campaign took longer than 0.2 seconds'));
    expect(await next).toBe('made');
  });

  it('is not lost to the wait for whoever holds the row, however long that is beside what the change is given', async () => {
    jest.replaceProperty(CAMPAIGN_TURN_LIMITS, 'workMs', 1_000);
    jest.replaceProperty(CAMPAIGN_TURN_LIMITS, 'endMs', 500);
    await whileHeld(async (pid, letGo) => {
      const change = changeCampaignAsGm(sender(), async () => 'made');
      await untilBlockedBy(prisma, pid, 'the change');
      await new Promise((resolve) => { setTimeout(resolve, 2_000); });
      letGo();
      expect(await change).toBe('made');
    });
  });

  it('gives its connection back where the row is held for longer than any change waits', async () => {
    jest.replaceProperty(WAITING_TRANSACTION, 'timeout', 2_000);
    await whileHeld(async (pid) => {
      const change = failure(changeCampaignAsGm(sender(), async () => 'made'));
      await untilBlockedBy(prisma, pid, 'the change');
      expect(lockWaitRanOut(await change)).toBe(true);
      const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
        SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))`;
      expect(waiting).toBe(0);
    });
  });

  // The deletion of a map waits, once it has the campaign, for an update of a game system that is changing the map.
  it('is given longer than an update of a game system holds a map', () => {
    expect(CAMPAIGN_TURN_LIMITS.workMs).toBeGreaterThanOrEqual(REPLACING_TRANSACTION.timeout + 15_000);
    expect(CAMPAIGN_TURN_LIMITS.workMs).toBeLessThan(WAITING_TRANSACTION.timeout / 2);
  });

  it('ends nothing but itself where a change it gave up on fails later', async () => {
    jest.replaceProperty(CAMPAIGN_TURN_LIMITS, 'workMs', 50);
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      let fail!: (error: Error) => void;
      const late = new Promise<never>((_resolve, reject) => { fail = reject; });
      expect(await failure(changeCampaignAsGm(sender(), () => late))).toBeInstanceOf(Error);
      fail(new Error('Connection terminated unexpectedly'));
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.removeListener('unhandledRejection', unhandled);
    }
  });
});

describe('the turn of a step of the session', () => {
  it('goes to the next step where the transaction of one never ends', async () => {
    jest.replaceProperty(SESSION_STEP, 'endMs', 50);
    jest.replaceProperty(SESSION_STEP, 'timeout', 100);
    jest.replaceProperty(SESSION_STEP, 'maxWait', 50);
    nextNeverEnds();
    const stuck = failure(withSessionsHeld(campaignId, async () => 'made'));
    // It has the turn, and has read how long it is given.
    await new Promise((resolve) => { setImmediate(resolve); });
    jest.replaceProperty(SESSION_STEP, 'timeout', 5_000);
    jest.replaceProperty(SESSION_STEP, 'maxWait', 2_000);
    const next = withSessionsHeld(campaignId, async () => 'made');
    expect(await stuck).toEqual(new Error('A step of the session took longer than 0.2 seconds'));
    expect(await next).toBe('made');
    expect(sessionStepsWaitingFor(campaignId)).toBe(0);
  });

  it('gives its connection back where the row is held for longer than a step is given', async () => {
    jest.replaceProperty(SESSION_STEP, 'timeout', 2_000);
    await whileHeld(async (pid) => {
      const step = failure(withSessionsHeld(campaignId, async () => 'made'));
      await untilBlockedBy(prisma, pid, 'the step');
      expect(lockWaitRanOut(await step)).toBe(true);
    });
  });
});
