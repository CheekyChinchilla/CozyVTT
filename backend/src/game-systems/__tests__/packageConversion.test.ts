/**
 * What a sheet of a game system package becomes when the package is
 * removed: a Flexible sheet that holds every value the sheet held, within
 * the Flexible sheet's limits, with the GM's parts kept apart for the GM's
 * notes; and what a creature's stat block becomes.
 */

import fs from 'fs';
import path from 'path';
import { readSystemPackage, type SystemPackage } from '../../validators/systemPackage';
import { bytesOf, drop, exampleCopy, push, put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import type { JsonValue } from '../../validators/systemPackage/canonical';
import { packageEntry } from '../packageEntry';
import type { PackageSystemEntry } from '../registry';
import { buildSheetSchema } from '../packageSchema';
import { flexibleCharacterDataSchema, type FlexibleCharacterData } from '../../validators/game-systems/flexible.schema';
import {
  FLEXIBLE_MAX_COLUMNS, FLEXIBLE_MAX_FIELDS, FLEXIBLE_MAX_ROWS, FLEXIBLE_MAX_SECTIONS, SHEET_LONG_TEXT_MAX,
} from '../../validators/game-systems/sheetLimits';
import { MAX_NOTE_CONTENT_LENGTH, MAX_NOTE_TITLE_LENGTH } from '../../validators/personalNotes';
import { STAT_BLOCK_LIMITS } from '../../validators/statBlockLimits';
import { MAX_STAT_BLOCK_LENGTH, NpcStatBlockSchema } from '../../validators/statBlock';
import { MAX_REQUEST_BODY_BYTES } from '../../middleware/bodyParsers';
import { gmOnlyPackageEntry, GM_ONLY_VALUES, gmOnlySheet } from '../../__tests__/helpers/gmOnlyPackage';
import { largestPackage, largestSheet } from '../../__tests__/helpers/largestPackageSheet';
import { creatureAsNoSystem } from '../creatureValues';
import {
  CONVERTED_SHEET_BYTES_MAX, furtherSheets, gmNotesFor, sheetToFlexible, type ConversionOptions, type ConvertedRecord, type FlexibleConversion,
} from '../packageConversion';
import { timeBudget } from '../../__tests__/helpers/timeBudget';

type Json = { [key: string]: JsonValue };

function entryOf(change: (pkg: Json) => void = () => {}): PackageSystemEntry {
  const pkg = exampleCopy();
  change(pkg);
  const read = readSystemPackage(bytesOf(pkg));
  if (!read.ok) throw new Error(`refused: ${JSON.stringify(read.issues)}`);
  const made = packageEntry(read.definition);
  if (!made.ok) throw new Error(`refused: ${JSON.stringify(made.issues)}`);
  return made.entry;
}

const example = entryOf();

const record = (entry: PackageSystemEntry = example): ConvertedRecord => ({
  gameSystem: entry.definition.id,
  name: entry.definition.name,
  version: entry.definition.version,
  convertedAt: '2026-11-29T12:00:00.000Z',
});

const asCharacter = { keepPlayerName: true, inCampaign: true } as const;

/** The conversion, which the test expects to fit whole on the Flexible sheet. */
function converted(entry: PackageSystemEntry, data: unknown, options: ConversionOptions = asCharacter): FlexibleConversion {
  const result = sheetToFlexible(entry, data, record(entry), options);
  if (result.rest !== '' || result.every) throw new Error('the sheet did not fit a Flexible sheet whole');
  return result;
}

/** A sheet of the example with every part filled in. */
const filled: Json = {
  themeColor: '#336699',
  playerName: 'Ines',
  name: 'Maren Tolk',
  calling: 'pilot',
  motto: 'Read the water first.',
  veteran: true,
  grit: 40,
  knack: 65,
  nerve: 55,
  strain: { current: 3 },
  luck: 7,
  debts: 'Owes the chandler\nfor rope',
  stamina: { current: 6 },
  trades: { caulk: { value: 30, practised: true }, rig: { value: 45 } },
  tools: [{ id: 'row-1', tool: 'Mallet', condition: 'worn', edge: 2 }],
  cargo: [{ id: 'c1', text: 'Rope', checked: true }, { id: 'c2', text: 'Tar' }],
  story: 'Born on the tide flats',
  gm_notes: 'Secretly a smuggler',
};

describe('a sheet of a package, as a Flexible sheet', () => {
  it('takes each kind of part to the Flexible section that holds it, and drops computed fields, formulas and rolls', () => {
    // The sheet is one the package's schema stores.
    expect(buildSheetSchema(example.definition).safeParse(filled).success).toBe(true);
    const { sheet, gmOnly } = converted(example, filled);
    expect(sheet).toEqual({
      sections: [
        { id: 'identity-text', title: 'Identity', type: 'text', value: 'Name: Maren Tolk\nCalling: Pilot\nMotto: Read the water first.\nSailed through a great storm: Yes' },
        {
          id: 'makings-stats', title: 'Makings', type: 'stats',
          fields: [{ id: 'grit', name: 'Grit', value: 40 }, { id: 'knack', name: 'Knack', value: 65 }, { id: 'nerve', name: 'Nerve', value: 55 }],
        },
        {
          id: 'wear-stats', title: 'Wear', type: 'stats',
          fields: [{ id: 'strain', name: 'Strain', value: 3 }, { id: 'strain-maximum', name: 'Strain, maximum', value: 10 }, { id: 'luck', name: 'Luck', value: 7 }],
        },
        { id: 'wear-text', title: 'Wear', type: 'text', value: 'Debts:\nOwes the chandler\nfor rope' },
        // The maximum the package's formula gives: floor((40 + 55) / 10).
        { id: 'stamina', title: 'Stamina', type: 'stats', fields: [{ id: 'current', name: 'Current', value: 6 }, { id: 'maximum', name: 'Maximum', value: 9 }] },
        {
          id: 'trades', title: 'Trades', type: 'table',
          columns: [{ id: 'trade', name: 'Trade' }, { id: 'value', name: 'Value' }, { id: 'practised', name: 'Practised' }],
          rows: [
            { id: 'caulk', cells: { trade: 'Caulk', value: '30', practised: 'Yes' } },
            { id: 'rig', cells: { trade: 'Rig', value: '45' } },
            { id: 'haggle', cells: { trade: 'Haggle' } },
            { id: 'forecast', cells: { trade: 'Forecast' } },
            { id: 'swim', cells: { trade: 'Swim' } },
          ],
        },
        {
          id: 'tools', title: 'Tools', type: 'table',
          columns: [{ id: 'tool', name: 'Tool' }, { id: 'condition', name: 'Condition' }, { id: 'edge', name: 'Edge' }],
          rows: [{ id: 'row-1', cells: { tool: 'Mallet', condition: 'Worn', edge: '2' } }],
        },
        { id: 'cargo', title: 'Cargo', type: 'list', items: [{ id: 'c1', text: 'Rope', checked: true }, { id: 'c2', text: 'Tar' }] },
        { id: 'story', title: 'Story so far', type: 'text', value: 'Born on the tide flats' },
      ],
      themeColor: '#336699',
      playerName: 'Ines',
      converted: record(),
    });
    expect(gmOnly).toEqual({ text: "GM's notes: Secretly a smuggler", values: 1 });
  });

  it('is the sheet the page\'s Flexible editor is tested with (frontend/src/test/fixtures/convertedExampleSheet.json)', () => {
    const fixture: unknown = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../frontend/src/test/fixtures/convertedExampleSheet.json'), 'utf8'));
    expect(converted(example, filled).sheet).toEqual(fixture);
  });

  it('is a sheet the Flexible schema stores as it is', () => {
    const { sheet } = converted(example, filled);
    const parsed = flexibleCharacterDataSchema.safeParse(sheet);
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual(sheet);
  });

  it('leaves out what the sheet holds nothing for, and a section with nothing in it', () => {
    const { sheet, gmOnly } = converted(example, { name: 'Quiet', motto: '', cargo: [], trades: {}, tools: [], strain: { current: 0 } });
    expect(sheet).toEqual({
      sections: [
        { id: 'identity-text', title: 'Identity', type: 'text', value: 'Name: Quiet' },
        { id: 'wear-stats', title: 'Wear', type: 'stats', fields: [{ id: 'strain', name: 'Strain', value: 0 }, { id: 'strain-maximum', name: 'Strain, maximum', value: 10 }] },
      ],
      converted: record(),
    });
    expect(gmOnly).toEqual({ text: '', values: 0 });
    // Stamina has no maximum on an empty sheet, and so nothing to show.
    expect((converted(example, { strain: { current: 0 } }).sheet.sections ?? []).map((section) => section.id)).toEqual(['wear-stats']);
  });

  it('keeps a resource whose current value nothing wrote as the sheet shows it: at its maximum, or at 0 where it starts empty', () => {
    const { sheet } = converted(example, { name: 'New', grit: 40, nerve: 55, strain: {} });
    expect(sheet.sections).toEqual(expect.arrayContaining([
      { id: 'wear-stats', title: 'Wear', type: 'stats', fields: [{ id: 'strain', name: 'Strain', value: 0 }, { id: 'strain-maximum', name: 'Strain, maximum', value: 10 }] },
      { id: 'stamina', title: 'Stamina', type: 'stats', fields: [{ id: 'current', name: 'Current', value: 9 }, { id: 'maximum', name: 'Maximum', value: 9 }] },
    ]));
  });

  it('keeps the player\'s name for a character and leaves it out for a template', () => {
    expect(converted(example, filled, { keepPlayerName: false, inCampaign: false }).sheet).not.toHaveProperty('playerName');
    expect(converted(example, filled).sheet.playerName).toBe('Ines');
  });

  it('keeps a value of the wrong kind as text, and every key the package has no part for', () => {
    const { sheet } = converted(example, { name: 'Odd', calling: 'sailor', grit: 'forty', strain: { current: 0 }, story: 12, mystery: { a: 1 } });
    expect(sheet.sections).toEqual([
      { id: 'identity-text', title: 'Identity', type: 'text', value: 'Name: Odd\nCalling: sailor' },
      { id: 'makings-text', title: 'Makings', type: 'text', value: 'Grit: forty' },
      { id: 'wear-stats', title: 'Wear', type: 'stats', fields: [{ id: 'strain', name: 'Strain', value: 0 }, { id: 'strain-maximum', name: 'Strain, maximum', value: 10 }] },
      { id: 'story', title: 'Story so far', type: 'text', value: '12' },
      { id: 'other-values', title: 'Other values', type: 'text', value: 'mystery: a 1' },
    ]);
  });

  it('never throws, for a sheet that is no sheet or holds keys every object has', () => {
    for (const data of [null, undefined, 'a sheet', 42, [], [{ name: 'x' }], JSON.parse('{"__proto__": {"name": "x"}, "constructor": 1, "name": "Proto"}') as unknown]) {
      const result = sheetToFlexible(example, data, record(), asCharacter);
      expect(result.rest).toBe('');
      expect(flexibleCharacterDataSchema.safeParse(result.sheet).success).toBe(true);
    }
  });
});

describe('the parts for the GM alone', () => {
  const entry = gmOnlyPackageEntry();

  it('never reach the Flexible sheet, which its owner reads, and are the GM\'s text, each counted', () => {
    const { sheet, gmOnly } = converted(entry, gmOnlySheet());
    const open = JSON.stringify(sheet);
    expect(open).not.toContain(GM_ONLY_VALUES.gm_notes);
    expect(open).not.toContain('Skeleton key');
    expect(open).not.toContain('Favour');
    expect(gmOnly).toEqual({
      text: 'Tools: Tool Skeleton key, Condition Fine, Edge 3\nGM\'s notes: Owes the harbour master a season of pilotage\nFavour owed: 2 of 5',
      values: 3,
    });
  });

  it('are the GM\'s when they were retired, and an open retired value has a section of its own', () => {
    // The record an update of the package writes on a sheet: each value the new version had no place for, under its part's id.
    const data = {
      ...gmOnlySheet(),
      retired: {
        old_skill: { label: 'Old skill', value: 45, version: '1.0.0', retiredAt: '2026-11-28T10:00:00.000Z' },
        old_gear: { label: 'Old gear', value: [{ id: 'g1', text: 'Lantern' }], version: '1.0.0', retiredAt: '2026-11-28T10:00:00.000Z' },
        old_secret: { label: 'Old secret', value: 'Knows the cove', version: '1.0.0', retiredAt: '2026-11-28T10:00:00.000Z', gmOnly: true },
      },
    };
    const { sheet, gmOnly } = converted(entry, data);
    expect(sheet.sections).toContainEqual({
      id: 'retired-values', title: 'Values no longer on the sheet', type: 'text', value: 'Old skill (version 1.0.0): 45\nOld gear (version 1.0.0): text Lantern',
    });
    expect(JSON.stringify(sheet)).not.toContain('Knows the cove');
    expect(gmOnly.text).toContain('Old secret (version 1.0.0): Knows the cove');
    expect(gmOnly.values).toBe(4);
  });

  it('keep every value of a part that left the sheet more than once, each the GM\'s or open by its own mark, and name choices, columns and rows', () => {
    const at = '2026-11-28T10:00:00.000Z';
    const data = {
      ...gmOnlySheet(),
      retired: {
        rank: {
          label: 'Rank', value: 'mate', version: '3.0.0', retiredAt: at, type: 'select', options: [{ id: 'mate', label: 'First mate' }],
          earlier: [
            { label: 'Rank', value: 'captain', version: '2.0.0', retiredAt: at, gmOnly: true, type: 'select', options: [{ id: 'captain', label: 'Hidden captain' }] },
            { label: 'Rank', value: 'hand', version: '1.0.0', retiredAt: at, type: 'select', options: [{ id: 'hand', label: 'Deck hand' }] },
          ],
        },
        old_trades: {
          label: 'Old trades', value: { caulk: { practised: true, grade: 'fine' } }, version: '1.0.0', retiredAt: at, type: 'table',
          columns: [{ id: 'practised', label: 'Practised', type: 'boolean' }, { id: 'grade', label: 'Grade', type: 'select', options: [{ id: 'fine', label: 'Fine work' }] }],
          rows: [{ id: 'caulk', label: 'Caulking' }],
        },
        old_tools: {
          label: 'Old tools', value: [{ id: 'r', edge: 5 }], version: '2.0.0', retiredAt: at, type: 'table',
          columns: [{ id: 'edge', label: 'Edge', type: 'computed' }],
        },
      },
    };
    const { sheet, gmOnly } = converted(entry, data);
    expect(sheet.sections).toContainEqual({
      id: 'retired-values', title: 'Values no longer on the sheet', type: 'text',
      value: 'Rank (version 3.0.0): First mate\nRank (version 1.0.0): Deck hand\nOld trades (version 1.0.0): Caulking: Practised: Yes, Grade: Fine work\nOld tools (version 2.0.0): Row 1: Edge: 5',
    });
    expect(JSON.stringify(sheet)).not.toMatch(/Hidden captain|captain/);
    expect(gmOnly.text).toContain('Rank (version 2.0.0): Hidden captain');
  });

  it('give a record entry not shaped as the server writes one to the GM, whole', () => {
    const data = { ...gmOnlySheet(), retired: { odd: { label: 'Odd', value: 'Written by hand into the database', gmOnly: 'yes' } } };
    const { sheet, gmOnly } = converted(entry, data);
    expect(JSON.stringify(sheet)).not.toContain('Written by hand');
    expect(gmOnly.text).toContain('Written by hand into the database');
  });

  it('go to notes titled with the character\'s name and the package\'s, each within a note\'s limits', () => {
    const date = new Date('2026-11-29T12:00:00.000Z');
    const one = gmNotesFor({ characterName: 'Maren Tolk', packageName: 'Brine & Bellows', version: '1.0.0', date, text: "GM's notes: Secretly a smuggler" });
    expect(one).toEqual([{
      title: 'Maren Tolk (Brine & Bellows)',
      content: "GM-only values of Maren Tolk's sheet, kept when the game system Brine & Bellows 1.0.0 was removed from this server on 2026-11-29.\n\nGM's notes: Secretly a smuggler",
    }]);

    const long = gmNotesFor({ characterName: 'N'.repeat(200), packageName: 'P'.repeat(200), version: '1.0.0', date, text: `Notes:\n${'z'.repeat(250_000)}` });
    expect(long.length).toBe(3);
    for (const note of long) {
      expect(note.title.length).toBeLessThanOrEqual(MAX_NOTE_TITLE_LENGTH);
      expect(note.content.length).toBeLessThanOrEqual(MAX_NOTE_CONTENT_LENGTH);
    }
    expect(long.map((note) => note.title.endsWith(', part 2'))).toEqual([false, true, false]);
    expect(long.map((note) => note.content).join('').replace(/[^z]/g, '').length).toBe(250_000);
  });
});

describe('the largest sheet a request can store', () => {
  const definition: SystemPackage = largestPackage('largest-sheet');
  const made = packageEntry(definition);
  if (!made.ok) throw new Error('the largest package has no entry');
  const entry = made.entry;
  const { data, markers } = largestSheet();

  it('is a sheet the package stores, within a request\'s body', () => {
    expect(Buffer.byteLength(JSON.stringify({ data }))).toBeLessThanOrEqual(MAX_REQUEST_BODY_BYTES);
    expect(buildSheetSchema(definition).safeParse(data).success).toBe(true);
  });

  it('converts within the Flexible sheet\'s limits, every open value in it and every value of the GM\'s in the GM\'s text', () => {
    const started = Date.now();
    const { sheet, gmOnly } = converted(entry, data);
    expect(Date.now() - started).toBeLessThan(timeBudget(5000));

    const parsed = flexibleCharacterDataSchema.safeParse(sheet);
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual(sheet);
    const sections = (sheet as FlexibleCharacterData).sections ?? [];
    expect(sections.length).toBeLessThanOrEqual(FLEXIBLE_MAX_SECTIONS);
    for (const section of sections) {
      if (section.type === 'stats') expect(section.fields.length).toBeLessThanOrEqual(FLEXIBLE_MAX_FIELDS);
      if (section.type === 'list') expect(section.items.length).toBeLessThanOrEqual(FLEXIBLE_MAX_ROWS);
      if (section.type === 'table') {
        expect(section.rows.length).toBeLessThanOrEqual(FLEXIBLE_MAX_ROWS);
        expect(section.columns.length).toBeLessThanOrEqual(FLEXIBLE_MAX_COLUMNS);
      }
      if (section.type === 'text') expect(section.value.length).toBeLessThanOrEqual(SHEET_LONG_TEXT_MAX);
    }
    expect(new Set(sections.map((section) => section.id)).size).toBe(sections.length);

    const open = JSON.stringify(sheet);
    expect(markers.open.filter((marker) => !open.includes(marker))).toEqual([]);
    expect(markers.gmOnly.filter((marker) => open.includes(marker))).toEqual([]);
    expect(markers.gmOnly.filter((marker) => !gmOnly.text.includes(marker))).toEqual([]);
    // Both long texts of 100,000 characters are there whole.
    expect(open.split(' x').length - 1 + open.split(' y').length - 1).toBeGreaterThan(99_000);
  });
});

/** Bytes of a value written as JSON, as a request carries it. */
const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));

