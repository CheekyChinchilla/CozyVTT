/**
 * Who is offered Temporary HP..., and on what.
 *
 * The roster's menu and the token menu offer it by the server's rules, so
 * neither offers what the server refuses. A character's hit points are on its
 * sheet, and its owner while a player and the GM change them
 * (character.hp.temporary), as the roster's damage buttons do. A creature's
 * are its token's, and only the GM changes a token's hit points (the token
 * update route). Only in a system whose sheet keeps temporary hit points
 * (utils/rules/hitPoints), an installed package among them where its hit
 * points have a temporary part and the page holds its definition, and only
 * where there are hit points to add them to.
 */

import { CampaignRole, type GameSystem, type SystemId, type Token, type TokenHp } from '@/types';
import type { CharacterHpInfo } from './characterHp';
import { grantTemporaryHitPoints } from './rules/hitPoints';
import { hitPointRules } from '@/game-systems/hitPointRules';
import { playedBuiltInSystem } from '@/constants/game-systems';

/** What Temporary HP... grants to: a character's sheet, or a creature's token. */
export type TemporaryHpTarget =
  | { kind: 'character'; characterId: string; current: number; system: SystemId | null }
  | { kind: 'token'; tokenId: string; hp: TokenHp; system: GameSystem | null };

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
  // A campaign of a system CozyVTT no longer supports, or of an installed
  // package, is played as one with none: a package says nothing of creatures.
  // TODO(play): a package campaign's creature should be offered Temporary
  // HP... by the package's hit points (hitPointRules), as Edit Token's Temp HP
  // box is (creatureTemporaryHpShown); wave 4b's package creatures align them.
  const system = playedBuiltInSystem(campaign?.gameSystem);
  if (viewer.role !== CampaignRole.GM || !token.hp || !hasTemporaryHp(system)) return null;
  return { kind: 'token', tokenId: token.id, hp: token.hp, system };
}

/**
 * Whether Edit Token shows a creature's Temp HP box, in a campaign of
 * `system`, for a token with hit points `hp`. Not where the system's hit
 * points have no temporary part: Horror d100, and an installed package whose
 * hit points have none once the page holds its definition (hitPointRules).
 * A system that keeps no hit points of its own says nothing against a
 * token's, so a campaign with none, and a package whose definition is not
 * held yet, show it. A token that holds temporary hit points shows it in any
 * system, so they can be taken off.
 */
export function creatureTemporaryHpShown(system: SystemId | null | undefined, hp: TokenHp): boolean {
  const rule = hitPointRules(system).hitPoints;
  return rule === null || rule.temporary || hp.temp > 0;
}
