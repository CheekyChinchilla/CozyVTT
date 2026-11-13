/**
 * rules/packageDefinition.ts
 * A game system package as CozyVTT holds one once its file has been read
 * and accepted: the sheet's sections and fields, its rolls, what the table
 * needs to know of it, its lookups and its starting sheets.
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

/** How a roll against a target is read. */
export type PackageDiceCheck = 'd20-high' | 'd100-under';

/** One choice of a select: the id a sheet stores, and the label a person reads. */
export interface PackageOption {
  id: string;
  label: string;
}

/** A roll button: the dice, a formula for the number the roll is held against, and what the roll is called. */
export interface PackageRoll {
  dice: string;
  target?: string;
  label?: string;
}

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
  integer?: boolean;
  default?: number;
  roll?: PackageRoll;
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
  integer?: boolean;
}

export interface PackageBooleanColumn extends ColumnBase {
  type: 'boolean';
}

export interface PackageSelectColumn extends ColumnBase {
  type: 'select';
  options: PackageOption[];
}

/** One column of a table. */
export type PackageColumn =
  | PackageLabelColumn
  | PackageTextColumn
  | PackageNumberColumn
  | PackageBooleanColumn
  | PackageSelectColumn;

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
  rowRoll?: PackageRoll;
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
  dice: {
    check: PackageDiceCheck;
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
}
