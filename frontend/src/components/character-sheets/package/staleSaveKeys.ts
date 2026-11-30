/**
 * What a stale save's reapply step needs to know of a package sheet's keys
 * (utils/reapplyEdits.ts, SheetKeys). The record of values no longer on the
 * sheet, which the server keeps as stored whatever a save sends, is left
 * out of what is compared and of what is sent. A key the package's version
 * now on the server has no part for, and the newest stored sheet does not
 * hold, is no longer on the sheet: a change to it is listed apart and not
 * sent. The definition is fetched afresh for this, since the page may still
 * hold the version an update replaced, and the save of the merged sheet
 * names its checksum; where it cannot be had, only the record is left out.
 */

import { sameValue, type SheetKeys } from '@/utils/reapplyEdits';
import type { SystemPackage } from '@/utils/rules/packageDefinition';
import api from '@/services/api';
import { canNamePackage } from '@/constants/game-systems';
import { PACKAGE_RETIRED_KEY, packageSheetWithoutRetired } from '@/utils/rules/packageRetired';
import { sheetParts } from './sheetEdits';
import { ownKeys } from './sheetValues';

const SERVER_KEEPS: ReadonlySet<string> = new Set([PACKAGE_RETIRED_KEY]);

/** The ids of the parts a sheet of `definition` stores; null where the server's answer is not shaped as a package. */
function storedPartIds(definition: SystemPackage): Set<string> | null {
  try {
    const parts = sheetParts(definition);
    return new Set(parts.filter((part) => part.type !== 'computed').map((part) => part.id));
  } catch {
    return null;
  }
}

/**
 * What the reapply step is told of the keys of a sheet on `gameSystem`,
 * given the newest version fetched; nothing for a system that is no package.
 */
export function packageStaleSaveKeys(gameSystem: string | null | undefined): ((latest: unknown) => Promise<SheetKeys>) | undefined {
  if (!canNamePackage(gameSystem)) return undefined;
  return async (latest) => {
    try {
      const reply = await api.getGameSystemDefinition(gameSystem);
      const parts = storedPartIds(reply.definition);
      if (parts === null) return { serverKeeps: SERVER_KEEPS };
      const held = ownKeys(latest);
      return { serverKeeps: SERVER_KEEPS, onSheet: (key) => parts.has(key) || held.has(key), version: reply.checksum };
    } catch {
      return { serverKeeps: SERVER_KEEPS };
    }
  };
}

/**
 * Whether an open editor whose form was made from the sheet `opened` may
 * go on from the version a discard answered with: only where that version
 * holds what `opened` held, the record aside, so its next save is not
 * refused for the discard. Where something else changed meanwhile, the
 * editor keeps its version, and its next save is refused and carried over
 * as any stale save is.
 */
export function discardKeepsForm(opened: unknown, answered: unknown): boolean {
  return sameValue(packageSheetWithoutRetired(opened), packageSheetWithoutRetired(answered));
}
