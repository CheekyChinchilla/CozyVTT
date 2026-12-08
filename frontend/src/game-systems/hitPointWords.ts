/**
 * What the table calls hit points. A system CozyVTT ships, and no system,
 * say "HP" where room is short, "Hit Points" in a heading and "hit points"
 * in a sentence. An installed package says its own word in all three, as
 * its sheet does: for a character the label of the resource
 * `table.hitPoints` names, the hit points packageHitPoints reads, and for a
 * creature the label the campaign's package gives a creature's
 * (`creatures.hitPoints.label`). A creature's word is its campaign's
 * whatever its stat block, so the GM's page, which holds the stat block, and
 * a player's, which is sent none, say the same word: every member's page
 * holds the campaign's definition (useCampaignSystem). A package that gives
 * no word is answered as a system CozyVTT ships.
 */

import type { SystemId, Token } from '@/types';
import type { PackageField, PackageSection } from '@/utils/rules/packageDefinition';
import { systemEntry } from './registry';
import { installedEntry } from './installedSystems';
import { holdsCreatures } from './statBlockSystem';

/** A part of a package's sheet: a field of a group, or a section that is not one. */
type SheetPart = PackageField | Exclude<PackageSection, { type: 'group' }>;

export interface HitPointWords {
  /** Where room is short: a row's label, a button's title, beside the numbers. */
  readonly short: string;
  /** At the start of a heading or a control's name. */
  readonly title: string;
  /** Within a sentence. */
  readonly text: string;
}

export const HIT_POINT_WORDS: HitPointWords = { short: 'HP', title: 'Hit Points', text: 'hit points' };

const ownWord = (label: string | undefined): HitPointWords =>
  label === undefined || label.trim() === '' ? HIT_POINT_WORDS : { short: label, title: label, text: label };

/** A character's hit points on `system`'s sheet. */
export function characterHitPointWords(system: SystemId | null | undefined): HitPointWords {
  const entry = systemEntry(system);
  if (entry.kind !== 'package' || entry.definition === null) return HIT_POINT_WORDS;
  const named = entry.definition.table?.hitPoints;
  if (named === undefined) return HIT_POINT_WORDS;
  const resource = entry.definition.sheet.sections
    .flatMap((section): SheetPart[] => (section.type === 'group' ? section.fields : [section]))
    .find((part) => part.id === named && part.type === 'resource');
  if (resource?.type !== 'resource') return HIT_POINT_WORDS;
  // A resource field is labelled; a resource section, titled.
  return ownWord('label' in resource ? resource.label : resource.title);
}

/** A creature's hit points on the table of a campaign on `campaignSystem`. */
export function creatureHitPointWords(campaignSystem: SystemId | null | undefined): HitPointWords {
  const campaignPackage = installedEntry(campaignSystem);
  return holdsCreatures(campaignPackage) ? ownWord(campaignPackage.definition.creatures.hitPoints?.label) : HIT_POINT_WORDS;
}

/** A token's hit points: its character's, or a creature's on its campaign's table. */
export function tokenHitPointWords(token: Pick<Token, 'characterId'>, campaignSystem: SystemId | null | undefined): HitPointWords {
  return token.characterId ? characterHitPointWords(campaignSystem) : creatureHitPointWords(campaignSystem);
}

/** The most characters of a word for hit points a menu item or a button's title shows: a package's label can run to 200. */
const SHOWN_WORD_LENGTH = 24;

/**
 * `word` where a menu item or a button's title shows it: whole up to
 * SHOWN_WORD_LENGTH characters, and cut there otherwise, at a whole
 * character, with "…" in what is cut.
 */
export function shownWord(word: string): string {
  const characters = Array.from(word);
  return characters.length <= SHOWN_WORD_LENGTH ? word : `${characters.slice(0, SHOWN_WORD_LENGTH - 1).join('')}…`;
}

/**
 * The menu item that opens the temporary points window for `word`: it ends
 * in three dots, as an item that opens a window does. A long word is cut,
 * the cut ends the label, and the whole name is the item's title.
 */
export function temporaryItem(word: string): { label: string; title?: string } {
  const shown = shownWord(word);
  return shown === word ? { label: `Temporary ${word}...` } : { label: `Temporary ${shown}`, title: `Temporary ${word}...` };
}
