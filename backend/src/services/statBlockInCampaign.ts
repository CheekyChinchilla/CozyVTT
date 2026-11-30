/**
 * A creature's stat block as a campaign takes it, wherever one is written:
 * a creature, a token template or a token, made or changed by a request,
 * or copied from one stored. A stat block may name its campaign's own
 * package, a disabled one included, and no other (namesAnotherPackage in
 * game-systems/registry.ts), as a creature row may (routes/creatures.ts).
 *
 * - A request's stat block naming another package has the label taken away
 *   before it is checked, so values under it are refused as values under no
 *   system are, and one without values is stored naming none: the same
 *   answer for a package installed, disabled or not, as for an id nobody
 *   installed.
 * - A copy into a campaign not on the package, and the next write of a
 *   stat block stored with another package's label before that rule, take
 *   the label away and write its values into its notes and further traits
 *   (statBlockWithValuesAsText in services/campaignImportContent.ts), as a
 *   removal and an archive import do.
 * - Values nothing here can check (checksCreatureValues in
 *   validators/statBlock.ts) that a request sends back exactly as the row
 *   holds them, under the label it is read by, are kept as stored and not
 *   checked: a save from a page that sends them back is not refused for
 *   values it did not change. Changed, they are refused.
 */

import { isDeepStrictEqual } from 'util';
import { prisma } from '../config/database';
import { namesAnotherPackage, statBlockEntry } from '../game-systems/registry';
import { normaliseGameSystem } from '../legacy/gameSystemAliases';
import { checksCreatureValues, storedStatBlockCopy } from '../validators/statBlock';
import { statBlockWithValuesAsText } from './campaignImportContent';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The game system of the campaign `campaignId`; null for none, or no such campaign. */
export async function campaignSystemOf(campaignId: string): Promise<string | null> {
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { gameSystem: true } });
  return campaign?.gameSystem ?? null;
}

/**
 * A stat block naming another package as one naming none: the label it
 * named written into its notes as "Game system: <label>", and its values
 * after it by their stored keys, as an archive import writes those of a
 * package not installed, so the notes read the same whether that package
 * is installed here or not, and a label an older version kept as any text
 * is not lost.
 */
function withoutPackage(statBlock: Record<string, unknown>): Record<string, unknown> {
  return statBlockWithValuesAsText(statBlock, null, { labelLine: true }).statBlock;
}

/**
 * The stat block a request sends, as it is checked in a campaign on
 * `campaignSystem`; `stored` is the one the row holds now (none for a new
 * row). Anything but a stat block naming another package is checked as it
 * is sent. One that sends back the label the row holds is a stat block
 * stored before the rule, and is converted (withoutPackage); any other has
 * its label taken away.
 */
export function requestedStatBlock(raw: unknown, campaignSystem: string | null, stored: unknown = undefined): unknown {
  if (!isRecord(raw) || !namesAnotherPackage(raw.gameSystem, campaignSystem)) return raw;
  if (isRecord(stored) && stored.gameSystem === raw.gameSystem) return withoutPackage(raw);
  const { gameSystem: _label, ...rest } = raw;
  return rest;
}

/**
 * A stored stat block as a copy of it is stored in a campaign on
 * `campaignSystem` (storedStatBlockCopy), converted first where it names
 * another package (withoutPackage).
 */
export function statBlockCopyIn(statBlock: unknown, campaignSystem: string | null): unknown {
  if (isRecord(statBlock) && namesAnotherPackage(statBlock.gameSystem, campaignSystem)) return storedStatBlockCopy(withoutPackage(statBlock));
  return storedStatBlockCopy(statBlock);
}

/** A request body as a route checks it, and the stat block the check keeps as the route stores it. */
export interface StatBlockRequest {
  body: unknown;
  stored<T>(checked: T): T;
}

const own = (value: Record<string, unknown>, key: string): boolean => Object.prototype.hasOwnProperty.call(value, key);

/** A stat block's label as it is read: an older version's value as its new one; undefined for none. */
function labelOf(statBlock: Record<string, unknown>): unknown {
  const label = statBlock.gameSystem;
  if (label === undefined || label === null || label === '') return undefined;
  return normaliseGameSystem(label) ?? label;
}

/**
 * Whether `raw` names the system `stored` is read as: the same label, or,
 * for a stored block that names none, the system CozyVTT ships it is read
 * as in a campaign on `campaignSystem` (statBlockEntry), which the
 * creature editors name a stat block for when it is edited.
 */
function sameLabel(raw: Record<string, unknown>, stored: Record<string, unknown>, campaignSystem: string | null): boolean {
  const sent = labelOf(raw);
  const held = labelOf(stored);
  if (sent === held) return true;
  if (held !== undefined) return false;
  const reads = statBlockEntry(campaignSystem, stored);
  return reads.kind === 'builtIn' && reads.id === sent;
}

/**
 * The values nothing here can check that `raw` sends back exactly as
 * `stored` holds them, under the label it is read by (sameLabel);
 * undefined for anything else, and for a label of a package whose values
 * the server checks on either side.
 */
function uncheckedValuesSentBack(raw: unknown, stored: unknown, campaignSystem: string | null): { values: unknown } | undefined {
  if (!isRecord(raw) || !isRecord(stored) || !own(raw, 'values') || !own(stored, 'values')) return undefined;
  if (checksCreatureValues(raw.gameSystem) || checksCreatureValues(stored.gameSystem) || !sameLabel(raw, stored, campaignSystem)) return undefined;
  return isDeepStrictEqual(raw.values, stored.values) ? { values: stored.values } : undefined;
}

/**
 * The request body `body` as a route checks it, its stat block as
 * `requestedStatBlock` makes it, and `stored` puts back, into the stat
 * block the check keeps, the values nothing here can check that the body
 * sent back unchanged, which are held back from the check. The body as it
 * is where it sends no stat block.
 */
export function statBlockRequest(body: unknown, campaignSystem: string | null, stored: unknown = undefined): StatBlockRequest {
  const asChecked = <T>(checked: T): T => checked;
  if (!isRecord(body) || !own(body, 'statBlock')) return { body, stored: asChecked };
  const raw = body.statBlock;
  const kept = isRecord(raw) && !namesAnotherPackage(raw.gameSystem, campaignSystem) ? uncheckedValuesSentBack(raw, stored, campaignSystem) : undefined;
  if (isRecord(raw) && kept !== undefined) {
    const { values: _values, ...rest } = raw;
    return {
      body: { ...body, statBlock: rest },
      stored: <T>(checked: T): T => (isRecord(checked) ? ({ ...checked, values: kept.values } as T) : checked),
    };
  }
  return { body: { ...body, statBlock: requestedStatBlock(raw, campaignSystem, stored) }, stored: asChecked };
}
