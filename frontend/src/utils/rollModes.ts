// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

/**
 * Rolling a d20 test in a mode: Normal, Advantage or Disadvantage, as each
 * game system names them. The roll pickers' Roll mode, a sheet's Roll mode
 * and a sheet's right-click and press-and-hold menu all roll through
 * `applyRollMode`.
 */

import { withAdvantage, withDisadvantage } from './characterRolls';
import { systemEntry } from '@/game-systems/registry';
import { STANDARD_ROLL_MODE_LABELS } from '@/game-systems/entry';

export type RollMode = 'normal' | 'advantage' | 'disadvantage';

/** The three, in the order every selector lists them. */
export const ROLL_MODES: readonly RollMode[] = ['normal', 'advantage', 'disadvantage'];

// No selector is shown for a system with no modes of its own
// (systemSupportsAdvantage), so a roll there is always Normal, and it takes
// the standard names.
export function getModeLabels(gameSystem: string | null): Record<RollMode, string> {
  return rollModesAtTheTable(gameSystem) ?? STANDARD_ROLL_MODE_LABELS;
}

/** Whether the system rolls a d20 twice for advantage or disadvantage, so the selector is shown. */
export function systemSupportsAdvantage(gameSystem: string | null): boolean {
  return rollModesAtTheTable(gameSystem) !== null;
}

/**
 * The roll modes the table rolls by: the system's entry's. An installed
 * package's are the standard names where its definition says the game
 * rolls twice for advantage (`dice.advantage`), and none where it does
 * not or the page does not hold the definition yet.
 */
function rollModesAtTheTable(gameSystem: string | null): Record<RollMode, string> | null {
  return systemEntry(gameSystem).rollModes;
}

/**
 * A d20 test (an ability check, a save, a skill, an attack) as it is rolled
 * in `mode`. 5E's advantage and disadvantage, Fantasy d20's fortune and
 * misfortune, and an installed package's advantage where it has it, roll
 * the d20 twice and keep the higher or the lower, so a leading `1d20`
 * becomes `2d20kh1` or `2d20kl1` and the purpose names the mode, which is
 * how the dice log says so. Normal, a system with no such rule (a Horror
 * d100 roll is always one d100), a roll that does not begin with one d20
 * (a package's d100 roll among them) and a roll that counts successes
 * come back as they were. The caller
 * decides what is a test: a damage roll or a hit die is never passed here.
 */
export function applyRollMode(
  expression: string,
  purpose: string,
  mode: RollMode,
  gameSystem: string | null
): { expression: string; purpose: string } {
  return applyRollModeWith(expression, purpose, mode, rollModesAtTheTable(gameSystem));
}

/**
 * A d20 test as `applyRollMode` rolls it, in a mode of `modes`, the names
 * the roll's modes go by (null where it has none, so it comes back as it
 * was). A creature's roll is rolled by the modes of the system its stat
 * block belongs to (game-systems/creatureRolls.ts), which in a campaign
 * with no system are not the campaign's.
 */
export function applyRollModeWith(
  expression: string,
  purpose: string,
  mode: RollMode,
  modes: Record<RollMode, string> | null
): { expression: string; purpose: string } {
  if (mode === 'normal' || modes === null) return { expression, purpose };
  const rolled = mode === 'advantage' ? withAdvantage(expression) : withDisadvantage(expression);
  if (rolled === expression) return { expression, purpose };
  return { expression: rolled, purpose: `${purpose} (${modes[mode]})` };
}
