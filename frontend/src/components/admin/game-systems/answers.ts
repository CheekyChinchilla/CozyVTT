/**
 * What the administrator's game system routes send with a refusal, read off
 * a caught error without trusting its shape: the message, a refused file's
 * issues, an update's change report and the sheets on the system, and what
 * is on a system whose removal was refused; and what an update or its
 * preview says it does to the creatures' values.
 *
 * Anything not shaped as the server writes it is left out, so a malformed
 * answer shows less and never breaks the tab.
 */

import { apiErrorMessage } from '@/utils/errors';
import type {
  CreaturePartsReport, CreatureValueCounts, CreatureValueMoves, OverLimitSheet, PackageChangeReport, PackageIssue, PackageNamed, PackagePartChanged,
  PackagePartRef, PackagePartRemoved, PackagePartWidened, RemovalCounts, RetiredValueCounts, SheetValueMoves, StoredShapeChange, StoredShapeWidening,
  HeavyAccount,
} from '@/types/adminGameSystems';

/** The most issues a refusal lists (the server's PACKAGE_ISSUES_LISTED). */
export const ISSUES_SHOWN = 50;

export interface GameSystemRefusal {
  message: string;
  issues: PackageIssue[] | null;
  changes: PackageChangeReport | null;
  sheets: { characters: number; characterTemplates: number } | null;
  /** What the update would have done to the sheets' values, sent where a sheet's record past its limit held it back. */
  retiredValues: RetiredValueCounts | null;
  /** What is on a system whose removal was refused, as GET .../removal counts it. */
  removal: RemovalCounts | null;
  /** Who holds the most on the package, sent with a change or a preview that ran out of time; empty where the answer names none. */
  heaviestAccounts: HeavyAccount[];
}

/** The creatures, token templates and tokens whose stat block names a system, which an update that changes what a creature stores goes over. */
export interface CreaturesOnSystem {
  creatures: number;
  tokenTemplates: number;
  creatureTokens: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === 'string';
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0;
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter(isText) : []);

function body(err: unknown): Record<string, unknown> {
  if (!isRecord(err) || !isRecord(err.response)) return {};
  const data = err.response.data;
  return isRecord(data) ? data : {};
}

/** A refused file's issues, each `{ path, place, reason }` as sent (an issue sent without a place has none), at most ISSUES_SHOWN of them. */
export function readIssues(value: unknown): PackageIssue[] | null {
  if (!Array.isArray(value)) return null;
  return value
    .filter((issue): issue is { path: string; reason: string; place?: unknown } => isRecord(issue) && isText(issue.path) && isText(issue.reason))
    .slice(0, ISSUES_SHOWN)
    .map(({ path, place, reason }) => ({ path, place: isText(place) ? place : '', reason }));
}

/** A part as sent. Its label is its id where the answer names none, so a part is never left out of what the administrator reads. */
function partRef(value: unknown): PackagePartRef | null {
  if (!isRecord(value) || !isText(value.id) || !isText(value.type)) return null;
  return { id: value.id, type: value.type as PackagePartRef['type'], label: isText(value.label) ? value.label : value.id, section: isText(value.section) ? value.section : null };
}

/** A choice, column or row as sent, named by its id where the answer gives no label. */
function named(value: unknown): PackageNamed | null {
  if (!isRecord(value) || !isText(value.id)) return null;
  return { id: value.id, label: isText(value.label) ? value.label : value.id };
}

const nameds = (value: unknown): PackageNamed[] => (Array.isArray(value) ? value.flatMap((entry) => named(entry) ?? []) : []);

/** Every kind of change to a part. A kind added to StoredShapeChange fails to compile until it is listed here and read below. */
const SHAPE_CHANGE_KINDS: Record<StoredShapeChange['kind'], true> = {
  type: true, nameField: true, bounds: true, optionsRemoved: true, resourceParts: true,
  checkableRemoved: true, tableRows: true, columnsRemoved: true, columnType: true, rowsRemoved: true,
};

const isShapeChangeKind = (kind: string): kind is StoredShapeChange['kind'] =>
  Object.prototype.hasOwnProperty.call(SHAPE_CHANGE_KINDS, kind);

