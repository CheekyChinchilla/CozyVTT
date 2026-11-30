/**
 * What a stale save's reapply step needs to know of a package sheet's keys
 * (utils/reapplyEdits.ts, SheetKeys): the record of values no longer on the
 * sheet, which the server keeps as stored whatever a save sends, is left
 * out of what is compared and of what is sent.
 */

import type { SheetKeys } from '@/utils/reapplyEdits';
import { canNamePackage } from '@/constants/game-systems';
import { PACKAGE_RETIRED_KEY } from '@/utils/rules/packageRetired';

const PACKAGE_SHEET_KEYS: SheetKeys = { serverKeeps: new Set([PACKAGE_RETIRED_KEY]) };

/** What the reapply step is told of the keys of a sheet on `gameSystem`; nothing for a system that is no package. */
export function packageStaleSaveKeys(gameSystem: string | null | undefined): SheetKeys | undefined {
  return canNamePackage(gameSystem) ? PACKAGE_SHEET_KEYS : undefined;
}
