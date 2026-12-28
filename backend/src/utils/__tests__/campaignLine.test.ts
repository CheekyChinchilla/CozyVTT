/**
 * Long work takes turns by whose campaign it is of, so that more campaigns of
 * one's own bring no more turns.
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