describe('a sheet of tables beside a great deal of text', () => {
  /** A group with the name and three long texts, and 99 tables a player adds rows to: the most tables a package can have. */
  const tables = entryOf((pkg) => {
    put(pkg, 'sheet.sections', [{
      id: 'identity', type: 'group', title: 'Identity',
      fields: [{ id: 'name', label: 'Name', type: 'text' }, ...[1, 2, 3].map((n) => ({ id: `notes_${n}`, label: `Notes ${n}`, type: 'longtext' }))],
    }]);
    for (let index = 0; index < 99; index++) {
      push(pkg, 'sheet.sections', {
        id: `t${index}`, type: 'table', title: `Table ${index}`, rows: 'free',
        columns: [{ id: 'what', label: 'What', type: 'text' }, { id: 'count', label: 'Count', type: 'number' }],
      });
    }
    for (const key of ['table', 'presets']) drop(pkg, key);
  });

  it('converts within the Flexible limits, every value kept, the values no longer on the sheet and keys of no part among them', () => {
    const data: Json = { name: 'Ledger', mystery: 'kept anyway', retired: { old_skill: { label: 'Old skill', value: 45, version: '1.0.0', retiredAt: '2026-11-28T10:00:00.000Z' } } };
    for (const n of [1, 2, 3]) data[`notes_${n}`] = `Notes${n} `.padEnd(SHEET_LONG_TEXT_MAX, 'n');
    const markers: string[] = ['Ledger', 'kept anyway', 'Old skill (version 1.0.0): 45'];
    for (let index = 0; index < 99; index++) {
      data[`t${index}`] = [{ id: 'r1', what: `Rope${index}`, count: 7_100_000 + index }, { id: 'r2', what: `Tar${index}`, count: 7_200_000 + index }];
      markers.push(`Rope${index}`, String(7_100_000 + index), `Tar${index}`, String(7_200_000 + index));
    }
    expect(bytes({ data })).toBeLessThanOrEqual(MAX_REQUEST_BODY_BYTES);
    expect(buildSheetSchema(tables.definition).safeParse(data).success).toBe(true);

    const { sheet } = converted(tables, data);
    const sections = (sheet as FlexibleCharacterData).sections ?? [];
    expect(sections.length).toBeLessThanOrEqual(FLEXIBLE_MAX_SECTIONS);
    expect(flexibleCharacterDataSchema.safeParse(sheet).data).toEqual(sheet);
    const open = JSON.stringify(sheet);
    expect(markers.filter((marker) => !open.includes(marker))).toEqual([]);
    // As many tables as fit stay tables; the rest are written as lines under their titles, a header and a row a line.
    expect(sections.filter((section) => section.type === 'table').length).toBeGreaterThan(90);
    expect(open).toContain('Table 98\\nWhat | Count\\nRope98 | 7100098\\nTar98 | 7200098');
  });
});

