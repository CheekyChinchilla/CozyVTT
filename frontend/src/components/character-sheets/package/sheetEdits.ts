/**
 * Editing a character's sheet of an installed game system: the sheet the
 * editor starts from, each change made to it, and what a save sends.
 *
 * The sheet is stored flat, one key for each field or section by its id,
 * and the server's schema for the package decides what is kept
 * (backend/src/game-systems/packageSchema.ts). The editor works on the
 * stored sheet itself, so every key it does not draw (one a later version
 * of the package dropped, the keys CozyVTT keeps on every sheet) goes back
 * as it was. Two kinds of key are never sent: a value a formula works out,
 * which the server works out again and never stores, and, from anyone but
 * the GM of the character's campaign, a part for the GM alone, which the
 * server keeps as stored whatever a player sends.
 *
 * The sheet and the package are both a stranger's, so a key is read as the
 * object's own (`ownKeys`) and written into a new object, never through a
 * member every object has.
 */

import type { ListSection } from '@/types/flexible-character-sheet';
import type { SystemPackage } from '@/utils/rules/packageDefinition';
import { isSheetObject, ownKeys, storedText, type SheetPart, type SheetReading } from './sheetValues';

/** A sheet as the editor holds it: the stored one, with each change made. */
export type EditedSheet = Readonly<Record<string, unknown>>;

/** The parts of a package that a sheet has a key for: every field of a group, and every section that is no group. */
export function sheetParts(definition: SystemPackage): SheetPart[] {
  return definition.sheet.sections.flatMap((section): SheetPart[] => (section.type === 'group' ? section.fields : [section]));
}

/** Whether a part is drawn in the editor: a part for the GM alone only for the campaign's GM. */
export function editorShows(readerIsGm: boolean): (part: SheetPart) => boolean {
  return (part) => readerIsGm || part.gmOnly !== true;
}

/** The keys the editor never sends: those of the values a formula works out, and, for anyone but the campaign's GM, the parts for the GM alone. */
function keysNotSent(definition: SystemPackage, readerIsGm: boolean): ReadonlySet<string> {
  const shown = editorShows(readerIsGm);
  return new Set(sheetParts(definition).filter((part) => part.type === 'computed' || !shown(part)).map((part) => part.id));
}

/**
 * The sheet as the editor sends it: `data` without the keys it never sends,
 * every other key as it was and where it was. Anything that is no sheet is
 * an empty one. The editor starts from this, and a save sends this.
 */
export function sheetSent(definition: SystemPackage, data: unknown, readerIsGm: boolean): EditedSheet {
  const notSent = keysNotSent(definition, readerIsGm);
  return Object.fromEntries([...ownKeys(data)].filter(([key]) => !notSent.has(key)));
}

/**
 * `value` with its own key `key` holding `next`, or without the key for
 * undefined; anything that is no object is taken as an empty one. A key it
 * holds keeps its place, and a new one goes last.
 */
export function withKey(value: unknown, key: string, next: unknown): Record<string, unknown> {
  const own = isSheetObject(value) ? value : {};
  if (next === undefined) return Object.fromEntries(Object.entries(own).filter(([each]) => each !== key));
  return { ...own, [key]: next };
}

/** The value of a key the sheet holds itself; undefined where it holds none. */
export function ownValue(sheet: EditedSheet, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(sheet, key) ? sheet[key] : undefined;
}

/** A stored list or a table's rows; none for anything else. */
export function rowsOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

/** The rows with the one at `from` moved to `to`; as they were where either is not a row. */
export function movedRow(rows: readonly unknown[], from: number, to: number): unknown[] {
  const moved = [...rows];
  if (from < 0 || to < 0 || from >= rows.length || to >= rows.length) return moved;
  const [row] = moved.splice(from, 1);
  moved.splice(to, 0, row);
  return moved;
}

/**
 * A stored list as the Flexible sheet's list editor takes it. Each entry
 * needs an id of its own there, so one stored without a usable id, or with
 * an earlier entry's, is given one for the screen, which is stored only
 * once the list is edited. A tick is passed on only where the list has
 * them and the entry stores one.
 */
export function listItems(stored: unknown, checkable: boolean): ListSection['items'] {
  const taken = new Set<string>();
  return rowsOf(stored).map((entry, index) => {
    const parts = ownKeys(entry);
    const storedId = parts.get('id');
    let id = typeof storedId === 'string' && storedId !== '' && !taken.has(storedId) ? storedId : '';
    for (let place = index + 1; id === ''; place += 1) if (!taken.has(`entry-${place}`)) id = `entry-${place}`;
    taken.add(id);
    const text = storedText(parts.get('text'));
    const checked = parts.get('checked');
    return checkable && typeof checked === 'boolean' ? { id, text, checked } : { id, text };
  });
}

/** The list editor's entries as a sheet stores them: an id and a text, and a tick where the list has them and the entry has one. */
export function storedItems(items: ListSection['items'], checkable: boolean): { id: string; text: string; checked?: boolean }[] {
  return items.map((item) => (checkable && item.checked !== undefined ? { id: item.id, text: item.text, checked: item.checked } : { id: item.id, text: item.text }));
}

/** A sheet being edited, as each section's editor is handed it. */
export interface SheetEditing {
  /** The sheet as it is now, read as the view reads one; it rolls nothing. */
  readonly reading: SheetReading;
  /** Changes the sheet's key `id` to what `next` makes of its value now; undefined takes the key away. */
  readonly change: (id: string, next: (current: unknown) => unknown) => void;
  /** The field the character's name is kept in. */
  readonly nameField: string;
  /** Whether Save found the name empty. */
  readonly nameMissing: boolean;
}
