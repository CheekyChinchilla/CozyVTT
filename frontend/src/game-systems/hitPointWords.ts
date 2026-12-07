/**
 * What the table calls hit points. A system CozyVTT ships, and no system,
 * say "HP" where room is short, "Hit Points" in a heading and "hit points"
 * in a sentence. An installed package says its own word in all three, as
 * its sheet and stat block do: for a character the label of the resource
 * `table.hitPoints` names, the hit points packageHitPoints reads, and for a
 * creature its stat block's `creatures.hitPoints.label`, where the package
 * gives one and the page holds its definition. A package that gives none
 * is answered as a system CozyVTT ships.
 */

import type { NpcStatBlock, SystemId, Token } from '@/types';
import type { PackageField, PackageSection } from '@/utils/rules/packageDefinition';
import { systemEntry } from './registry';
import { statBlockReading } from './statBlockSystem';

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

/** A creature's hit points, by the system its stat block is read as in a campaign on `campaignSystem`. */
export function creatureHitPointWords(
  campaignSystem: SystemId | null | undefined,
  statBlock: Pick<NpcStatBlock, 'gameSystem' | 'values'> | null | undefined,
): HitPointWords {
  const reading = statBlockReading(campaignSystem, statBlock);
  return reading.kind === 'package' ? ownWord(reading.entry.definition.creatures.hitPoints?.label) : HIT_POINT_WORDS;
}

/** A token's hit points: its character's, or its creature's own. */
export function tokenHitPointWords(
  token: Pick<Token, 'characterId'> & { statBlock?: Pick<NpcStatBlock, 'gameSystem' | 'values'> | null },
  campaignSystem: SystemId | null | undefined,
): HitPointWords {
  return token.characterId ? characterHitPointWords(campaignSystem) : creatureHitPointWords(campaignSystem, token.statBlock);
}
