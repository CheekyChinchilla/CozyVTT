/**
 * What a game system's entry in the registry answers (registry.ts).
 *
 * Every member is answered by each system and by the entry for no system,
 * or the build fails: code that needs to know something new about a system
 * adds a member here.
 */

import type { CampaignMap } from '@/types';
import type { GameSystem } from '@/types/gameSystem';
import type { RollMode } from '@/utils/rollModes';
import type { AbilityKey } from '@/utils/rules/fifthEdition';
import type { ConeRule } from '@/components/campaign/map/aoeGeometry';

/**
 * How a system writes a creature's numbers: worked out from its scores,
 * printed against a level, or stored as typed. What each means for the
 * creature editors is in components/campaign/npc-stat-blocks/creatureModel.ts.
 */
export type CreatureModel = 'derived' | 'fantasyD20' | 'printed';

/** The classes a system's badge is drawn in. */
export interface SystemTint {
  bg: string;
  text: string;
  border: string;
}

/** A starting sheet a new character is offered: `value` is the template name the server is asked for. */
export interface StarterPreset {
  value: string;
  label: string;
  description: string;
}

/** The names of the three roll modes where a system has none of its own. */
export const STANDARD_ROLL_MODE_LABELS: Record<RollMode, string> = {
  normal: 'Normal',
  advantage: 'Advantage',
  disadvantage: 'Disadvantage',
};

/** What every entry answers, a system's and no system's alike. */
interface EntryAnswers {
  /** The name shown wherever the system is named. */
  readonly label: string;
  /** The name where there is little room: badges and card lines. */
  readonly shortLabel: string;
  /** The starting sheets Create New Character offers, the blank one first. */
  readonly starterPresets: readonly StarterPreset[];
  /** The roll modes as the system names them; null where no roll is made twice, so none is offered. */
  readonly rollModes: Record<RollMode, string> | null;
  /** The heading over the first group of a character's rolls. */
  readonly abilitiesTitle: string;
  /** The conditions the token editor lists. */
  readonly conditions: readonly string[];
  /** The effects the token editor lists under the conditions. */
  readonly effects: readonly string[];
  /** The shape of a cone on the map. */
  readonly coneRule: ConeRule;
  /**
   * The diagonal rule a map's settings name as this system's default; null
   * where they name neither rule as its.
   */
  readonly diagonalRule: CampaignMap['diagonalRule'] | null;
  /** How a creature's numbers are written, which decides what the creature editors offer. */
  readonly creatureModel: CreatureModel;
  /** The names of a stat block's six score slots, where they are not the slots' own. */
  readonly creatureScoreNames: Readonly<Partial<Record<AbilityKey, string>>>;
  /** Whether the rolls of a stat block have a structure of this system's own. */
  readonly creatureRollsModelled: boolean;
  /** A template's sheet as a new character starts from it. */
  sheetForNewCharacter(sheet: unknown): unknown;
}

/** The entry of a game system. */
export interface BuiltInSystemEntry extends EntryAnswers {
  readonly id: GameSystem;
  /** The line under the system's name where one is chosen. */
  readonly description: string;
  readonly tint: SystemTint;
  /** The credits of the system's rules, as About CozyVTT shows them. */
  readonly notice: readonly string[];
}

/** The entry of no game system: a Flexible sheet. */
export interface NoSystemEntry extends EntryAnswers {
  readonly id: null;
  readonly description: null;
  /** No tint: each place that draws a badge has its own plain colours. */
  readonly tint: null;
  readonly notice: null;
  /**
   * The system a creature is rolled for and edited as where none is named:
   * the stat block's shape is that system's. The Roll picker and the token
   * editor's stat block take it when they are handed no system, the map and
   * the turn order hand it to the picker in a campaign with no system, and a
   * stat block's rolls are built by it for no system.
   */
  readonly creatureSystem: GameSystem;
}

export type SystemEntry = BuiltInSystemEntry | NoSystemEntry;
