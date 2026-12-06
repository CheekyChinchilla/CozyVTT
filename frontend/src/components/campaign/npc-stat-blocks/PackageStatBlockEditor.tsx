/**
 * The stat block editor of a creature of an installed game system package
 * whose `creatures` block the page holds: the token editor's, a token
 * template's and the Creature Library's (StatBlockEditor and CreatureForm
 * hand it the stat block on the `package` model).
 *
 * It draws what the package's creature has: the block's sections through
 * the package sheet editor's boxes (components/character-sheets/package/),
 * the creature's hit points, the lists of names and descriptions the
 * package names under its own titles, and notes. The rest of the stat block
 * every system shares (AC, speed, the six scores, a rating, the detail
 * lines, the lists the package does not name) is not shown, and is kept as
 * stored.
 *
 * - The creature's values are kept under `values`, by the ids of its parts,
 *   in the shapes a sheet stores them. Every change writes the stat block
 *   with the changed part and keeps every other key as it was: a value
 *   outside its part's bounds (the package updated since), of a kind the
 *   part does not hold, or under a key the package has no part for, is
 *   shown as the box can and kept until that part is edited. The server
 *   decides what is kept, and refuses a stat block holding a number outside
 *   its part's bounds, so a line at the top names each such part and what
 *   it takes.
 * - A value a formula works out is read out and never stored. Hit points
 *   the package fixes or works out are read out too, and written into
 *   `hpMax` with every change; where the values give no answer, "—" is
 *   shown and `hpMax` is left out, which the server takes (a token placed
 *   from the creature then starts with 10). Nothing is written as the
 *   editor opens.
 * - The groups' columns follow the editor's own width (`@container`), since
 *   it is drawn in panels narrower than a sheet.
 * - Every change names the stat block for the package, which the server
 *   checks its values against.
 * - Everything the package names is drawn as text: a label, a title, an
 *   option. None of it is markup, a class or a link.
 */

import { useId, useRef } from 'react';
import { Plus, X } from 'lucide-react';
import type { NpcStatBlock } from '@/types';
import type { PackageCreatureList, PackageCreatures } from '@/utils/rules/packageDefinition';
import { creatureHitPointMaximum } from '@/utils/rules/packageCreatures';
import { PACKAGE_MAX_CREATURE_ROWS } from '@/constants/sheetLimits';
import { STAT_BLOCK_LIMITS } from '@/constants/statBlockLimits';
import { NO_NUMBER, isSheetObject, numberText, ownKeys, tableRows } from '@/components/character-sheets/package/sheetValues';
import { packageNumberBounds, packageNumberFits } from '@/utils/rules/packageSheet';
import { ownValue, withKey, type SheetEditing } from '@/components/character-sheets/package/sheetEdits';
import { GroupEditor } from '@/components/character-sheets/package/sections/GroupEditor';
import { TableEditor } from '@/components/character-sheets/package/sections/TableEditor';
import { SectionFrame } from '@/components/character-sheets/package/sections/SectionFrame';
import { FieldEditCard } from '@/components/character-sheets/package/fields/FieldEditCard';
import { PackageNumberInput, numberBoundsText } from '@/components/character-sheets/package/PackageNumberInput';
import { BOX } from '@/components/character-sheets/package/editorBoxes';
import type { PackageCreatureEntry } from './creatureModel';
import { unnamedLists } from './PackageStatBlockView';

interface PackageStatBlockEditorProps {
  statBlock: NpcStatBlock;
  /** Told the whole stat block after each change, named for the package. */
  onChange: (updated: NpcStatBlock) => void;
  /** The package's entry, with its creatures held. */
  entry: PackageCreatureEntry;
}

/** What hit points are called where the package names nothing. */
const HIT_POINTS = 'Hit points';

/** The bounds of a stat block's most hit points, as the server keeps them. */
const HIT_POINT_BOUNDS = { min: 1, max: STAT_BLOCK_LIMITS.maxHitPoints, integer: true };

type ListEntry = { name: string; description: string };

/**
 * The classes of a creature group's columns: one in a narrow editor, and up
 * to as many as the package asks for as the editor widens, by its own width.
 * Written out whole so the stylesheet has each.
 */
const CREATURE_COLUMNS = [
  'grid-cols-1',
  'grid-cols-1 @xs:grid-cols-2',
  'grid-cols-1 @xs:grid-cols-2 @lg:grid-cols-3',
  'grid-cols-1 @xs:grid-cols-2 @2xl:grid-cols-4',
] as const;

