/**
 * Who is offered Temporary HP..., and on what.
 *
 * The roster's menu and the token menu offer it by the server's rules, so
 * neither offers what the server refuses. A character's hit points are on its
 * sheet, and its owner while a player and the GM change them
 * (character.hp.temporary), as the roster's damage buttons do. A creature's
 * are its token's, and only the GM changes a token's hit points (the token
 * update route), by the system its stat block is read as
 * (creatureTemporaryHp), as its rolls are. Only in a system whose sheet
 * keeps temporary hit points (utils/rules/hitPoints), an installed package
 * among them where its hit points have a temporary part and the page holds
 * its definition, and only where there are hit points to add them to.
 */

import { CampaignRole, type NpcStatBlock, type SystemId, type Token, type TokenHp } from '@/types';
import type { CharacterHpInfo } from './characterHp';
import { grantTemporaryHitPoints } from './rules/hitPoints';
import { hitPointRules } from '@/game-systems/hitPointRules';
import { statBlockReading } from '@/game-systems/statBlockSystem';
import { normaliseGameSystem } from '@/legacy/gameSystemAliases';
import { PACKAGE_ID_PATTERN } from '@/constants/sheetLimits';

/** What Temporary HP... grants to: a character's sheet, or a creature's token. */
export type TemporaryHpTarget =
  | { kind: 'character'; characterId: string; current: number; system: SystemId | null }
  | { kind: 'token'; tokenId: string; hp: TokenHp; system: SystemId | null };

interface Viewer {
  userId: string | undefined;
  role: CampaignRole | null | undefined;
}

interface CharacterSummary {
  id: string;
  userId: string;
  gameSystem: SystemId | null;
}

const hasTemporaryHp = (system: SystemId | null | undefined): boolean => grantTemporaryHitPoints(0, 1, hitPointRules(system)) !== null;

type StatBlockLabel = Pick<NpcStatBlock, 'gameSystem' | 'values'> | null | undefined;

/**
 * The system whose hit points a creature's token's temporary ones follow:
 * the one its stat block is read as (statBlockReading) where the label or a
 * built-in campaign names it, and the campaign's where nothing does or the
 * label names another package and the stat block keeps no values;
 * undefined for a package's creature, and one the page does not hold,
 * whose hit points keep no temporary part.
 */
function creatureHitPointSystem(campaignSystem: SystemId | null | undefined, statBlock: StatBlockLabel): SystemId | null | undefined {
  // Another package's label keeping no values is read as an unlabelled
  // block is: a stat block names only its campaign's package, so such a
  // label is text an older version kept.
  const label = typeof statBlock?.gameSystem === 'string' ? normaliseGameSystem(statBlock.gameSystem) ?? statBlock.gameSystem : undefined;
  if (label !== undefined && PACKAGE_ID_PATTERN.test(label) && label !== campaignSystem && statBlock?.values === undefined) return campaignSystem ?? null;
  const reading = statBlockReading(campaignSystem, statBlock);
  if (reading.kind !== 'builtIn') return undefined;
  return reading.named ? reading.system : (campaignSystem ?? null);
}

/**
 * Whether a creature's token keeps temporary hit points: true or false by
 * the hit points of the system creatureHitPointSystem names, false for a
 * package's creature, and null where that system keeps no hit points of
 * its own, which says nothing against a token's. The server decides by the
 * same rule (creatureTemporaryHitPoints in backend/src/game-systems/registry.ts;
 * the table in test/fixtures/statBlockReadings.json holds the two together).
 */
export function creatureTemporaryHp(campaignSystem: SystemId | null | undefined, statBlock: StatBlockLabel): boolean | null {
  const system = creatureHitPointSystem(campaignSystem, statBlock);
  if (system === undefined) return false;
  const rule = hitPointRules(system).hitPoints;
  return rule === null ? null : rule.temporary;
}

/** A character's temporary hit points, when this viewer may grant them. */
export function characterTemporaryHp(
  character: CharacterSummary,
  hp: CharacterHpInfo | null | undefined,
  viewer: Viewer,
): TemporaryHpTarget | null {
  if (!hp || !hasTemporaryHp(character.gameSystem)) return null;
  const mayChange = viewer.role === CampaignRole.GM || (viewer.role === CampaignRole.PLAYER && character.userId === viewer.userId);
  if (!mayChange) return null;
  return { kind: 'character', characterId: character.id, current: hp.temp, system: character.gameSystem };
}

/**
 * A token's temporary hit points, when this viewer may grant them: its
 * character's, for a token bound to one of the campaign's, and otherwise the
 * token's own.
 */
export function tokenTemporaryHp(
  token: Token,
  campaign: { gameSystem: SystemId | null; characters?: CharacterSummary[] } | null | undefined,
  characterHp: Record<string, CharacterHpInfo>,
  viewer: Viewer,
): TemporaryHpTarget | null {
  if (token.characterId) {
    const character = campaign?.characters?.find((c) => c.id === token.characterId);
    return character ? characterTemporaryHp(character, characterHp[character.id], viewer) : null;
  }
  // By the system its stat block is read as, as Edit Token's Temp HP box is
  // (creatureTemporaryHpShown): an installed package's hit points once the
  // page holds its definition, and none for a system CozyVTT no longer
  // supports, as for no system.
  const system = creatureHitPointSystem(campaign?.gameSystem ?? null, token.statBlock);
  if (viewer.role !== CampaignRole.GM || !token.hp || system === undefined || !hasTemporaryHp(system)) return null;
  return { kind: 'token', tokenId: token.id, hp: token.hp, system };
}

/**
 * Whether Edit Token shows a creature's Temp HP box, in a campaign of
 * `campaignSystem`, for a token with stat block `statBlock` and hit points
 * `hp`. Not where the creature keeps no temporary hit points
 * (creatureTemporaryHp): a Horror d100 creature, a package's creature, and
 * one read by an installed package's hit points that have none. A system
 * that keeps no hit points of its own says nothing against a token's, so a
 * creature read by none shows it. A token that holds temporary hit points
 * shows it whatever its stat block, so they can be taken off.
 */
export function creatureTemporaryHpShown(campaignSystem: SystemId | null | undefined, statBlock: StatBlockLabel, hp: TokenHp): boolean {
  return creatureTemporaryHp(campaignSystem, statBlock) !== false || hp.temp > 0;
}
