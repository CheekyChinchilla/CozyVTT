/**
 * rules/packageDefinition.ts
 * A game system package as CozyVTT holds one once its file has been read
 * and accepted: the sheet's sections and fields, its rolls, what the table
 * needs to know of it, its lookups, its starting sheets and its creatures.
 * docs/GAME_SYSTEM_PACKAGES.md describes each key for an author.
 *
 * ---------------------------------------------------------------------------
 * DUPLICATED FILE — these two copies must stay byte-for-byte identical:
 *   frontend/src/utils/rules/packageDefinition.ts
 *   backend/src/utils/rules/packageDefinition.ts
 * ---------------------------------------------------------------------------
 * The server's schema for the file (validators/systemPackage/schema.ts)
 * decides what a package holds. These are the same shapes as plain types,
 * which import nothing, so the page can hold a package without the schema.
 * keepInStep.test.ts compares the two copies, and holds this type to the
 * schema key by key; the server's build also fails where a required key, a
 * union member or a value's type differs.
 *
 * A formula (a computed field's, a resource's maximum, a roll's target) is
 * the text the file gave. rules/packageSheet.ts reads them.
 */

/** The colours a package's badge may be drawn in, by name. */
export type PackageTint = 'red' | 'blue' | 'green' | 'amber' | 'purple';

/** How a roll against a target is read: a total at or above it, or at or below it. */
export type PackageDiceCheck = 'd20-high' | 'd100-under';

/** What a number field does after a roll that reads it: goes back to its default, or 0 where it has none. */
export type PackageAfterRoll = 'reset';

/** One choice of a select: the id a sheet stores, and the label a person reads. */
export interface PackageOption {
  id: string;
  label: string;
}

/**
 * A roll button: the dice; what is rolled in their place when every number
 * of dice they take from the sheet comes to 0 or less; a formula for the
 * number the roll is held against; and what the roll is called.
 */
export interface PackageRoll {
  dice: string;
  zeroPool?: string;
  target?: string;
  label?: string;
}

/** A roll of a table's list of rolls for each row: a roll whose label is required, since it names the roll's button beside the others. */
export interface PackageNamedRoll extends PackageRoll {
  label: string;
}

/** How a resource starts: full, its current value reading as its maximum until one is written, or empty, reading as 0. */
export type PackageResourceStart = 'full' | 'empty';

/** A resource's maximum: a number, or a formula for one. */
export type PackageResourceMax = number | { formula: string };

interface FieldBase {
  id: string;
  label: string;
  gmOnly?: boolean;
}

export interface PackageTextField extends FieldBase {
  type: 'text';
}

export interface PackageLongTextField extends FieldBase {
  type: 'longtext';
}

export interface PackageNumberField extends FieldBase {
  type: 'number';
  min?: number;
  max?: number;
  /** False to take fractions; whole numbers only otherwise. The server's reader writes it into every number it accepts. */
  integer?: boolean;
  default?: number;
  roll?: PackageRoll;
  /** `reset` to go back to `default`, or 0, after a roll that reads it (rules/packageSheet.ts says which do). It stores nothing. */
  afterRoll?: PackageAfterRoll;
}

export interface PackageBooleanField extends FieldBase {
  type: 'boolean';
}

export interface PackageSelectField extends FieldBase {
  type: 'select';
  options: PackageOption[];
}

export interface PackageComputedField extends FieldBase {
  type: 'computed';
  formula: string;
  roll?: PackageRoll;
}

export interface PackageResourceField extends FieldBase {
  type: 'resource';
  max?: PackageResourceMax;
  temporary?: boolean;
  /** The resource table.hitPoints names only: damage takes its current value below 0. */
  belowZero?: boolean;
  /** What a current value nothing wrote reads as: the maximum (`full`, the default) or 0 (`empty`). Never `empty` for hit points. */
  starts?: PackageResourceStart;
}

/** One entry of a group. */
export type PackageField =
  | PackageTextField
  | PackageLongTextField
  | PackageNumberField
  | PackageBooleanField
  | PackageSelectField
  | PackageComputedField
  | PackageResourceField;

interface ColumnBase {
  id: string;
  label: string;
}

export interface PackageLabelColumn extends ColumnBase {
  type: 'label';
}

export interface PackageTextColumn extends ColumnBase {
  type: 'text';
}

export interface PackageNumberColumn extends ColumnBase {
  type: 'number';
  min?: number;
  max?: number;
  /** As a number field's. */
  integer?: boolean;
}

export interface PackageBooleanColumn extends ColumnBase {
  type: 'boolean';
}

export interface PackageSelectColumn extends ColumnBase {
  type: 'select';
  options: PackageOption[];
}

/** A column whose cells are worked out for each row by a formula, and never stored. */
export interface PackageComputedColumn extends ColumnBase {
  type: 'computed';
  formula: string;
}