function creatureColumns(columns: number | undefined): string {
  const count = typeof columns === 'number' && Number.isInteger(columns) ? Math.min(Math.max(columns, 1), CREATURE_COLUMNS.length) : 1;
  return CREATURE_COLUMNS[count - 1];
}

/**
 * Each stored number outside its part's bounds, by the part's label (and a
 * table cell's row and column) with what it takes: a package updated since
 * the creature was saved can leave one, and the server refuses the stat
 * block until it is changed.
 */
function numbersOutside(creatures: PackageCreatures, stored: ReadonlyMap<string, unknown>): string[] {
  const outside: string[] = [];
  const check = (name: string, value: unknown, bounds: ReturnType<typeof packageNumberBounds>) => {
    if (typeof value === 'number' && Number.isFinite(value) && !packageNumberFits(value, bounds)) outside.push(`${name}: ${numberBoundsText(bounds)}`);
  };
  for (const section of creatures.sections) {
    if (section.type === 'group') {
      for (const field of section.fields) if (field.type === 'number') check(field.label, stored.get(field.id), packageNumberBounds(field));
      continue;
    }
    tableRows(section, stored).forEach((row, index) => {
      const name = section.rows === 'fixed' ? row.name : `${section.title} ${index + 1}`;
      for (const column of section.columns) if (column.type === 'number') check(`${name}, ${column.label}`, row.cells.get(column.id), packageNumberBounds(column));
    });
  }
  return outside;
}

/** A stored list of names and descriptions as its editor shows it; each entry that is not one is shown empty, and kept until edited. */
function listOf(stored: unknown): unknown[] {
  return Array.isArray(stored) ? stored : [];
}

function entryText(entry: unknown, key: keyof ListEntry): string {
  const value = ownKeys(entry).get(key);
  return typeof value === 'string' ? value : '';
}

const ROW_BUTTON = 'touch-target inline-flex items-center justify-center p-1 rounded-sm text-ink-muted hover:text-danger-ink transition-colors shrink-0 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand';
const ADD_BUTTON = 'flex items-center justify-center gap-2 w-full px-4 py-2 pointer-coarse:min-h-11 bg-moss-green/10 text-brand-ink rounded-lg hover:bg-moss-green/15 transition-colors disabled:opacity-50 disabled:cursor-not-allowed';

/** One of the stat block's lists, under the title the package gives it. */
function ListEditor({ title, items, onChange }: { title: string; items: readonly unknown[]; onChange: (next: unknown[]) => void }) {
  const full = items.length >= STAT_BLOCK_LIMITS.maxListEntries;
  const change = (index: number, key: keyof ListEntry, text: string) =>
    onChange(items.map((item, at) => (at === index ? withKey(item, key, text) : item)));
  return (
    <SectionFrame title={title} gmOnly={false}>
      <div className="p-4 space-y-3">
        {items.map((item, index) => (
          <div key={index} className="flex gap-2 items-start">
            <div className="flex-1 min-w-0 space-y-2">
              <input
                type="text"
                aria-label={`${title} ${index + 1}, name`}
                value={entryText(item, 'name')}
                onChange={(event) => change(index, 'name', event.target.value)}
                placeholder="Name"
                maxLength={STAT_BLOCK_LIMITS.maxEntryNameLength}
                className={`${BOX} font-semibold`}
              />
              <textarea
                aria-label={`${title} ${index + 1}, description`}
                value={entryText(item, 'description')}
                onChange={(event) => change(index, 'description', event.target.value)}
                placeholder="Description"
                maxLength={STAT_BLOCK_LIMITS.maxEntryDescriptionLength}
                rows={2}
                className={`${BOX} resize-y`}
              />
            </div>
            <button
              type="button"
              onClick={() => onChange(items.filter((_item, at) => at !== index))}
              aria-label={`Remove ${title} ${index + 1}`}
              className={ROW_BUTTON}
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        ))}
        <button type="button" onClick={() => onChange([...items, { name: '', description: '' }])} disabled={full} className={ADD_BUTTON}>
          <Plus className="w-4 h-4" aria-hidden="true" />
          {`Add to ${title}`}
        </button>
      </div>
    </SectionFrame>
  );
}

