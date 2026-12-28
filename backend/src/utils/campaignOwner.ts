import { prisma } from '../config/database';
import logger from './logger';

/** How long the read of a campaign's owner is waited for, and how many campaigns' are kept: a campaign's owner stays the same. */
export const OWNER_KEPT = { atMostMs: 1_000, campaigns: 1_000 };

/** The owners read or being read, by campaign, the one read longest ago first. */
const owners = new Map<string, Promise<string | null>>();

async function readOwner(campaignId: string): Promise<string | null> {
  let overdue: NodeJS.Timeout | undefined;
  try {
    const campaign = await Promise.race([
      prisma.campaign.findUnique({ where: { id: campaignId }, select: { ownerId: true } }),
      new Promise<never>((_, reject) => { overdue = setTimeout(() => { reject(new Error('It took too long')); }, OWNER_KEPT.atMostMs); }),
    ]);
    return campaign?.ownerId ?? null;
  } catch (err) {
    logger.warn('Whose a campaign is could not be read; its work takes turns as nobody else’s', { err, campaignId });
    return null;
  } finally {
    clearTimeout(overdue);
  }
}

/** The user who owns a campaign, or the campaign's own id where that cannot be told, which is asked again the next time. */
export async function ownerOf(campaignId: string): Promise<string> {
  let asked = owners.get(campaignId);
  if (!asked) {
    asked = readOwner(campaignId);
    owners.set(campaignId, asked);
    const [oldest] = owners.keys();
    if (owners.size > OWNER_KEPT.campaigns) owners.delete(oldest);
  }
  const owner = await asked;
  if (owner === null && owners.get(campaignId) === asked) owners.delete(campaignId);
  return owner ?? campaignId;
}
