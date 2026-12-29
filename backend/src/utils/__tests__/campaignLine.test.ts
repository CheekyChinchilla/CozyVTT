/**
 * Long work takes turns by whose campaign it is of, so that more campaigns of
 * one's own bring no more turns, and goes by how long the line has been
 * somebody's, so that one long piece keeps nobody waiting for all of it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { cleanupCampaigns, cleanupUsers, createTestCampaign, createTestUser } from '../../__tests__/helpers/db';
import { prisma } from '../../config/database';
import { campaignLine } from '../campaignLine';
import { ownerOf, OWNER_KEPT } from '../campaignOwner';

afterEach(() => { jest.restoreAllMocks(); });

it('has one piece done for each person that waits, however many campaigns are theirs', async () => {
  const owners: Record<string, string> = { ash: 'ada', elm: 'ada', fir: 'ada', oak: 'ben' };
  const line = campaignLine(async (campaignId) => owners[campaignId]);
  const done: string[] = [];
  const piece = (of: string, what: number) => line(of, async () => {
    done.push(`${of} ${what}`);
    await new Promise((resolve) => { setImmediate(resolve); });
  });
  await Promise.all([piece('ash', 1), piece('ash', 2), piece('elm', 1), piece('fir', 1), piece('oak', 1), piece('oak', 2)]);
  expect(done).toEqual(['ash 1', 'oak 1', 'ash 2', 'oak 2', 'elm 1', 'fir 1']);
});

describe('a piece that takes long', () => {
  /** A line whose campaigns are each of somebody else, a clock its steps move on, and what was done in it in the order it was. */
  function lineOf() {
    let clock = 0;
    jest.spyOn(performance, 'now').mockImplementation(() => clock);
    const line = campaignLine(async (campaignId) => campaignId);
    const done: string[] = [];
    /** So many steps, each of which takes so many milliseconds. `meanwhile` is run in one of them. */
    const piece = (of: string, steps: number, ms: number, meanwhile: Record<number, () => void> = {}) => line(of, async (lend) => {
      for (let i = 1; i <= steps; i += 1) {
        done.push(`${of} ${i}`);
        clock += ms;
        meanwhile[i]?.();
        await new Promise((resolve) => { setImmediate(resolve); });
        await lend();
      }
    });
    return { piece, done };
  }

  it('lets whoever has had less of the line have it meanwhile, and goes on after them', async () => {
    const { piece, done } = lineOf();
    await Promise.all([piece('slow', 5, 60), piece('quick', 2, 10)]);
    // It is theirs once the slow one has had it for a tenth of a second more.
    expect(done).toEqual(['slow 1', 'slow 2', 'quick 1', 'quick 2', 'slow 3', 'slow 4', 'slow 5']);
  });

  it('lets them have it again only once it has had as much more', async () => {
    const { piece, done } = lineOf();
    await Promise.all([piece('slow', 6, 100), piece('quick', 1, 150), piece('quick', 1, 150)]);
    expect(done).toEqual(['slow 1', 'quick 1', 'slow 2', 'quick 1', 'slow 3', 'slow 4', 'slow 5', 'slow 6']);
  });

  it('waits for no more of those who came later than it would for one of them', async () => {
    const { piece, done } = lineOf();
    const later: Array<Promise<void>> = [];
    // Another account each time one is done: each counts as having had what the least of those there has.
    const comes = (n: number) => () => { if (n < 6) later.push(piece(`new${n}`, 1, 100, { 1: comes(n + 1) })); };
    await piece('slow', 5, 100, { 2: comes(1) });
    expect(done.filter((step) => step.startsWith('slow'))).toHaveLength(5);
    await Promise.all(later);
    expect(done.indexOf('slow 5')).toBeLessThan(done.indexOf('new5 1'));
  });

  it('is done to its end where the line was lent to it, so that no more than two are part done', async () => {
    const { piece, done } = lineOf();
    await Promise.all([piece('slow', 3, 100), piece('slower', 3, 100), piece('quick', 1, 10)]);
    expect(done).toEqual(['slow 1', 'slower 1', 'slower 2', 'slower 3', 'quick 1', 'slow 2', 'slow 3']);
  });

  it('is gone on with where the one it lent the line to fails', async () => {
    const { piece, done } = lineOf();
    const slow = piece('slow', 2, 100);
    const fails = piece('quick', 1, 10, { 1: () => { throw new Error('no such light'); } });
    await expect(fails).rejects.toThrow('no such light');
    await slow;
    expect(done).toEqual(['slow 1', 'quick 1', 'slow 2']);
  });
});

describe('whose a campaign is', () => {
  let userId: string;
  const campaigns: string[] = [];
  beforeAll(async () => { userId = (await createTestUser({})).id; });
  afterAll(async () => {
    await cleanupCampaigns(campaigns);
    await cleanupUsers([userId]);
  });
  const campaign = async () => {
    const { id } = await createTestCampaign(userId);
    campaigns.push(id);
    return id;
  };

  it('is read once', async () => {
    const id = await campaign();
    const read = jest.spyOn(prisma.campaign, 'findUnique');
    expect(await Promise.all([ownerOf(id), ownerOf(id)])).toEqual([userId, userId]);
    expect(await ownerOf(id)).toBe(userId);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('is nobody else’s while it cannot be read, or the read does not come back in time, and is asked again', async () => {
    const [id, slow] = [await campaign(), await campaign()];
    jest.replaceProperty(OWNER_KEPT, 'atMostMs', 50);
    let comesBack = () => { /* set below */ };
    const held = new Promise<void>((resolve) => { comesBack = resolve; });
    const asked = prisma.campaign.findUnique.bind(prisma.campaign);
    const read = jest.spyOn(prisma.campaign, 'findUnique')
      .mockImplementationOnce(() => { throw new Error('the database went away'); })
      .mockImplementationOnce((of) => {
        const answer = asked(of);
        const then = answer.then.bind(answer);
        answer.then = async (...next) => { await held; return then(...next); };
        return answer;
      });
    expect(await ownerOf(id)).toBe(id);
    expect(await ownerOf(slow)).toBe(slow);
    comesBack();
    jest.replaceProperty(OWNER_KEPT, 'atMostMs', 5_000);
    expect(await Promise.all([ownerOf(id), ownerOf(slow)])).toEqual([userId, userId]);
    expect(await ownerOf('no-such-campaign')).toBe('no-such-campaign');
    expect(read).toHaveBeenCalledTimes(5);
  });
});
