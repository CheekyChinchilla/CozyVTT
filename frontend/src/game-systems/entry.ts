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
import type { PackageTint, SystemPackage } from '@/utils/rules/packageDefinition';
import type { PackageSheet } from '@/utils/rules/packageSheet';

/**
 * How a system writes a creature's numbers: worked out from its scores,
 * printed against a level, stored as typed, or kept as the parts an
 * installed package's `creatures` block lays out. What each means for the
 * creature editors is in components/campaign/npc-stat-blocks/creatureModel.ts.
 */
export type CreatureModel = 'derived' | 'fantasyD20' | 'printed' | 'package';

/** The classes a system's badge is drawn in. */
export interface SystemTint {
  bg: string;
  text: string;
  border: string;
}

/**
 * The theme's tints a badge may be drawn in. They use the semantic tokens
 * purely as a set of distinguishable, themed hues: a badge drawn in
 * `danger` is not a warning, it just needs to look different from one in
 * `info` and stay readable on every theme.
 */
export const THEME_TINTS = {
  danger: { bg: 'bg-danger/10', text: 'text-danger-ink', border: 'border-danger/30' },
  info: { bg: 'bg-info/10', text: 'text-info-ink', border: 'border-info/30' },
  success: { bg: 'bg-success/10', text: 'text-success-ink', border: 'border-success/30' },
  warning: { bg: 'bg-warning/10', text: 'text-warning-ink', border: 'border-warning/30' },
  accent: { bg: 'bg-accent/10', text: 'text-accent-ink', border: 'border-accent/30' },
} as const satisfies Record<string, SystemTint>;

/**
 * The theme's tint for each colour a package may name. Red, blue and green
 * are the tints the built-in systems are drawn in, so a package and a
 * built-in system of the same colour are told apart by their names.
 */
export const PACKAGE_TINTS: Readonly<Record<PackageTint, SystemTint>> = {
  red: THEME_TINTS.danger,
  blue: THEME_TINTS.info,
  green: THEME_TINTS.success,
  amber: THEME_TINTS.warning,
  purple: THEME_TINTS.accent,
};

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
export interface EntryAnswers {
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
  readonly kind: 'builtIn';
  readonly id: GameSystem;
  /** The line under the system's name where one is chosen. */
  readonly description: string;
  readonly tint: SystemTint;
  /** The credits of the system's rules, as About CozyVTT shows them. */
  readonly notice: readonly string[];
}

/** The entry of no game system: a Flexible sheet. */
export interface NoSystemEntry extends EntryAnswers {
  readonly kind: 'none';
  readonly id: null;
  readonly description: null;
  /** No tint: each place that draws a badge has its own plain colours. */
  readonly tint: null;
  readonly notice: null;
  /**
   * The system a creature is rolled for and edited as where none is named:
   * the stat block's shape is that system's. A stat block's rolls, and the
   * roll modes they are offered in, are that system's for no system
   * (creatureRolls.ts).
   */
  readonly creatureSystem: GameSystem;
}

/**
 * The entry of a game system an administrator installed as a package
 * (installedSystems.ts builds it). It answers from the list of systems
 * until the package's definition is held, and every answer a sheet needs
 * waits for the definition.
 */
export interface PackageSystemEntry extends EntryAnswers {
  readonly kind: 'package';
  /** The package's own id. */
  readonly id: string;
  /** The checksum of the package as the server holds it, which its definition is fetched by. */
  readonly checksum: string;
  readonly description: string | null;
  /** Null for a package that names no tint: its badge is drawn plain, as no system's is. */
  readonly tint: SystemTint | null;
  /** The licence's name, and its notice when the package gives one. */
  readonly licence: { name: string; notice: string | null };
  /** Null until the definition is held. */
  readonly definition: SystemPackage | null;
  /** The package's formulas, read; null until the definition is held. */
  readonly sheet: PackageSheet | null;
  /**
   * The formulas of the package's creatures, read (utils/rules/packageCreatures.ts);
   * null until the definition is held, and for a package without a `creatures` block.
   */
  readonly creatureSheet: PackageSheet | null;
}

/** An entry of any kind; `kind` tells them apart. */
export type SystemEntry = BuiltInSystemEntry | NoSystemEntry | PackageSystemEntry;