describe('the size of a converted sheet', () => {
  it('leaves room in a save for everything else a save sends', () => {
    expect(CONVERTED_SHEET_BYTES_MAX).toBeLessThan(MAX_REQUEST_BODY_BYTES - 8 * 1024);
  });

  it('stays within what a save may send, for the largest sheet and for one whose tables fill most of a request', () => {
    const definition = largestPackage('largest-sized');
    const made = packageEntry(definition);
    if (!made.ok) throw new Error('the largest package has no entry');
    const { data } = largestSheet();
    expect(bytes(converted(made.entry, data).sheet)).toBeLessThanOrEqual(CONVERTED_SHEET_BYTES_MAX);

    // Three more number columns written in every fixed row: a stored sheet of about 900 KB, whose tables as tables would pass the limit.
    const grown: Json = JSON.parse(JSON.stringify(data)) as Json;
    let next = 8_000_000;
    const markers: string[] = [];
    for (let table = 0; table < 14; table++) {
      const rows = grown[`tf${table}`] as Json;
      for (let row = 10; row < 500; row++) {
        const cells = rows[`r${row}`] as Json;
        for (const column of ['c4', 'c8', 'c12']) {
          cells[column] = next;
          markers.push(String(next++));
        }
      }
    }
    expect(bytes({ data: grown })).toBeLessThanOrEqual(MAX_REQUEST_BODY_BYTES);
    expect(buildSheetSchema(definition).safeParse(grown).success).toBe(true);
    const result = converted(made.entry, grown);
    expect(bytes(result.sheet)).toBeLessThanOrEqual(CONVERTED_SHEET_BYTES_MAX);
    const open = JSON.stringify(result.sheet);
    expect(markers.filter((marker) => !open.includes(marker))).toEqual([]);
  });
});

