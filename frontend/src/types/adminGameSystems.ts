/**
 * What the administrator's game system routes answer (/api/admin/game-systems,
 * backend/src/routes/adminGameSystems.ts): the systems this instance holds,
 * a package file read for a preview, and what an update changes for the
 * sheets and creatures already stored.
 *
 * The change report's shapes are the server's
 * (backend/src/game-systems/packageChanges.ts), written again here because
 * the page cannot import the server's file; keepInStep.test.ts holds the two
 * to the same fields and the same kinds of change.
 *
 * Every text here that a package gave (a name, an author, a licence, a
 * description, an id, an issue's path) is a stranger's, shown as text.
 */

import type { PackageColumn, PackageField, PackageSection } from '@/utils/rules/packageDefinition';

/** How many rows of each kind name a system. */
export interface GameSystemCounts {
  campaigns: number;
  characters: number;
  characterTemplates: number;
  creatures: number;
}

/** What POST /api/campaigns/import/game-system answers: the package file a campaign archive carries, as text. */
export interface ArchivePackageFile {
  packageFile: string;
}

/** A system as GET /api/admin/game-systems lists it. Never its definition. */
export interface AdminGameSystem {
  id: string;
  builtIn: boolean;
  enabled: boolean;
  /** Null for a system CozyVTT ships, as are the version, the licence, the description and the checksum. */
  name: string | null;
  version: string | null;
  authors: string[];
  licenceName: string | null;
  description: string | null;
  checksum: string | null;
  importedBy: { id: string; displayName: string } | null;
  importedAt: string;
  updatedAt: string;
  counts: GameSystemCounts;
  /** The version of the definition its last update replaced, which a restore puts back; null before any update and for a system CozyVTT ships. */
  previousVersion: string | null;
}

/** Where in a refused file, and why. An empty path is the file as a whole. */
export interface PackageIssue {
  /** Where in the file, as a script reads it: keys and list positions counted from 0; empty for the whole file. */
  path: string;
  /** Where in the file, as a person reads it: each section and part by its title and id; empty for the whole file. */
  place: string;
  reason: string;
}

type SheetPart = PackageField | Exclude<PackageSection, { type: 'group' }>;

/** The type a part is written with in the package. */
export type PackagePartType = SheetPart['type'];

/** A choice, a column or a row, by the id a sheet stores it under and the label the sheet shows for it. */
export interface PackageNamed {
  id: string;
  label: string;
}

/** A part by its id, its type, what the sheet shows for it and the title of the group it is in (null for a section of its own). */
export interface PackagePartRef {
  id: string;
  type: PackagePartType;
  label: string;
  section: string | null;
}

/** A part taken away. `stored` is false for a computed field, which a sheet never held a value for. */
export interface PackagePartRemoved extends PackagePartRef {
  stored: boolean;
}

/** One way a part's stored shape differs. `column` is there when it is a column of a table that differs. */
export type StoredShapeChange =
  | { kind: 'type'; from: PackagePartType; to: PackagePartType }
  | { kind: 'nameField' }
  | { kind: 'bounds'; column?: PackageNamed; min?: number; max?: number; integer: boolean }
  | { kind: 'optionsRemoved'; options: PackageNamed[]; column?: PackageNamed }
  | { kind: 'resourceParts'; gained: string[]; lost: string[] }
  | { kind: 'checkableRemoved' }
  | { kind: 'tableRows'; from: 'fixed' | 'free'; to: 'fixed' | 'free' }
  | { kind: 'columnsRemoved'; columns: PackageNamed[] }
  | { kind: 'columnType'; column: PackageNamed; from: PackageColumn['type']; to: PackageColumn['type'] }
  | { kind: 'rowsRemoved'; rows: PackageNamed[] };

export interface PackagePartChanged extends PackagePartRef {
  changes: StoredShapeChange[];
}

/** One way a part takes more than it did, so a value kept under Values no longer on the sheet may fit it again. */
export type StoredShapeWidening =
  | { kind: 'bounds'; column?: PackageNamed; min?: number; max?: number; integer: boolean }
  | { kind: 'optionsAdded'; options: PackageNamed[]; column?: PackageNamed }
  | { kind: 'columnsAdded'; columns: PackageNamed[] }
  | { kind: 'rowsAdded'; rows: PackageNamed[] }
  | { kind: 'checkableAdded' }
  | { kind: 'belowZero' }
  | { kind: 'nameFieldLeft' };

export interface PackagePartWidened extends PackagePartRef {
  widenings: StoredShapeWidening[];
}

export interface CreaturePartsReport {
  added: PackagePartRef[];
  removed: PackagePartRemoved[];
  changed: PackagePartChanged[];
}

export interface PackageChangeReport {
  added: PackagePartRef[];
  removed: PackagePartRemoved[];
  changed: PackagePartChanged[];
  widened: PackagePartWidened[];
  gmOnlyChanged: { id: string; label: string; section: string | null; gmOnly: boolean }[];
  creatures: CreaturePartsReport;
}

/** A starting sheet of a package, as the preview answers it. */
export interface PackageStartingSheet {
  key: string;
  name: string;
  description: string;
  data: Record<string, unknown>;
}

