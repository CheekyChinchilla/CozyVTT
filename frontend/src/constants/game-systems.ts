/**
 * Game Systems Constants
 * Display labels, descriptions, and form options for game systems, each read
 * from the system's entry in the registry (game-systems/registry.ts), which
 * is where a label, a tint or a description is written.
 */

import type { CampaignMap, GameSystem, SystemId } from '../types';
import { NO_SYSTEM, builtInEntries, isBuiltInSystem, isKnownSystem, perSystem, systemEntry, type SystemTint } from '../game-systems/registry';
import { PACKAGE_ID_PATTERN } from './sheetLimits';

export { PACKAGE_TINTS } from '../game-systems/entry';
export { packageShortLabel } from '../game-systems/installedSystems';

/**
 * Display labels for each game system
 */
export const GAME_SYSTEM_LABELS: Record<GameSystem, string> = perSystem((entry) => entry.label);

/**
 * Short display labels for each game system
 */
export const GAME_SYSTEM_SHORT_LABELS: Record<GameSystem, string> = perSystem((entry) => entry.shortLabel);

/**
 * The tint each system's badge is drawn in, wherever a system is labelled.
 */
export const GAME_SYSTEM_TINTS: Record<GameSystem, SystemTint> = perSystem((entry) => entry.tint);

/**
 * Descriptions for each game system
 */
export const GAME_SYSTEM_DESCRIPTIONS: Record<GameSystem, string> = perSystem((entry) => entry.description);

/**
 * Get display label for a game system
 * @param gameSystem - The game system enum value
 * @param useShort - Whether to use short label (default: false)
 * @returns The display label
 */
export function getGameSystemLabel(
  gameSystem: GameSystem | null,
  useShort: boolean = false
): string {
  if (!gameSystem) {
    return 'No System Selected';
  }
  return useShort
    ? GAME_SYSTEM_SHORT_LABELS[gameSystem]
    : GAME_SYSTEM_LABELS[gameSystem];
}

/**
 * Whether `code` names one of the game systems CozyVTT ships. An installed
 * package's id is not one; nor is the value of a system CozyVTT no longer
 * supports, or one a file made on another instance names.
 */
export function isGameSystem(code: unknown): code is GameSystem {
  return isBuiltInSystem(code);
}

/**
 * Whether a character, template or campaign has a game system the page can
 * answer for (one CozyVTT ships, or an installed package it holds), or none:
 * what can be used or published as a template. The value of a system
 * CozyVTT no longer supports is neither, and its sheet is shown read-only.
 */
export function isSupportedOrNoSystem(code: unknown): boolean {
  return !code || isKnownSystem(code);
}

/**
 * Whether a character's sheet is one CozyVTT draws itself: a built-in
 * system's, or a Flexible one. An installed package's sheet opens read-only,
 * as an unsupported system's does, until the page draws a package's sheet.
 */
export function isBuiltInOrNoSystem(code: unknown): boolean {
  return !code || isGameSystem(code);
}

/**
 * Whether `code` is a value an installed package's id can be: 3 to 40
 * lowercase letters, digits and hyphens. The value of a system an older
 * version had, written in capitals, is not, nor is a system CozyVTT ships;
 * the page asks the server for no package by such a value.
 */
export function canNamePackage(code: unknown): code is string {
  return typeof code === 'string' && !isBuiltInSystem(code) && PACKAGE_ID_PATTERN.test(code);
}

/** What a character, template or campaign with no game system is called. */
export const FLEXIBLE_SYSTEM_LABEL = NO_SYSTEM.label;

/** What a game system code this build does not know is called, wherever a system is named. */
export const UNSUPPORTED_SYSTEM_LABEL = 'Unsupported system';

/** The line over the sheet of a character whose game system this build does not know. */
export const UNSUPPORTED_SYSTEM_NOTICE =
  'This character was made for a game system CozyVTT no longer supports. Its data is kept; you can export or delete it.';

/** The same line over a template's sheet: a template has no Export. */
export const UNSUPPORTED_SYSTEM_TEMPLATE_NOTICE =
  'This template was made for a game system CozyVTT no longer supports. Its data is kept; you can delete it.';

/**
 * Why the page shows a sheet as stored, read-only, in place of the sheet of
 * its game system:
 * - `retired`: the value names no system CozyVTT has, nor can name a
 *   package: a system an older version had, or one a file from elsewhere names;
 * - `notInstalled`: a package the server has no definition of for this
 *   reader (it answered 404): not installed here, or one it could not load;
 * - `unreadable`: a package whose definition did not reach the page, or
 *   reached it and could not be read here.
 */