/** Every text a converted sheet shows, its sections' values one after another. */
const sheetText = (sheet: FlexibleCharacterData): string =>
  (sheet.sections ?? []).map((section) => (section.type === 'text' ? section.value : JSON.stringify(section))).join('\n');

/** How many times `needle` is in `text`. */
const timesIn = (text: string, needle: string): number => text.split(needle).length - 1;

/** A sheet as a Flexible sheet holds it, within its limits and what a save may send. */
function expectWithinLimits(sheet: FlexibleCharacterData): void {
  expect(flexibleCharacterDataSchema.safeParse(sheet).data).toEqual(sheet);
  expect((sheet.sections ?? []).length).toBeLessThanOrEqual(FLEXIBLE_MAX_SECTIONS);
  expect(bytes(sheet)).toBeLessThanOrEqual(CONVERTED_SHEET_BYTES_MAX);
}

describe('a sheet whose choices sit under labels much longer than their ids', () => {
  /**
   * A package the reader accepts with a free table of 50 choice columns,
   * each choice stored as a one-letter id under a label of 200 characters,
   * and a sheet of 900 rows of them: about 453 KB as a request, and a
   * sheet the package stores, whose labels written out come to some 9 MB.
   */
  const LABEL = (column: number): string => `Choice of column ${column} `.padEnd(200, '.');
  const choices = entryOf((pkg) => {
    push(pkg, 'sheet.sections', {
      id: 'picks', type: 'table', title: 'Picks', rows: 'free',
      columns: Array.from({ length: 50 }, (_, column) => ({ id: `c${column}`, label: `Col ${column}`, type: 'select', options: [{ id: 'a', label: LABEL(column) }, { id: 'b', label: 'Unused' }] })),
    });
  });
  const rows = Array.from({ length: 900 }, (_, row): Json => {
    const cells: Json = { id: `r${row}` };
    for (let column = 0; column < 50; column++) cells[`c${column}`] = 'a';
    return cells;
  });
  const data: Json = { ...filled, picks: rows };

  it('is a sheet the package stores, within a request\'s body', () => {
    expect(bytes({ data })).toBeGreaterThan(450_000);
    expect(bytes({ data })).toBeLessThanOrEqual(MAX_REQUEST_BODY_BYTES);
    expect(buildSheetSchema(choices.definition).safeParse(data).success).toBe(true);
  });

  it('fits whole with each choice written as its id and each label once, in a legend', () => {
    const result = sheetToFlexible(choices, data, record(choices), asCharacter);
    expect(result.rest).toBe('');
    expectWithinLimits(result.sheet);
    const sections = result.sheet.sections ?? [];
    const legend = sections.find((section) => section.id === 'choice-labels');
    expect(legend).toMatchObject({ title: 'Choices', type: 'text' });
    const text = sheetText(result.sheet);
    for (let column = 0; column < 50; column++) {
      expect(timesIn(text, LABEL(column))).toBe(1);
      expect(legend?.type === 'text' && legend.value.includes(`Picks, Col ${column}: a = ${LABEL(column)}`)).toBe(true);
    }
    // Only the choices the sheet holds are in the legend.
    expect(text).not.toContain('Unused');
    // Every row is kept.
    expect(timesIn(JSON.stringify(sections.filter((section) => section.id !== 'choice-labels')), '"a"')).toBeGreaterThanOrEqual(900 * 50);
    // The GM's values stay apart.
    expect(result.gmOnly.text).toContain('Secretly a smuggler');
    expect(text).not.toContain('Secretly a smuggler');
  });

  it('writes choices by their labels wherever that fits', () => {
    const few = { ...data, picks: rows.slice(0, 3) };
    const result = sheetToFlexible(choices, few, record(choices), asCharacter);
    expect((result.sheet.sections ?? []).some((section) => section.id === 'choice-labels')).toBe(false);
    expect(timesIn(sheetText(result.sheet), LABEL(0))).toBe(3);
  });
});