/** Why an update is refused (the server's heldBack): it would move values into a sheet's record past its limit. */
export type UpdateRefusal = 'retiredFull';

/** How many sheets of one table are moved and brought back. */
export interface SheetValueMoves {
  /** Sheets with values moved to "Values no longer on the sheet". */
  moved: number;
  /** Sheets with values brought back from there. */
  back: number;
}

/** A character or character template whose record would grow past its limit. */
export interface OverLimitSheet {
  kind: 'character' | 'characterTemplate';
  id: string;
  name: string;
  /** A character's owner; null for a template, and for a character whose owner is gone. */
  owner: { displayName: string; email: string } | null;
}

/** What a new version of a package does to the values its sheets hold (the server's services/retiredSheetValues.ts). */
export interface RetiredValueCounts {
  characters: SheetValueMoves;
  characterTemplates: SheetValueMoves;
  /** Characters and character templates whose record would grow past its limit; one is enough to hold the change back. */
  overLimit: number;
  /** The first of them the server lists, the characters first, each by id. */
  overLimitSheets: OverLimitSheet[];
}

/** How many of one kind of creature have values moved into their notes, and how many of those could not hold them all. */
export interface CreatureValueMoves {
  /** Creatures with values the new version has no place for, written into their notes and traits. */
  moved: number;
  /** Of those, the ones whose notes and traits could not hold all of it, the rest cut. */
  cut: number;
}

/** What a new version of a package does to the values its creatures keep (the server's services/storedCreatureValues.ts). */
export interface CreatureValueCounts {
  creatures: CreatureValueMoves;
  tokenTemplates: CreatureValueMoves;
  tokens: CreatureValueMoves;
}

/** What a file would change for the installed package of its id. `changes` is null when the installed package cannot be read. */
export interface InstalledComparison {
  version: string | null;
  checksum: string | null;
  enabled: boolean;
  changes: PackageChangeReport | null;
  characters: number;
  characterTemplates: number;
  creatures: number | null;
  tokenTemplates: number | null;
  creatureTokens: number | null;
  retiredValues: RetiredValueCounts | null;
  creatureValues: CreatureValueCounts;
  updateRefused: boolean;
  refusal: UpdateRefusal | null;
}

/** What a file the server accepted holds. */
export interface PackageSummary {
  id: string;
  name: string;
  version: string;
  authors: string[];
  licenceName: string;
  description: string | null;
  checksum: string;
  startingSheets: PackageStartingSheet[];
  /** Null when no package of its id is installed. */
  installed: InstalledComparison | null;
}

/** What POST /api/admin/game-systems/preview answers: a file it refused, or what the file holds. */
export type PackagePreview = { ok: false; issues: PackageIssue[] } | { ok: true; summary: PackageSummary };

/** What PUT /api/admin/game-systems/:id and POST /api/admin/game-systems/:id/restore answer, for an update or a restore made and for the package already installed. */
export interface PackageUpdated {
  message: string;
  system: AdminGameSystem;
  changes: PackageChangeReport | null;
  characters: number;
  characterTemplates: number;
  creatures: number | null;
  tokenTemplates: number | null;
  creatureTokens: number | null;
  retiredValues: RetiredValueCounts;
  creatureValues: CreatureValueCounts;
}

/**
 * What is on a package and what removing it does with it (the server's
 * RemovalCounts in services/gameSystemRemoval.ts): the campaigns, sheets
 * and creatures the removal converts, the values for the GM alone it moves
 * to the GM's notes or deletes, the creatures whose notes cannot hold all
 * their values, and the sheets a Flexible sheet cannot hold whole, whose
 * rest goes to a note of the campaign's GM or onto further sheets.
 */
export interface RemovalCounts {
  campaigns: number;
  characters: number;
  characterTemplates: number;
  creatureTemplates: number;
  tokenTemplates: number;
  tokens: number;
  gmOnlyToNotes: number;
  gmOnlyDropped: number;
  creatureValuesCut: number;
  restToGmNotes: number;
  restToFurtherSheets: number;
  everyValueToGmNotes: number;
  notesCreated: number;
  furtherCharactersCreated: number;
  furtherTemplatesCreated: number;
}

/**
 * What GET /api/admin/game-systems/:id/removal answers. `inUse`: something
 * is on the package, so its removal converts it and needs the package's id
 * to confirm, as the server decides it. `unreadable`: the installed package
 * cannot be read, so nothing on it can be converted.
 */
export interface RemovalPreview {
  counts: RemovalCounts;
  inUse: boolean;
  unreadable: boolean;
}

/** What DELETE /api/admin/game-systems/:id answers when something on the package was converted. */
export interface PackageRemoved {
  message: string;
  counts: RemovalCounts;
}

/**
 * An account holding characters or character templates on a package, as a
 * change or preview that ran out of time names it (`heaviestAccounts`, the
 * server's HeavyAccount in services/installedGameSystems.ts): its display
 * name and email, how many sheets, and their stored size in bytes.
 */
export interface HeavyAccount {
  displayName: string;
  email: string;
  sheets: number;
  bytes: number;
}
