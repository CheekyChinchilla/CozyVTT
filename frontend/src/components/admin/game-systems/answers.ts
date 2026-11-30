/**
 * What the administrator's game system routes send with a refusal, read off
 * a caught error without trusting its shape: the message, a refused file's
 * issues, an update's change report and the sheets and creatures on the
 * system, and what is on a system whose removal was refused.
 *
 * Anything not shaped as the server writes it is left out, so a malformed
 * answer shows less and never breaks the tab.
 */

import { apiErrorMessage } from '@/utils/errors';
import type {
  CreaturePartsReport, CreaturePlace, OverLimitSheet, PackageChangeReport, PackageIssue, PackagePartChanged, PackagePartRef, PackagePartRemoved,
  RemovalCounts, RetiredValueCounts, SheetValueMoves, StoredShapeChange,
} from '@/types/adminGameSystems';

/** The most issues a refusal lists (the server's PACKAGE_ISSUES_LISTED). */
export const ISSUES_SHOWN = 50;

export interface GameSystemRefusal {
  message: string;
  issues: PackageIssue[] | null;
  changes: PackageChangeReport | null;
  sheets: { characters: number; characterTemplates: number } | null;
  creatures: CreaturesOnSystem | null;
  /** Where the first of the creatures an update was refused for are; empty where the answer names none. */
  creaturePlaces: CreaturePlace[];
  /** What the update would have done to the sheets' values, sent where a sheet's record past its limit held it back. */
  retiredValues: RetiredValueCounts | null;
  /** What is on a system whose removal was refused, as GET .../removal counts it. */
  removal: RemovalCounts | null;
}

/** The creatures, token templates and tokens whose stat block names a system, which an update that changes a creature's stored shape is held back by. */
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

/** A refused file's issues, each `{ path, reason }` as sent, at most ISSUES_SHOWN of them. */
export function readIssues(value: unknown): PackageIssue[] | null {
  if (!Array.isArray(value)) return null;
  return value
    .filter((issue): issue is { path: string; reason: string } => isRecord(issue) && isText(issue.path) && isText(issue.reason))
    .slice(0, ISSUES_SHOWN)
    .map(({ path, reason }) => ({ path, reason }));
}

function partRef(value: unknown): PackagePartRef | null {
  return isRecord(value) && isText(value.id) && isText(value.type) ? { id: value.id, type: value.type as PackagePartRef['type'] } : null;
}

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
  const column = isText(value.column) ? { column: value.column } : {};
  switch (kind) {
    case 'type':
      return isText(value.from) && isText(value.to) ? { kind: 'type', from: value.from, to: value.to } as StoredShapeChange : null;
    case 'nameField':
    case 'checkableRemoved':
      return { kind };
    case 'bounds':
      return { kind: 'bounds', ...column };
    case 'optionsRemoved':
      return { kind: 'optionsRemoved', options: texts(value.options), ...column };
    case 'resourceParts':
      return { kind: 'resourceParts', gained: texts(value.gained), lost: texts(value.lost) };
    case 'tableRows': {
      const rows = (side: unknown) => (side === 'fixed' || side === 'free' ? side : null);
      const from = rows(value.from);
      const to = rows(value.to);
      return from && to ? { kind: 'tableRows', from, to } : null;
    }
    case 'columnsRemoved':
      return { kind: 'columnsRemoved', columns: texts(value.columns) };
    case 'columnType':
      return isText(value.column) && isText(value.from) && isText(value.to)
        ? { kind: 'columnType', column: value.column, from: value.from, to: value.to } as StoredShapeChange
        : null;
    case 'rowsRemoved':
      return { kind: 'rowsRemoved', rows: texts(value.rows) };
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
    isRecord(entry) && isText(entry.id) && typeof entry.gmOnly === 'boolean' ? [{ id: entry.id, gmOnly: entry.gmOnly }] : []
  );
  const creatures = readParts(isRecord(value.creatures) ? value.creatures : {});
  return { ...readParts(value), gmOnlyChanged, creatures };
}