describe('a sheet larger than a Flexible sheet can hold', () => {
  /** A hundred long texts at their limit: no way of writing them fits one Flexible sheet. */
  const entry = entryOf((pkg) => {
    put(pkg, 'sheet.sections', [{ id: 'identity', type: 'group', title: 'Identity', fields: [{ id: 'name', label: 'Name', type: 'text' }, { id: 'aside', label: 'Aside', type: 'longtext' }] }]);
    for (let index = 0; index < 99; index++) push(pkg, 'sheet.sections', { id: `x${index}`, type: 'longtext', title: `Text ${index}` });
    for (const key of ['table', 'presets']) drop(pkg, key);
  });
  const big: Json = { name: 'Big', aside: 'q'.repeat(SHEET_LONG_TEXT_MAX) };
  for (let index = 0; index < 99; index++) big[`x${index}`] = 'z'.repeat(SHEET_LONG_TEXT_MAX);

  it('keeps what fits within the limits and answers the rest whole, saying where it goes; nothing is cut', () => {
    const result = sheetToFlexible(entry, big, record(entry), asCharacter);
    expect(result.every).toBe(false);
    expectWithinLimits(result.sheet);
    const sections = result.sheet.sections ?? [];
    expect(sections[sections.length - 1]).toEqual({
      id: 'rest-of-sheet', title: 'The rest of this sheet', type: 'text',
      value: "This sheet held more than a Flexible sheet can when the game system Brine & Bellows was removed from this server. The campaign's GM keeps the rest of it in a personal note titled with this character's name.",
    });
    const all = `${sheetText(result.sheet)}${result.rest}`;
    expect(timesIn(all, 'q')).toBe(SHEET_LONG_TEXT_MAX);
    expect(timesIn(all, 'z')).toBe(99 * SHEET_LONG_TEXT_MAX);
  });

  it('says the rest is on further sheets for a character in no campaign or a template, and they hold it all within the limits, named as the rest', () => {
    const result = sheetToFlexible(entry, big, record(entry), { keepPlayerName: false, inCampaign: false });
    const sections = result.sheet.sections ?? [];
    expect(sections[sections.length - 1]).toMatchObject({ id: 'rest-of-sheet', value: expect.stringContaining('The rest of it is on further sheets named after this one, "(rest of the sheet, part 2)" and on.') });
    const further = furtherSheets({ name: 'Big', text: result.rest, record: record(entry) });
    expect(further.length).toBeGreaterThan(8);
    expect(further.map((each) => each.name).slice(0, 2)).toEqual(['Big (rest of the sheet, part 2)', 'Big (rest of the sheet, part 3)']);
    for (const each of further) expectWithinLimits(each.sheet);
    expect(further[0].sheet.sections?.[0]).toMatchObject({
      title: 'Part 2 of Big',
      value: 'This sheet holds part 2 of the sheet Big, which held more than a Flexible sheet can when the game system Brine & Bellows was removed from this server.',
    });
    const all = [sheetText(result.sheet), ...further.map((each) => sheetText(each.sheet))].join('');
    expect(timesIn(all, 'z')).toBe(99 * SHEET_LONG_TEXT_MAX);
  });

  it('gives the campaign GM the rest in notes within a note\'s limits, saying they are values the player could read', () => {
    const result = sheetToFlexible(entry, big, record(entry), asCharacter);
    const notes = gmNotesFor({ characterName: 'Big', packageName: 'Brine & Bellows', version: '1.0.0', date: new Date('2026-11-30T00:00:00Z'), text: result.rest, kind: 'rest' });
    expect(notes[0].title).toBe('Big (Brine & Bellows), rest of the sheet');
    expect(notes[1].title).toBe('Big (Brine & Bellows), rest of the sheet, part 2');
    expect(notes[0].content.startsWith("The rest of Big's sheet, which held more than a Flexible sheet can when the game system Brine & Bellows 1.0.0 was removed from this server on 2026-11-30. These are values its player could read on the sheet; none of them was the GM's alone.\n\n")).toBe(true);
    for (const note of notes) {
      expect(note.title.length).toBeLessThanOrEqual(MAX_NOTE_TITLE_LENGTH);
      expect(note.content.length).toBeLessThanOrEqual(MAX_NOTE_CONTENT_LENGTH);
    }
    const kept = `${sheetText(result.sheet)}${notes.map((note) => note.content).join('')}`;
    expect(timesIn(kept, 'z')).toBe(99 * SHEET_LONG_TEXT_MAX);
  });

  it('with a full record of values no longer on the sheet keeps every one of them, on the sheet or in the rest', () => {
    const retired: Json = {};
    const markers: string[] = [];
    for (let index = 0; bytes(retired) < 1_000_000; index++) {
      const marker = `Retired${7_300_000 + index}`;
      markers.push(marker);
      retired[`old_${index}`] = { label: `Old part ${index}`, value: `${marker} `.padEnd(50_000, 'r'), version: '0.9.0', retiredAt: '2026-11-28T10:00:00.000Z' };
    }
    const result = sheetToFlexible(example, { ...filled, story: '§'.repeat(SHEET_LONG_TEXT_MAX), retired }, record(), asCharacter);
    expectWithinLimits(result.sheet);
    expect(result.rest).not.toBe('');
    const all = `${sheetText(result.sheet)}\n${result.rest}`;
    expect(markers.filter((marker) => !all.includes(marker))).toEqual([]);
    expect(timesIn(all, '§')).toBe(SHEET_LONG_TEXT_MAX);
  });
});

