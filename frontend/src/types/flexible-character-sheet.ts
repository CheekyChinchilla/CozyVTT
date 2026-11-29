/**
 * Flexible Character Sheet Types
 *
 * FlexibleCharacterData is the shape the backend's schema accepts
 * (backend/src/validators/game-systems/flexible.schema.ts);
 * backend/src/__tests__/keepInStep.test.ts fails when the two disagree.
 */

/**
 * Section type determines what kind of fields it contains
 */
export type FlexibleSectionType = 'stats' | 'list' | 'text' | 'table';

/**
 * Stats section - Key-value pairs of numbers (attributes, skills)
 */
export interface StatsSection {
  id: string;
  title: string;
  type: 'stats';
  fields: Array<{
    id: string;
    name: string;
    value: number;
    modifier?: number;
  }>;
  collapsed?: boolean;
}

/**
 * List section - Array of text items (inventory, spells)
 */
export interface ListSection {
  id: string;
  title: string;
  type: 'list';
  items: Array<{
    id: string;
    text: string;
    checked?: boolean;
  }>;
  collapsed?: boolean;
}

/**
 * Text section - Rich text area (backstory, notes)
 */
export interface TextSection {
  id: string;
  title: string;
  type: 'text';
  value: string;
  collapsed?: boolean;
}

/**
 * Table section - Rows and columns (equipment stats, spell list)
 */
export interface TableSection {
  id: string;
  title: string;
  type: 'table';
  columns: Array<{
    id: string;
    name: string;
    width?: string;
  }>;
  rows: Array<{
    id: string;
    cells: Record<string, string>; // columnId -> value
  }>;
  collapsed?: boolean;
}

/**
 * Union type for all section types
 */
export type FlexibleSection = StatsSection | ListSection | TextSection | TableSection;

/**
 * What the server records on a sheet it converted from a game system
 * package that an administrator removed: the package's id, its name and
 * version, and when. The server writes it and keeps it on every save,
 * whatever a save sends there.
 */
export interface FlexibleConversionRecord {
  gameSystem: string;
  name: string;
  version: string;
  convertedAt: string;
}

/**
 * Complete flexible character data structure
 */
export interface FlexibleCharacterData {
  sections?: FlexibleSection[];
  converted?: FlexibleConversionRecord;
  /** Anything else a Flexible sheet holds is kept as it was stored. */
  [key: string]: unknown;
}

/**
 * Section template for quick creation
 */
export interface SectionTemplate {
  id: string;
  name: string;
  description: string;
  icon: string; // Lucide icon name
  create: () => FlexibleSection;
}
