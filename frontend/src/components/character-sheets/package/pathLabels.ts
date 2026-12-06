/**
 * What a sheet of an installed game system calls each of its places, for
 * the words a stale save's changes and conflicts are listed in
 * (utils/reapplyEdits.ts, `describePath`): a field by its label, a section
 * by its title, a table's row by what the sheet calls it and a cell by its
 * column's label, a list's entry by its text.
 *
 * The sheet is keyed by the package's ids, which are not the words a player
 * reads. A key the package does not have, such as one CozyVTT keeps on
 * every sheet, is left to its own words. The ids are looked up in Maps, so
 * a key named as a member every object has finds nothing.
 */

import type { PathLabel } from '@/utils/reapplyEdits';
import { systemEntry } from '@/game-systems/registry';
import type { PackageTableSection, SystemPackage } from '@/utils/rules/packageDefinition';
import { fixedRowName, freeRowName, ownKeys, storedText } from './sheetValues';

interface Labelled {
  /** The field's label, or the section's title. */
  readonly label: string;
  /** The table it is, when it is one. */
  readonly table: PackageTableSection | null;
  /** Whether it is a list, whose entries are named by their text. */
  readonly list: boolean;
}

/** What the sheet of `definition` calls each place of it that the package names. */
export function packagePathLabels(definition: SystemPackage): PathLabel {
  const parts = new Map<string, Labelled>();
  const rowNames = new Map<string, ReadonlyMap<string, string>>();
  const columnLabels = new Map<string, ReadonlyMap<string, string>>();
  const take = (id: string, labelled: Labelled): void => {
    // The first of an id is the one a sheet holds.
    if (!parts.has(id)) parts.set(id, labelled);
  };

  for (const section of definition.sheet.sections) {
    if (section.type === 'group') {
      for (const field of section.fields) take(field.id, { label: field.label, table: null, list: false });
      continue;
    }
    take(section.id, { label: section.title, table: section.type === 'table' ? section : null, list: section.type === 'list' });
    if (section.type === 'table' && !rowNames.has(section.id)) {
      rowNames.set(section.id, new Map((section.fixedRows ?? []).map((row) => [row.id, fixedRowName(section, row)])));
      columnLabels.set(section.id, new Map(section.columns.map((column) => [column.id, column.label])));
    }
  }

  return (path, value) => {
    const [first, second, third] = path;
    if (typeof first !== 'string') return null;
    const part = parts.get(first);
    if (part === undefined) return null;
    if (path.length === 1) return part.label;

    if (part.table !== null) {
      const fixed = part.table.rows === 'fixed';
      if (path.length === 2) {
        if (fixed) return typeof second === 'string' ? rowNames.get(first)?.get(second) ?? null : null;
        return typeof second === 'number' ? freeRowName(part.table, ownKeys(value), second) : null;
      }
      return path.length === 3 && typeof third === 'string' ? columnLabels.get(first)?.get(third) ?? null : null;
    }

    if (part.list && path.length === 2 && typeof second === 'number') {
      const text = storedText(ownKeys(value).get('text')).trim();
      return text === '' ? null : text;
    }
    return null;
  };
}

/**
 * What the sheet of a character or template on `gameSystem` calls its
 * places, for a stale save's dialog: an installed package's labels, from the
 * definition the page holds. Undefined for any other system, and for a
 * package whose definition the page does not hold, whose changes are then
 * named from their keys.
 */
export function sheetPathLabels(gameSystem: string | null | undefined): PathLabel | undefined {
  const entry = systemEntry(gameSystem);
  return entry.kind === 'package' && entry.definition !== null ? packagePathLabels(entry.definition) : undefined;
}