describe('a sheet its definition fails to convert', () => {
  const failing: PackageSystemEntry = { ...gmOnlyPackageEntry(), sheet: { ...gmOnlyPackageEntry().sheet, over: () => { throw new Error('a fault of the server'); } } };
  const data = gmOnlySheet();

  it('is converted by the sheet alone: in a campaign, every value goes to the GM and the sheet says so', () => {
    const result = sheetToFlexible(failing, data, record(failing), asCharacter);
    expect(result.every).toBe(true);
    expect(result.rest).toBe('');
    expect(result.sheet.sections).toEqual([{
      id: 'values-with-gm', title: 'Values of this sheet', type: 'text',
      value: "This sheet could not be converted part by part when the game system Brine & Bellows was removed from this server, so which of its values only the GM reads could not be told. The campaign's GM keeps every value of it in a personal note titled with this character's name.",
    }]);
    for (const value of ['Maren Tolk', 'Born on the tide flats', 'Skeleton key', 'harbour master']) expect(result.gmOnly.text).toContain(value);
  });

  it('elsewhere keeps its values as text, labelled by their keys, but for the parts the definition marks for the GM', () => {
    const result = sheetToFlexible(failing, data, record(failing), { keepPlayerName: false, inCampaign: false });
    expect(result.every).toBe(false);
    const open = JSON.stringify(result.sheet);
    expect(open).toContain('name: Maren Tolk');
    expect(open).toContain('story: Born on the tide flats');
    for (const value of ['Skeleton key', 'harbour master']) {
      expect(open).not.toContain(value);
      expect(result.gmOnly.text).toContain(value);
    }
    expect(result.gmOnly.values).toBe(3);
  });
});

