/**
 * The sheet a new package character or template starts as from a character
 * file, which names the version of the package it was exported under.
 *
 * What the installed version has no place for, or no longer takes, is kept
 * in the sheet's record of values no longer on the sheet, as an update of
 * the package keeps what its new version has no place for (retiredValues.ts,
 * the sheet held to the installed version as if stored under it): a value a
 * part no longer takes is named by that part's label and type, one of no
 * part by its key, each with the file's version. It is never dropped unseen,
 * and the sheet is never refused for it. The request's own `retired` is
 * never read: only the server writes the record. A key that is no id any
 * version of a package could give a part is left out, as a key of no part
 * always was. A value of a part only the GM reads goes into the record only
 * where the one creating may write that part (the GM of the character's
 * campaign), and never into a template's.
 */

import type { SystemPackage } from '../utils/rules/packageDefinition';
import { PACKAGE_RETIRED_KEY } from '../utils/rules/packageRetired';
import { packageIdProblem } from '../validators/systemPackage/schema';
import { SHEET_CHROME } from '../validators/game-systems/sheetChrome';
import { retireForDefinition } from './retiredValues';

const CHROME: ReadonlySet<string> = new Set(Object.keys(SHEET_CHROME));

/** What a create is answered when what has no place on the sheet would be more than its record keeps. */
export const TOO_MUCH_WITHOUT_PLACE = 'This sheet holds more values its game system has no place for than a sheet can keep, so it was not created.';

export interface SheetToCreate {
  /** The installed definition. */
  definition: SystemPackage;
  /** What the request sent as the sheet. */
  sent: unknown;
  /** The version of the package the character file names. */
  version: string;
  kind: 'character' | 'characterTemplate';
  /** Whether the one creating may write the parts only the GM reads. */
  mayWriteGmOnly: boolean;
  /** When the sheet is made, as an ISO 8601 date and time. */
  now: string;
}

export type CreatedSheet =
  /** The sheet to check and store, and the record to keep beside it, or null for none. */
  | { ok: true; sheet: unknown; retired: Record<string, unknown> | null }
  /** The record would hold more than a sheet keeps. */
  | { ok: false };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The ids of the definition's parts only the GM reads. */
function gmOnlyParts(definition: SystemPackage): Set<string> {
  const ids = new Set<string>();
  for (const section of definition.sheet.sections) {
    if (section.type === 'group') {
      for (const field of section.fields) if (field.gmOnly === true) ids.add(field.id);
    } else if (section.gmOnly === true) {
      ids.add(section.id);
    }
  }
  return ids;
}

/** The sheet `input.sent` starts as, and the record of what had no place on it. Never throws for any value sent. */
export function sheetToCreate(input: SheetToCreate): CreatedSheet {
  const { sent, definition } = input;
  if (!isObject(sent)) return { ok: true, sheet: sent, retired: null };
  // Only keys a part of some version could have, and the keys every sheet carries; never the request's record.
  const keys = Object.keys(sent).filter((key) => key !== PACKAGE_RETIRED_KEY && (CHROME.has(key) || packageIdProblem(key) === null));
  const sheet: Record<string, unknown> = {};
  for (const key of keys) Object.defineProperty(sheet, key, { value: sent[key], enumerable: true, writable: true, configurable: true });

  // Held to the installed version as if stored under it: a value a part no longer takes is named by that part, one of no part by its key.
  const result = retireForDefinition({
    sheet,
    before: definition,
    after: definition,
    version: input.version,
    retiredAt: input.now,
    kind: input.kind,
  });
  if (result.kind === 'overLimit') return { ok: false };
  // What does not fit and was kept nowhere is refused by the sheet's schema, as before.
  if (result.kind !== 'changed' || !isObject(result.sheet)) return { ok: true, sheet, retired: null };

  const { [PACKAGE_RETIRED_KEY]: record, ...kept } = result.sheet;
  if (!isObject(record)) return { ok: true, sheet: kept, retired: null };
  const gmOnly = input.kind === 'characterTemplate' || !input.mayWriteGmOnly ? gmOnlyParts(definition) : new Set<string>();
  const retired: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (gmOnly.has(key)) continue;
    Object.defineProperty(retired, key, { value, enumerable: true, writable: true, configurable: true });
  }
  return { ok: true, sheet: kept, retired: Object.keys(retired).length === 0 ? null : retired };
}