export default function PackageStatBlockEditor({ statBlock, onChange, entry }: PackageStatBlockEditorProps) {
  const { definition, creatureSheet } = entry;
  const creatures = definition.creatures;
  const notesId = useId();
  const hitPointsId = useId();
  // The stat block as last written, so two changes made before the host
  // hands the stat block back both reach it.
  const latest = useRef(statBlock);
  latest.current = statBlock;
  const max = creatures.hitPoints?.max;
  // Every write names the stat block for the package and, where the package
  // gives the hit points' maximum, writes what the values come to.
  const write = (next: NpcStatBlock) => {
    let named: NpcStatBlock = { ...next, gameSystem: entry.id };
    if (max !== undefined) {
      const { hpMax: _stale, ...rest } = named;
      const hpMax = creatureHitPointMaximum(definition, creatureSheet, named.values);
      named = hpMax !== null ? { ...rest, hpMax } : rest;
    }
    latest.current = named;
    onChange(named);
  };

  const values = statBlock.values;
  const stored = ownKeys(values);
  const worked = creatureHitPointMaximum(definition, creatureSheet, values);
  const outside = numbersOutside(creatures, stored);

  const editing: SheetEditing = {
    reading: { stored, values: creatureSheet.over(isSheetObject(values) ? values : {}), shown: () => true, roll: null },
    change: (id, next) => {
      const current = latest.current;
      write({ ...current, values: withKey(current.values, id, next(ownValue(isSheetObject(current.values) ? current.values : {}, id))) });
    },
    nameField: '',
    nameMissing: false,
  };

  const changeList = (list: PackageCreatureList, next: unknown[]) =>
    write({ ...latest.current, [list]: next.length > 0 ? next : undefined });

  const hitPointsLabel = creatures.hitPoints?.label ?? HIT_POINTS;

  return (
    <div className="@container space-y-3 wrap-anywhere">
      {outside.length > 0 && (
        <div role="note" className="rounded-lg border border-danger/30 bg-danger/10 p-3 text-sm text-danger-ink">
          <p>These values are outside what this game system takes now. Change them before the creature can be saved:</p>
          <ul className="mt-1 list-disc pl-5">
            {outside.map((line, index) => <li key={index}>{line}</li>)}
          </ul>
        </div>
      )}
      {creatures.sections.map((section) => (section.type === 'group'
        ? <GroupEditor key={section.id} section={section} editing={editing} columnClasses={creatureColumns(section.columns)} />
        : <TableEditor key={section.id} section={section} editing={editing} maxRows={PACKAGE_MAX_CREATURE_ROWS} />))}

      <section aria-label={hitPointsLabel} className="bg-paper border border-ink/10 rounded-cozy shadow-lg p-4">
        {max === undefined ? (
          <FieldEditCard label={hitPointsLabel} gmOnly={false} boxId={hitPointsId}>
            <PackageNumberInput
              id={hitPointsId}
              value={statBlock.hpMax}
              bounds={HIT_POINT_BOUNDS}
              onChange={(next) => write({ ...latest.current, hpMax: next })}
              className={BOX}
            />
          </FieldEditCard>
        ) : (
          <FieldEditCard label={hitPointsLabel} gmOnly={false}>
            <span className="text-2xl font-bold text-brand-ink">
              {worked !== null ? numberText(worked) : NO_NUMBER}
            </span>
          </FieldEditCard>
        )}
      </section>

      {(creatures.texts ?? []).map((text) => (
        <ListEditor
          key={text.list}
          title={text.title}
          items={listOf(ownKeys(statBlock).get(text.list))}
          onChange={(next) => changeList(text.list, next)}
        />
      ))}
      {/* A list the package does not name that holds entries all the same, such as values an update wrote past the notes. */}
      {unnamedLists(creatures.texts, statBlock).map(([list, title]) => (
        <ListEditor key={list} title={title} items={listOf(ownKeys(statBlock).get(list))} onChange={(next) => changeList(list, next)} />
      ))}

      <SectionFrame title="Notes" gmOnly={false}>
        <div className="p-4">
          <label htmlFor={notesId} className="sr-only">Notes</label>
          <textarea
            id={notesId}
            value={typeof statBlock.notes === 'string' ? statBlock.notes : ''}
            onChange={(event) => write({ ...latest.current, notes: event.target.value || undefined })}
            placeholder="Additional notes..."
            maxLength={STAT_BLOCK_LIMITS.maxNotesLength}
            rows={3}
            className={`${BOX} resize-y`}
          />
        </div>
      </SectionFrame>
    </div>
  );
}