export type UnsupportedSheetReason = 'retired' | 'notInstalled' | 'unreadable';

/**
 * The line over a sheet shown read-only for `reason`, naming a template as
 * one. `systemName` is the package's name where the page has it, which only
 * the `unreadable` line names: it is a stranger's text, shown as text.
 */
export function unsupportedSheetNotice(reason: UnsupportedSheetReason, isTemplate: boolean, systemName: string | null = null): string {
  const subject = isTemplate ? 'template' : 'character';
  const youCan = isTemplate ? 'you can delete it' : 'you can export or delete it';
  switch (reason) {
    case 'retired':
      return isTemplate ? UNSUPPORTED_SYSTEM_TEMPLATE_NOTICE : UNSUPPORTED_SYSTEM_NOTICE;
    case 'notInstalled':
      return `This ${subject} was made for a game system that is not installed on this server, or that the server could not load. Its data is kept; ${youCan}.`;
    case 'unreadable': {
      const system = systemName ? `game system, ${systemName},` : 'game system';
      return `The sheet of this ${subject}'s ${system} could not be loaded, so its data is shown as stored and cannot be changed here. Nothing has been changed.`;
    }
  }
}

/**
 * The name to show for a character's or campaign's game system: its label
 * (an installed package's name), Flexible for none, and Unsupported system
 * for a code the page cannot answer for.
 */
export function gameSystemName(gameSystem: SystemId | null | undefined): string {
  if (!gameSystem) return FLEXIBLE_SYSTEM_LABEL;
  return isKnownSystem(gameSystem) ? systemEntry(gameSystem).label : UNSUPPORTED_SYSTEM_LABEL;
}

/**
 * A campaign's game system as the app plays it: a built-in system or an
 * installed package the page holds, and none for any other code, so such a
 * campaign's characters, rolls and starting sheets are those of a campaign
 * with no system.
 */
export function playedGameSystem(gameSystem: SystemId | null | undefined): SystemId | null {
  return gameSystem && isKnownSystem(gameSystem) ? gameSystem : null;
}

/**
 * The game system a character must have to be made in, or join, a campaign
 * of `campaignSystem`: the campaign's own when it is a built-in system or
 * an installed package's id, whether or not the page holds the package (a
 * disabled one is not listed, and its definition is fetched for a sheet
 * made there). The server compares the stored values
 * (utils/gameSystemCompatibility.ts), and for these the answers agree.
 *
 * Any other value is answered as none, where the server would ask for a
 * character of that value. No campaign holds one: the server refuses such
 * a value on input, an archive naming one imports with no system, and
 * 1.7.0's migration cleared the one value older versions could store.
 */
export function campaignCharacterSystem(campaignSystem: SystemId | null | undefined): SystemId | null {
  return canNamePackage(campaignSystem) ? campaignSystem : playedGameSystem(campaignSystem);
}

/**
 * A campaign's game system as the table plays it: a built-in system, and
 * none for anything else. The Creature Library's list plays an installed
 * package as no system until the creatures learn a package's rules; the
 * stat block screens are handed the campaign's own system: the creature
 * editors play a package as none, and a creature's stat block is shown, and
 * its Roll... offered, as the system its label names, or as the campaign's
 * (game-systems/statBlockSystem.ts). A package
 * character's temporary hit points, and a creature token's (Edit Token's
 * Temp HP box and the token menu's Temporary HP...), follow the package's
 * hit points (game-systems/hitPointRules.ts, utils/temporaryHp.ts), and the
 * token editor's conditions and the map's condition badges its entry
 * (utils/conditions.ts).
 */
export function playedBuiltInSystem(gameSystem: SystemId | null | undefined): GameSystem | null {
  return isGameSystem(gameSystem) ? gameSystem : null;
}

/**
 * The line under a diagonal rule in a map's settings: the systems whose
 * default the rule is, by their short labels. Null for a rule that is no
 * system's default.
 */
export function diagonalRuleNote(rule: CampaignMap['diagonalRule']): string | null {
  const systems = builtInEntries().filter((entry) => entry.diagonalRule === rule).map((entry) => entry.shortLabel);
  return systems.length > 0 ? `${systems.join(', ')} default` : null;
}