/** One column of a table. */
export type PackageColumn =
  | PackageLabelColumn
  | PackageTextColumn
  | PackageNumberColumn
  | PackageBooleanColumn
  | PackageSelectColumn
  | PackageComputedColumn;

/** A row the package fixes in a table: its id, and a text for each label column, keyed by the column's id. */
export interface PackageFixedRow {
  id: string;
  labels: Record<string, string>;
}

interface SectionBase {
  id: string;
  title: string;
}

/** A titled group of fields. */
export interface PackageGroupSection extends SectionBase {
  type: 'group';
  columns?: number;
  fields: PackageField[];
}

export interface PackageTableSection extends SectionBase {
  type: 'table';
  gmOnly?: boolean;
  rows: 'fixed' | 'free';
  columns: PackageColumn[];
  fixedRows?: PackageFixedRow[];
  /** One roll for each row. A table has this or `rowRolls`, never both. */
  rowRoll?: PackageRoll;
  /** Several rolls for each row, each with its own label. */
  rowRolls?: PackageNamedRoll[];
}

export interface PackageListSection extends SectionBase {
  type: 'list';
  gmOnly?: boolean;
  checkable?: boolean;
}

export interface PackageLongTextSection extends SectionBase {
  type: 'longtext';
  gmOnly?: boolean;
}

export interface PackageResourceSection extends SectionBase {
  type: 'resource';
  gmOnly?: boolean;
  max?: PackageResourceMax;
  temporary?: boolean;
  /** As a resource field's. */
  belowZero?: boolean;
  /** As a resource field's. */
  starts?: PackageResourceStart;
}

export type PackageSection =
  | PackageGroupSection
  | PackageTableSection
  | PackageListSection
  | PackageLongTextSection
  | PackageResourceSection;

/** How turn order is settled: by a roll, by the value of a field, or by nothing the package says. */
export type PackageInitiative =
  | { kind: 'roll'; expression: string }
  | { kind: 'field'; field: string }
  | { kind: 'none' };

export interface PackageCondition {
  name: string;
  abbreviation: string;
}

/** A lookup row: the lowest number, the highest number, and what a number between them gives. */
export type PackageLookupRow = [number, number, number | string];

/**
 * A field of a creature: as a sheet's, but never a long text or a resource,
 * and never for the GM only, since a stat block is the GM's already.
 */
export type PackageCreatureField =
  | Omit<PackageTextField, 'gmOnly'>
  | Omit<PackageNumberField, 'gmOnly' | 'afterRoll'>
  | Omit<PackageBooleanField, 'gmOnly'>
  | Omit<PackageSelectField, 'gmOnly'>
  | Omit<PackageComputedField, 'gmOnly'>;

/** A titled group of a creature's fields. */
export interface PackageCreatureGroupSection extends SectionBase {
  type: 'group';
  columns?: number;
  fields: PackageCreatureField[];
}

/** A table of a creature: as a sheet's, never for the GM only. */
export type PackageCreatureTableSection = Omit<PackageTableSection, 'gmOnly'>;

/** A section of a creature: a group or a table. */
export type PackageCreatureSection = PackageCreatureGroupSection | PackageCreatureTableSection;

/** The lists of names and descriptions a stat block keeps. */
export type PackageCreatureList = 'traits' | 'actions' | 'bonusActions' | 'reactions' | 'legendaryActions';

/** One of those lists a package's creatures use, and the title it is shown under. */
export interface PackageCreatureText {
  list: PackageCreatureList;
  title: string;
}

/** A creature's hit points: what they are called, and a maximum the package fixes or works out. */
export interface PackageCreatureHitPoints {
  label?: string;
  max?: PackageResourceMax;
}

/** What a creature of the package holds: a small sheet of its own, its hit points, its initiative and the lists it uses. */
export interface PackageCreatures {
  sections: PackageCreatureSection[];
  hitPoints?: PackageCreatureHitPoints;
  initiative?: PackageInitiative;
  texts?: PackageCreatureText[];
}

/** A starting sheet. */
export interface PackagePreset {
  name: string;
  label: string;
  description?: string;
  data: Record<string, unknown>;
}

export interface SystemPackage {
  cozyVttPackage: 1;
  id: string;
  name: string;
  version: string;
  authors?: string[];
  licence: {
    name: string;
    notice?: string;
  };
  description?: string;
  tint?: PackageTint;
  /** How the game rolls. Left out, it rolls once and names no check. */
  dice?: {
    /** Nothing reads it yet: it is kept for marking a roll a success or a failure. */
    check?: PackageDiceCheck;
    advantage?: boolean;
  };
  sheet: {
    nameField: string;
    sections: PackageSection[];
  };
  table?: {
    hitPoints?: string;
    initiative?: PackageInitiative;
    conditions?: PackageCondition[];
  };
  /** Keyed by the lookup's id. */
  lookups?: Record<string, PackageLookupRow[]>;
  presets?: PackagePreset[];
  creatures?: PackageCreatures;
}