describe('a creature of the package, as one of no game system', () => {
  const values = { grit: 60, knack: 70, nerve: 40, knacks: [{ id: 'k1', knack_name: 'Climb', value: 70 }] };

  it('keeps its values as lines in its notes after what they held, and names no game system', () => {
    const statBlock = { gameSystem: example.definition.id, values, notes: 'Lurks under the pier.', hpMax: 10, ac: 0 };
    expect(creatureAsNoSystem(example.definition, statBlock)).toEqual({
      statBlock: { notes: 'Lurks under the pier.\n\nGrit: 60\nKnack: 70\nNerve: 40\nKnacks: Knack Climb, Value 70', hpMax: 10, ac: 0 },
      cut: false,
    });
  });

  /** A package whose creature has the most fields a creature may: 100 texts and 100 numbers. */
  const wide = entryOf((pkg) => {
    const fields = Array.from({ length: 200 }, (_, index): Json => (index % 2 === 0
      ? { id: `f${index}`, label: `Field ${index} of the creature`, type: 'text' }
      : { id: `f${index}`, label: `Field ${index} of the creature`, type: 'number', integer: true, min: 0, max: 9_999_999 }));
    put(pkg, 'creatures', { sections: [{ id: 'all', type: 'group', title: 'All', fields }] });
  });

  /** A creature of that package, each text `length` long and starting with a marker, as a stat block keeps it. */
  function wideCreature(length: number): { statBlock: Json; markers: string[] } {
    const markers: string[] = [];
    const creatureValues: Json = {};
    for (let index = 0; index < 200; index++) {
      const marker = `M${7_300_000 + index}`;
      markers.push(index % 2 === 0 ? marker : String(7_300_000 + index));
      creatureValues[`f${index}`] = index % 2 === 0 ? `${marker} `.padEnd(length, 'v') : 7_300_000 + index;
    }
    return {
      statBlock: {
        gameSystem: wide.definition.id, values: creatureValues, ac: 0, speed: '', hpMax: 20, notes: 'Lurks under the pier.',
        abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, traits: [{ name: 'Slippery', description: 'Hard to hold.' }],
      },
      markers,
    };
  }

  it('keeps every value of a creature with the most fields, past its notes in further traits, within the stat block\'s limits', () => {
    const { statBlock, markers } = wideCreature(400);
    expect(JSON.stringify(statBlock).length).toBeLessThanOrEqual(MAX_STAT_BLOCK_LENGTH);
    const { statBlock: after, cut } = creatureAsNoSystem(wide.definition, statBlock);
    expect(cut).toBe(false);
    expect(String(after.notes).startsWith('Lurks under the pier.\n\nField 0 of the creature: M7300000')).toBe(true);
    expect(String(after.notes).length).toBeLessThanOrEqual(STAT_BLOCK_LIMITS.maxNotesLength);
    const traits = after.traits as { name: string; description: string }[];
    expect(traits[0]).toEqual({ name: 'Slippery', description: 'Hard to hold.' });
    expect(traits.slice(1).map((trait) => trait.name)).toEqual(traits.slice(1).map((_, index) => `Values (part ${index + 2})`));
    const written = JSON.stringify(after);
    expect(markers.filter((marker) => !written.includes(marker))).toEqual([]);
    expect(written.length).toBeLessThanOrEqual(MAX_STAT_BLOCK_LENGTH);
    expect(NpcStatBlockSchema.safeParse(after).success).toBe(true);
  });

  it('cuts only past what the stat block can hold, and says so', () => {
    const { statBlock } = wideCreature(600);
    expect(JSON.stringify(statBlock).length).toBeLessThanOrEqual(MAX_STAT_BLOCK_LENGTH);
    const { statBlock: after, cut } = creatureAsNoSystem(wide.definition, statBlock);
    expect(cut).toBe(true);
    expect(JSON.stringify(after).length).toBeLessThanOrEqual(MAX_STAT_BLOCK_LENGTH);
    expect(NpcStatBlockSchema.safeParse(after).success).toBe(true);
    expect(after).not.toHaveProperty('values');
    expect(after).not.toHaveProperty('gameSystem');
  });

  it('writes every value it keeps, each the package cannot label by its stored key: a key it has no part for, a column it has not, a value of another kind', () => {
    const unchecked = { grit: 'sixty', knack: 70, mystery: 5, knacks: [{ id: 'k1', knack_name: 'Climb', depth: 3 }] };
    const statBlock = { gameSystem: example.definition.id, values: unchecked, notes: 'Lurks under the pier.', ac: 0 };
    expect(creatureAsNoSystem(example.definition, statBlock)).toEqual({
      statBlock: { notes: 'Lurks under the pier.\n\nKnack: 70\nKnacks: Knack Climb\ngrit: sixty\nknacks: depth 3\nmystery: 5', ac: 0 },
      cut: false,
    });
  });

  it('with no values keeps its notes as they were', () => {
    expect(creatureAsNoSystem(example.definition, { gameSystem: example.definition.id, hpMax: 4 })).toEqual({ statBlock: { hpMax: 4 }, cut: false });
  });
});