function shapeChange(value: unknown): StoredShapeChange | null {
  if (!isRecord(value) || !isText(value.kind) || !isShapeChangeKind(value.kind)) return null;
  const kind = value.kind;
  const column = named(value.column);
  const inColumn = column === null ? {} : { column };
  switch (kind) {
    case 'type':
      return isText(value.from) && isText(value.to) ? { kind: 'type', from: value.from, to: value.to } as StoredShapeChange : null;
    case 'nameField':
    case 'checkableRemoved':
      return { kind };
    case 'bounds':
      return {
        kind: 'bounds',
        ...inColumn,
        ...(typeof value.min === 'number' ? { min: value.min } : {}),
        ...(typeof value.max === 'number' ? { max: value.max } : {}),
        integer: value.integer !== false,
      };
    case 'optionsRemoved':
      return { kind: 'optionsRemoved', options: nameds(value.options), ...inColumn };
    case 'resourceParts':
      return { kind: 'resourceParts', gained: texts(value.gained), lost: texts(value.lost) };
    case 'tableRows': {
      const rows = (side: unknown) => (side === 'fixed' || side === 'free' ? side : null);
      const from = rows(value.from);
      const to = rows(value.to);
      return from && to ? { kind: 'tableRows', from, to } : null;
    }
    case 'columnsRemoved':
      return { kind: 'columnsRemoved', columns: nameds(value.columns) };
    case 'columnType':
      return column !== null && isText(value.from) && isText(value.to)
        ? { kind: 'columnType', column, from: value.from, to: value.to } as StoredShapeChange
        : null;
    case 'rowsRemoved':
      return { kind: 'rowsRemoved', rows: nameds(value.rows) };
    default: {
      const unread: never = kind;
      return unread;
    }
  }
}

/** Every way a part takes more. A kind added to StoredShapeWidening fails to compile until it is listed here and read below. */
const WIDENING_KINDS: Record<StoredShapeWidening['kind'], true> = {
  bounds: true, optionsAdded: true, columnsAdded: true, rowsAdded: true, checkableAdded: true, belowZero: true, nameFieldLeft: true,
};

const isWideningKind = (kind: string): kind is StoredShapeWidening['kind'] =>
  Object.prototype.hasOwnProperty.call(WIDENING_KINDS, kind);

function widening(value: unknown): StoredShapeWidening | null {
  if (!isRecord(value) || !isText(value.kind) || !isWideningKind(value.kind)) return null;
  const kind = value.kind;
  const column = named(value.column);
  const inColumn = column === null ? {} : { column };
  switch (kind) {
    case 'checkableAdded':
    case 'belowZero':
    case 'nameFieldLeft':
      return { kind };
    case 'bounds':
      return {
        kind: 'bounds',
        ...inColumn,
        ...(typeof value.min === 'number' ? { min: value.min } : {}),
        ...(typeof value.max === 'number' ? { max: value.max } : {}),
        integer: value.integer !== false,
      };
    case 'optionsAdded':
      return { kind: 'optionsAdded', options: nameds(value.options), ...inColumn };
    case 'columnsAdded':
      return { kind: 'columnsAdded', columns: nameds(value.columns) };
    case 'rowsAdded':
      return { kind: 'rowsAdded', rows: nameds(value.rows) };
    default: {
      const unread: never = kind;
      return unread;
    }
  }
}

const list = (entries: unknown): unknown[] => (Array.isArray(entries) ? entries : []);

/** The parts added, taken away and changed, as sent; a list not shaped as one is empty. */
function readParts(value: Record<string, unknown>): CreaturePartsReport {
  const added = list(value.added).flatMap((entry) => partRef(entry) ?? []);
  const removed = list(value.removed).flatMap((entry): PackagePartRemoved[] => {
    const ref = partRef(entry);
    return ref && isRecord(entry) ? [{ ...ref, stored: entry.stored !== false }] : [];
  });
  const changed = list(value.changed).flatMap((entry): PackagePartChanged[] => {
    const ref = partRef(entry);
    if (!ref || !isRecord(entry)) return [];
    return [{ ...ref, changes: list(entry.changes).flatMap((change) => shapeChange(change) ?? []) }];
  });
  return { added, removed, changed };
}

/** An update's change report as sent, or null where there is none or it is not shaped as one. A report without the creatures' parts reads as changing none. */
export function readChangeReport(value: unknown): PackageChangeReport | null {
  if (!isRecord(value)) return null;
  const gmOnlyChanged = list(value.gmOnlyChanged).flatMap((entry) =>
    isRecord(entry) && isText(entry.id) && typeof entry.gmOnly === 'boolean'
      ? [{ id: entry.id, label: isText(entry.label) ? entry.label : entry.id, section: isText(entry.section) ? entry.section : null, gmOnly: entry.gmOnly }]
      : []
  );
  // An answer from a server that names none reads as widening nothing.
  const widened = list(value.widened).flatMap((entry): PackagePartWidened[] => {
    const ref = partRef(entry);
    if (!ref || !isRecord(entry)) return [];
    return [{ ...ref, widenings: list(entry.widenings).flatMap((each) => widening(each) ?? []) }];
  });
  const creatures = readParts(isRecord(value.creatures) ? value.creatures : {});
  const { added, removed, changed } = readParts(value);
  return { added, removed, changed, widened, gmOnlyChanged, creatures };
}

/** The creature counts an answer carries, or null where it carries none: the server counts them only for an update that changes what a creature stores. */
export function readCreaturesOnSystem(value: Record<string, unknown>): CreaturesOnSystem | null {
  const { creatures, tokenTemplates, creatureTokens } = value;
  return isCount(creatures) && isCount(tokenTemplates) && isCount(creatureTokens) ? { creatures, tokenTemplates, creatureTokens } : null;
}