/** The creature counts an answer carries, or null where it carries none: the server counts them only for an update that changes what a creature stores. */
export function readCreaturesOnSystem(value: Record<string, unknown>): CreaturesOnSystem | null {
  const { creatures, tokenTemplates, creatureTokens } = value;
  return isCount(creatures) && isCount(tokenTemplates) && isCount(creatureTokens) ? { creatures, tokenTemplates, creatureTokens } : null;
}

/** The most of the creatures an update was refused for that an answer names (the server's CREATURE_PLACES_LISTED). */
export const CREATURE_PLACES_SHOWN = 20;

const CREATURE_KINDS: readonly CreaturePlace['kind'][] = ['creature', 'tokenTemplate', 'token'];

function readCreaturePlace(value: unknown): CreaturePlace | null {
  if (!isRecord(value) || !isText(value.name)) return null;
  const kind = CREATURE_KINDS.find((known) => known === value.kind);
  if (kind === undefined) return null;
  const { campaign } = value;
  if (campaign === null) return { kind, name: value.name, campaign: null };
  return isRecord(campaign) && isText(campaign.id) && isText(campaign.name) ? { kind, name: value.name, campaign: { id: campaign.id, name: campaign.name } } : null;
}

/** Where the creatures an answer names are, at most CREATURE_PLACES_SHOWN of them; none where it names none shaped as the server writes them. */
export function readCreaturePlaces(value: unknown): CreaturePlace[] {
  return list(value).slice(0, CREATURE_PLACES_SHOWN).flatMap((place) => readCreaturePlace(place) ?? []);
}

function readMoves(value: unknown): SheetValueMoves | null {
  if (!isRecord(value)) return null;
  const { moved, back } = value;
  return isCount(moved) && isCount(back) ? { moved, back } : null;
}

/** The most of the sheets past their limit an answer names (the server's OVER_LIMIT_LISTED). */
export const OVER_LIMIT_SHOWN = 20;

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
  const overLimitSheets = list(value.overLimitSheets).slice(0, OVER_LIMIT_SHOWN).flatMap((sheet) => readOverLimitSheet(sheet) ?? []);
  return { characters, characterTemplates, overLimit, overLimitSheets };
}

/** A removal's counts as sent, or null where any is missing or is no count. The answer is typed whole, so a count added to RemovalCounts must be read here. */
export function readRemovalCounts(value: unknown): RemovalCounts | null {
  if (!isRecord(value)) return null;
  const { campaigns, characters, characterTemplates, creatureTemplates, tokenTemplates, tokens, gmOnlyToNotes, gmOnlyDropped, creatureValuesCut, tooLarge } = value;
  return isCount(campaigns) && isCount(characters) && isCount(characterTemplates) && isCount(creatureTemplates) && isCount(tokenTemplates)
    && isCount(tokens) && isCount(gmOnlyToNotes) && isCount(gmOnlyDropped) && isCount(creatureValuesCut) && isCount(tooLarge)
    ? { campaigns, characters, characterTemplates, creatureTemplates, tokenTemplates, tokens, gmOnlyToNotes, gmOnlyDropped, creatureValuesCut, tooLarge }
    : null;
}

/** What a refusal carries; `fallback` is the message when it carries none (the request never reached the server). */
export function readRefusal(err: unknown, fallback: string): GameSystemRefusal {
  const data = body(err);
  const { characters, characterTemplates } = data;
  return {
    message: apiErrorMessage(err) || fallback,
    issues: readIssues(data.issues),
    changes: readChangeReport(data.changes),
    sheets: isCount(characters) && isCount(characterTemplates) ? { characters, characterTemplates } : null,
    creatures: readCreaturesOnSystem(data),
    creaturePlaces: readCreaturePlaces(data.creaturePlaces),
    retiredValues: readRetiredValues(data.retiredValues),
    removal: readRemovalCounts(data.counts),
  };
}