describe('a package with columns worked out for each row', () => {
  /** The example with a worked-out column in its table of fixed rows, in its table of rows a player adds and in its creature's table. */
  const worked = entryOf((pkg) => {
    push(pkg, 'sheet.sections.4.columns', { id: 'total', label: 'Total', type: 'computed', formula: 'value + floor(grit / 10)' });
    push(pkg, 'sheet.sections.5.columns', { id: 'reach', label: 'Reach', type: 'computed', formula: 'edge * 2' });
    push(pkg, 'creatures.sections.1.columns', { id: 'power', label: 'Power', type: 'computed', formula: 'value + grit' });
  });

  it('converts a sheet as it would with no such column: the Flexible tables have no column for one, and every other cell is kept', () => {
    expect(buildSheetSchema(worked.definition).safeParse(filled).success).toBe(true);
    expect(converted(worked, filled).sheet).toEqual(converted(example, filled).sheet);
  });

  it('leaves out, with the column, a cell a sheet holds under one, which no save writes', () => {
    const strays = {
      ...filled,
      trades: { caulk: { value: 30, practised: true, total: 34 }, rig: { value: 45, total: 'high' } },
      tools: [{ id: 'row-1', tool: 'Mallet', condition: 'worn', edge: 2, reach: { deep: [1] } }],
    };
    expect(converted(worked, strays).sheet).toEqual(converted(example, filled).sheet);
  });

  it('keeps the GM\'s table without one, a line to a row', () => {
    const gmTable = entryOf((pkg) => {
      put(pkg, 'sheet.sections.4.gmOnly', true);
      push(pkg, 'sheet.sections.4.columns', { id: 'total', label: 'Total', type: 'computed', formula: 'value + 1' });
    });
    expect(converted(gmTable, filled).gmOnly.text).toContain('Trades:\nCaulk: Value 30, Practised Yes\nRig: Value 45');
  });

  it('writes a creature\'s values into its notes without one, and a cell under one by its stored key', () => {
    const values = { grit: 60, knacks: [{ id: 'k1', knack_name: 'Climb', value: 70, power: 130 }] };
    const statBlock = { gameSystem: worked.definition.id, values, notes: 'Lurks under the pier.', ac: 0 };
    expect(creatureAsNoSystem(worked.definition, statBlock)).toEqual({
      statBlock: { notes: 'Lurks under the pier.\n\nGrit: 60\nKnacks: Knack Climb, Value 70\nknacks: power 130', ac: 0 },
      cut: false,
    });
  });

  it('never throws for a stored sheet of 1,000 rows sharing one id, each with a cell of the wrong kind under one', () => {
    const rows = Array.from({ length: 1_000 }, () => ({ id: 'same', tool: 'Adze', reach: 'far', edge: 'sharp' }));
    const result = sheetToFlexible(worked, { ...filled, tools: rows, trades: { caulk: { total: [1, 2], value: 'high' } } }, record(worked), asCharacter);
    expect(flexibleCharacterDataSchema.safeParse(result.sheet).success).toBe(true);
    const tools = (result.sheet.sections ?? []).find((section) => section.id === 'tools');
    expect(tools).toMatchObject({ columns: [{ id: 'tool', name: 'Tool' }, { id: 'condition', name: 'Condition' }, { id: 'edge', name: 'Edge' }] });
  });
});