function readMoves(value: unknown): SheetValueMoves | null {
  if (!isRecord(value)) return null;
  const { moved, back } = value;
  return isCount(moved) && isCount(back) ? { moved, back } : null;
}

function readOverLimitSheet(value: unknown): OverLimitSheet | null {
  if (!isRecord(value) || (value.kind !== 'character' && value.kind !== 'characterTemplate') || !isText(value.id) || !isText(value.name)) return null;
  const owner = isRecord(value.owner) && isText(value.owner.displayName) && isText(value.owner.email)
    ? { displayName: value.owner.displayName, email: value.owner.email }
    : null;
  return { kind: value.kind, id: value.id, name: value.name, owner };
}

/** What an answer says a new version does to the sheets' values, or null where it says nothing shaped as the server writes it. */
export function readRetiredValues(value: unknown): RetiredValueCounts | null {
  if (!isRecord(value)) return null;
  const characters = readMoves(value.characters);
  const characterTemplates = readMoves(value.characterTemplates);
  const { overLimit } = value;
  if (characters === null || characterTemplates === null || !isCount(overLimit)) return null;
  const overLimitSheets = list(value.overLimitSheets).flatMap((sheet) => readOverLimitSheet(sheet) ?? []);
  return { characters, characterTemplates, overLimit, overLimitSheets };
}

function readCreatureMoves(value: unknown): CreatureValueMoves | null {
  if (!isRecord(value)) return null;
  const { moved, cut } = value;
  return isCount(moved) && isCount(cut) ? { moved, cut } : null;
}

/** What an answer says a new version does to the creatures' values, or null where it says nothing shaped as the server writes it. */
export function readCreatureValues(value: unknown): CreatureValueCounts | null {
  if (!isRecord(value)) return null;
  const creatures = readCreatureMoves(value.creatures);
  const tokenTemplates = readCreatureMoves(value.tokenTemplates);
  const tokens = readCreatureMoves(value.tokens);
  return creatures !== null && tokenTemplates !== null && tokens !== null ? { creatures, tokenTemplates, tokens } : null;
}

/** A removal's counts as sent, or null where any is missing or is no count. The answer is typed whole, so a count added to RemovalCounts must be read here. */
export function readRemovalCounts(value: unknown): RemovalCounts | null {
  if (!isRecord(value)) return null;
  const {
    campaigns, characters, characterTemplates, creatureTemplates, tokenTemplates, tokens, gmOnlyToNotes, gmOnlyDropped, creatureValuesCut,
    restToGmNotes, restToFurtherSheets, everyValueToGmNotes, notesCreated, furtherCharactersCreated, furtherTemplatesCreated,
  } = value;
  return isCount(campaigns) && isCount(characters) && isCount(characterTemplates) && isCount(creatureTemplates) && isCount(tokenTemplates)
    && isCount(tokens) && isCount(gmOnlyToNotes) && isCount(gmOnlyDropped) && isCount(creatureValuesCut)
    && isCount(restToGmNotes) && isCount(restToFurtherSheets) && isCount(everyValueToGmNotes)
    && isCount(notesCreated) && isCount(furtherCharactersCreated) && isCount(furtherTemplatesCreated)
    ? {
      campaigns, characters, characterTemplates, creatureTemplates, tokenTemplates, tokens, gmOnlyToNotes, gmOnlyDropped, creatureValuesCut,
      restToGmNotes, restToFurtherSheets, everyValueToGmNotes, notesCreated, furtherCharactersCreated, furtherTemplatesCreated,
    }
    : null;
}

/** What a refusal carries; `fallback` is the message when it carries none (the request never reached the server). */
/** The accounts a timed-out answer names, each as the server writes one; any other entry left out. */
function readHeavyAccounts(value: unknown): HeavyAccount[] {
  return (Array.isArray(value) ? value : []).flatMap((entry: unknown) =>
    isRecord(entry) && isText(entry.displayName) && isText(entry.email) && isCount(entry.sheets) && isCount(entry.bytes)
      ? [{ displayName: entry.displayName, email: entry.email, sheets: entry.sheets, bytes: entry.bytes }]
      : []);
}

export function readRefusal(err: unknown, fallback: string): GameSystemRefusal {
  const data = body(err);
  const { characters, characterTemplates } = data;
  return {
    message: apiErrorMessage(err) || fallback,
    issues: readIssues(data.issues),
    changes: readChangeReport(data.changes),
    sheets: isCount(characters) && isCount(characterTemplates) ? { characters, characterTemplates } : null,
    retiredValues: readRetiredValues(data.retiredValues),
    removal: readRemovalCounts(data.counts),
    heaviestAccounts: readHeavyAccounts(data.heaviestAccounts),
  };
}
