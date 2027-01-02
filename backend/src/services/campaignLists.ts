/**
 * The lists of campaigns: one person's, and an administrator's of them all.
 *
 * Neither has a limit on how many there are, and each campaign comes with its
 * description and its members, so they are read and written some at a time
 * (services/libraryAnswer.ts), and their ids a page at a time.
 */

import { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import type { SizedRow } from '../utils/rowsAtOnce';

/**
 * What a campaign member's account carries wherever a membership is sent:
 * the roster, the campaign fetch, the members list and a role change. Never
 * the email address: these go to every member, and a GM must not be able to
 * collect the addresses of the people at their table.
 */
export const MEMBER_USER_SELECT = { id: true, displayName: true, avatarUrl: true } as const satisfies Prisma.UserSelect;

/** How many campaigns are asked their size at a time. */
const SIZED_AT_ONCE = 200;
/** What a campaign, a member and the account of either take of the answer besides the texts counted below, in bytes. */
const CAMPAIGN_FIELDS = 800;
const MEMBER_FIELDS = 300;

/** SQL for how many bytes the campaign `c` is in a list, its members aside. */
const ITSELF = Prisma.sql`octet_length(c.name) + COALESCE(octet_length(c.description), 0) + ${CAMPAIGN_FIELDS}::int`;

/** Where a page of a list ended: the time it is in order of, and the id of that row. */
interface Place { at: Date; id: string }

/** Pages of a list in order of `at` and an id, from where each before it ended. */
async function* pagesOf(pageAfter: (place: Place) => Promise<Array<SizedRow & { place: string; at: Date }>>): AsyncGenerator<SizedRow[]> {
  let place: Place = { at: new Date(0), id: '' };
  for (;;) {
    const page = await pageAfter(place);
    if (page.length > 0) yield page;
    if (page.length < SIZED_AT_ONCE) return;
    const last = page[page.length - 1];
    place = { at: last.at, id: last.place };
  }
}

/** The campaigns `userId` is a member of, in the order they joined them. */
export const campaignsOfMember = (userId: string): AsyncGenerator<SizedRow[]> => pagesOf(({ at, id }) => prisma.$queryRaw`
  SELECT m.id AS place, m."joinedAt" AS at, c.id, (${ITSELF} + (
    SELECT COALESCE(sum(${MEMBER_FIELDS}::int + octet_length(u."displayName") + COALESCE(octet_length(u."avatarUrl"), 0) + octet_length(other."characterIds"::text)), 0)
    FROM "CampaignMembership" AS other JOIN "User" AS u ON u.id = other."userId" WHERE other."campaignId" = c.id
  ))::int AS size
  FROM "CampaignMembership" AS m JOIN "Campaign" AS c ON c.id = m."campaignId"
  WHERE m."userId" = ${userId} AND (m."joinedAt", m.id) > (${at}::timestamp(3), ${id})
  ORDER BY m."joinedAt", m.id LIMIT ${SIZED_AT_ONCE}`);

/** Those of `batch` that `userId` is still a member of, each with its members and what they are in it. */
export async function readMembersCampaigns(userId: string, batch: string[]) {
  const campaigns = await prisma.campaign.findMany({
    where: { id: { in: batch } },
    // Only the campaign's own page uses them, and gets them from GET /:campaignId.
    omit: { vibeSettings: true },
    include: {
      owner: { select: MEMBER_USER_SELECT },
      memberships: { orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }], include: { user: { select: MEMBER_USER_SELECT } } },
    },
  });
  return campaigns.flatMap((campaign) => {
    const own = campaign.memberships.find((membership) => membership.userId === userId);
    return own ? [{ ...campaign, userRole: own.role, characterIds: own.characterIds }] : [];
  });
}

/** Every campaign there is, in the order they were made. */
export const allCampaigns = (): AsyncGenerator<SizedRow[]> => pagesOf(({ at, id }) => prisma.$queryRaw`
  SELECT c.id AS place, c."createdAt" AS at, c.id, (${ITSELF})::int AS size
  FROM "Campaign" AS c WHERE (c."createdAt", c.id) > (${at}::timestamp(3), ${id})
  ORDER BY c."createdAt", c.id LIMIT ${SIZED_AT_ONCE}`);

/** Campaigns as an administrator's list has them: with their owner's address, and how much is in each. */
export const readAdminsCampaigns = (batch: string[]) => prisma.campaign.findMany({
  where: { id: { in: batch } },
  omit: { vibeSettings: true },
  include: {
    owner: { select: { id: true, displayName: true, email: true } },
    _count: { select: { memberships: true, maps: true, characters: true } },
  },
});
