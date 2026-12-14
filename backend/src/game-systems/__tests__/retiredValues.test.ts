/**
 * What a package sheet keeps when its package changes: each kind of change
 * an update may make moves the value it gives no place to the sheet's
 * `retired` record and leaves the field empty, every other value stays the
 * same value, and a later version that gives the place back brings the
 * value back. The record is the server's alone: a request's is replaced by
 * the stored one, and a value only the GM was sent is taken out of anyone
 * else's copy.
 */

import { bytesOf, exampleCopy, push, put } from '../../validators/systemPackage/__fixtures__/refused/cases';
import { readSystemPackage } from '../../validators/systemPackage';
import type { SystemPackage } from '../../validators/systemPackage';
import type { JsonValue } from '../../validators/systemPackage/canonical';
import { buildSheetSchema } from '../packageSchema';
import {
  PACKAGE_RETIRED_MAX_BYTES, retireForDefinition, sheetKeepingRetired, sheetWithoutGmOnlyRetired, type RetirementResult,
} from '../retiredValues';
import { packageRetiredEntries } from '../../utils/rules/packageRetired';
import { sheetToCreate } from '../createdSheet';
import { SHEET_SHORT_TEXT_MAX } from '../../validators/game-systems/sheetLimits';

type Json = { [key: string]: JsonValue };
type Sheet = Record<string, unknown>;

/** The example with `change` made to it, read as a package file is. */
function packageWith(change: (pkg: Json) => void = () => {}): SystemPackage {
  const pkg = exampleCopy();
  change(pkg);
  const result = readSystemPackage(bytesOf(pkg));
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.issues)}`);
  return result.definition;
}

const sections = (pkg: Json): Json[] => (pkg.sheet as Json).sections as Json[];

function part(pkg: Json, id: string): Json {
  for (const section of sections(pkg)) {
    if (section.id === id && section.type !== 'group') return section;
    for (const field of (section.fields as Json[] | undefined) ?? []) if (field.id === id) return field;
  }
  throw new Error(`no part ${id}`);
}

function removePart(pkg: Json, id: string): void {
  for (const section of sections(pkg)) {
    const fields = (section.fields as Json[] | undefined) ?? [];
    const at = fields.findIndex((field) => field.id === id);
    if (at >= 0) fields.splice(at, 1);
  }
  (pkg.sheet as Json).sections = sections(pkg).filter((section) => section.id !== id || section.type === 'group');
}

/** Grit held to a lower highest value, its default and the presets' grit taken away to stay within it. */
function narrowGrit(pkg: Json, max: number): void {
  part(pkg, 'grit').max = max;
  delete part(pkg, 'grit').default;
  for (const preset of pkg.presets as Json[]) delete (preset.data as Json).grit;
}

const V1 = packageWith();
const AT = '2026-11-29T12:00:00.000Z';
const LATER = '2026-11-30T09:30:00.000Z';

/** A sheet of the example with every part filled in. */
const FILLED: Sheet = {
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
  luck: 12,
  debts: 'Owes the harbourmaster a barrel.',
  stamina: { current: 6 },
  trades: { caulk: { value: 40, practised: true }, swim: { value: 25 } },
  tools: [{ id: 'row-1', tool: 'Adze', condition: 'sound', edge: 3 }, { id: 'row-2', tool: 'Mallet', edge: 1 }],
  cargo: [{ id: 'entry-1', text: 'Rope', checked: true }, { id: 'entry-2', text: 'Tar' }],
  story: 'Came ashore in the spring.',
  gm_notes: 'Owes more than she says.',
};

/** The sheet `sheet` becomes when the package goes from `before` to `after`. */
function retire(sheet: unknown, after: SystemPackage, before: SystemPackage | null = V1, retiredAt = AT): RetirementResult {
  return retireForDefinition({ sheet: structuredClone(sheet), before, after, version: before?.version ?? '0.9.0', retiredAt });
}

/** The changed sheet `retire` gives; fails the test for any other answer. */
function changed(sheet: unknown, after: SystemPackage, before: SystemPackage | null = V1, retiredAt = AT): Sheet {
  const result = retire(sheet, after, before, retiredAt);
  if (result.kind !== 'changed') throw new Error(`expected a changed sheet, got ${result.kind}`);
  return result.sheet;
}

const recordOf = (sheet: Sheet): Record<string, unknown> => sheet.retired as Record<string, unknown>;

/** Each key of `before` that `keys` leaves out holds the same JSON in `after`. */
function untouchedBut(before: Sheet, after: Sheet, keys: string[]): void {
  for (const [key, value] of Object.entries(before)) {
    if (keys.includes(key)) continue;
    expect({ key, value: JSON.stringify(after[key]) }).toEqual({ key, value: JSON.stringify(value) });
  }
}

describe('each kind of change moves the value it gives no place to the record, and leaves the field empty', () => {
  it('a part taken away', () => {
    const v2 = packageWith((pkg) => { pkg.version = '2.0.0'; removePart(pkg, 'motto'); });
    const sheet = changed(FILLED, v2);
    expect(sheet).not.toHaveProperty('motto');
    expect(recordOf(sheet)).toEqual({ motto: { label: 'Motto', value: 'Read the water first.', version: '1.0.0', retiredAt: AT, type: 'text' } });
    untouchedBut(FILLED, sheet, ['motto']);
  });

  it('a part that becomes a computed field, which stores nothing', () => {
    const v2 = packageWith((pkg) => {
      const luck = part(pkg, 'luck');
      for (const key of Object.keys(luck)) if (!['id', 'label'].includes(key)) delete luck[key];
      luck.type = 'computed';
      luck.formula = 'grit';
    });
    const sheet = changed(FILLED, v2);
    expect(sheet).not.toHaveProperty('luck');
    expect(recordOf(sheet).luck).toEqual({ label: 'Luck', value: 12, version: '1.0.0', retiredAt: AT, type: 'number' });
  });

  it('a part of another type, even where the value would fit the new one', () => {
    const toText = packageWith((pkg) => { const luck = part(pkg, 'luck'); delete luck.min; delete luck.max; delete luck.integer; luck.type = 'text'; });
    expect(recordOf(changed(FILLED, toText)).luck).toMatchObject({ value: 12, type: 'number' });

    const toSelect = packageWith((pkg) => { Object.assign(part(pkg, 'debts'), { type: 'select', options: [{ id: 'none', label: 'None' }] }); });
    const sheet = changed(FILLED, toSelect);
    expect(sheet).not.toHaveProperty('debts');
    expect(recordOf(sheet).debts).toMatchObject({ value: 'Owes the harbourmaster a barrel.', type: 'longtext' });
  });

  it('but a text made a long text keeps its value, which always fits', () => {
    const toLongText = packageWith((pkg) => { part(pkg, 'motto').type = 'longtext'; });
    expect(retire(FILLED, toLongText)).toEqual({ kind: 'unchanged' });
  });

  describe('a long text made a short text', () => {
    const toShortText = packageWith((pkg) => { part(pkg, 'debts').type = 'text'; });

    it('keeps a value of one line that fits, and moves nothing', () => {
      expect(retire(FILLED, toShortText)).toEqual({ kind: 'unchanged' });
    });

    it('keeps the first line of a value of several lines, and moves the whole value to the record', () => {
      const debts = 'Owes the harbourmaster a barrel.\nAnd the chandler for rope.';
      const sheet = changed({ ...FILLED, debts }, toShortText);
      expect(sheet.debts).toBe('Owes the harbourmaster a barrel.');
      expect(recordOf(sheet).debts).toEqual({ label: 'Debts', value: debts, version: '1.0.0', retiredAt: AT, type: 'longtext' });
      untouchedBut({ ...FILLED, debts }, sheet, ['debts', 'retired']);
    });

    it('keeps what fits of a value longer than a short text takes, and moves the whole value to the record', () => {
      const debts = `${'a'.repeat(SHEET_SHORT_TEXT_MAX - 1)}\u{1F41F}tail`;
      const sheet = changed({ ...FILLED, debts }, toShortText);
      // Cut at the limit, never through a character that takes two units.
      expect(sheet.debts).toBe('a'.repeat(SHEET_SHORT_TEXT_MAX - 1));
      expect(recordOf(sheet).debts).toMatchObject({ value: debts, type: 'longtext' });
    });

    it('moves a value whose first line is empty whole, leaving the field empty', () => {
      const debts = '\nOwes the harbourmaster a barrel.';
      const sheet = changed({ ...FILLED, debts }, toShortText);
      expect(sheet).not.toHaveProperty('debts');
      expect(recordOf(sheet).debts).toMatchObject({ value: debts, type: 'longtext' });
    });
  });

  it('a number outside its new bounds, or no longer whole', () => {
    const lower = packageWith((pkg) => { narrowGrit(pkg, 30); });
    const sheet = changed(FILLED, lower);
    expect(sheet).not.toHaveProperty('grit');
    expect(recordOf(sheet)).toEqual({ grit: { label: 'Grit', value: 40, version: '1.0.0', retiredAt: AT, type: 'number' } });
    untouchedBut(FILLED, sheet, ['grit']);

    const whole = packageWith((pkg) => { part(pkg, 'knack').integer = true; });
    expect(retire({ ...FILLED, knack: 65 }, whole)).toEqual({ kind: 'unchanged' });
    const halved = changed({ ...FILLED, knack: 64.5 }, whole);
    expect(halved).not.toHaveProperty('knack');
    expect(recordOf(halved).knack).toMatchObject({ value: 64.5 });
  });

  it('a choice no longer offered, kept with its label; a choice still offered stays', () => {
    const v2 = packageWith((pkg) => { (part(pkg, 'calling').options as Json[]).splice(0, 1); });
    const sheet = changed({ ...FILLED, calling: 'shipwright' }, v2);
    expect(sheet).not.toHaveProperty('calling');
    expect(recordOf(sheet).calling).toEqual({
      label: 'Calling', value: 'shipwright', version: '1.0.0', retiredAt: AT, type: 'select', options: [{ id: 'shipwright', label: 'Shipwright' }],
    });
    expect(retire({ ...FILLED, calling: 'chandler' }, v2)).toEqual({ kind: 'unchanged' });
  });

  it('a fixed row taken away: its cells leave with the row\'s label', () => {
    const v2 = packageWith((pkg) => { part(pkg, 'trades').fixedRows = (part(pkg, 'trades').fixedRows as Json[]).filter((row) => row.id !== 'swim'); });
    const sheet = changed(FILLED, v2);
    expect(sheet.trades).toEqual({ caulk: { value: 40, practised: true } });
    expect(recordOf(sheet).trades).toEqual({
      label: 'Trades', value: { swim: { value: 25 } }, version: '1.0.0', retiredAt: AT, type: 'table',
      columns: [{ id: 'value', label: 'Value', type: 'number' }],
      rows: [{ id: 'swim', label: 'Swim' }],
    });
    untouchedBut(FILLED, sheet, ['trades']);
  });

  it('a column taken away, from fixed rows and from rows the player adds', () => {
    const v2 = packageWith((pkg) => {
      // Total reads Practised, so it goes with it.
      part(pkg, 'trades').columns = (part(pkg, 'trades').columns as Json[]).filter((column) => column.id !== 'practised' && column.id !== 'total');
      part(pkg, 'tools').columns = (part(pkg, 'tools').columns as Json[]).filter((column) => column.id !== 'condition');
    });
    const sheet = changed(FILLED, v2);
    expect(sheet.trades).toEqual({ caulk: { value: 40 }, swim: { value: 25 } });
    expect(sheet.tools).toEqual([{ id: 'row-1', tool: 'Adze', edge: 3 }, { id: 'row-2', tool: 'Mallet', edge: 1 }]);
    expect(recordOf(sheet).trades).toMatchObject({
      value: { caulk: { practised: true } }, columns: [{ id: 'practised', label: 'Practised', type: 'boolean' }], rows: [{ id: 'caulk', label: 'Caulk' }],
    });
    expect(recordOf(sheet).tools).toEqual({
      label: 'Tools', value: [{ id: 'row-1', condition: 'sound' }], version: '1.0.0', retiredAt: AT, type: 'table',
      columns: [{ id: 'condition', label: 'Condition', type: 'select', options: [{ id: 'sound', label: 'Sound' }] }],
    });
  });

  it('a column of another type, even where the cell would fit the new one', () => {
    const v2 = packageWith((pkg) => {
      const tool = (part(pkg, 'tools').columns as Json[]).find((column) => column.id === 'tool') as Json;
      tool.type = 'select';
      tool.options = [{ id: 'adze', label: 'Adze' }];
    });
    const sheet = changed({ ...FILLED, tools: [{ id: 'row-1', tool: 'adze', edge: 3 }] }, v2);
    expect(sheet.tools).toEqual([{ id: 'row-1', edge: 3 }]);
    expect(recordOf(sheet).tools).toMatchObject({ value: [{ id: 'row-1', tool: 'adze' }], columns: [{ id: 'tool', label: 'Tool', type: 'text' }] });
  });

  it('a column whose bounds narrow, or a choice taken from a column', () => {
    const v2 = packageWith((pkg) => {
      ((part(pkg, 'trades').columns as Json[]).find((column) => column.id === 'value') as Json).max = 30;
      ((part(pkg, 'tools').columns as Json[]).find((column) => column.id === 'condition') as Json).options = [{ id: 'worn', label: 'Worn' }];
    });
    const sheet = changed(FILLED, v2);
    expect(sheet.trades).toEqual({ caulk: { practised: true }, swim: { value: 25 } });
    expect(sheet.tools).toEqual([{ id: 'row-1', tool: 'Adze', edge: 3 }, { id: 'row-2', tool: 'Mallet', edge: 1 }]);
    expect(recordOf(sheet).trades).toMatchObject({ value: { caulk: { value: 40 } } });
    expect(recordOf(sheet).tools).toMatchObject({ value: [{ id: 'row-1', condition: 'sound' }] });
  });

  it('a table whose rows change between fixed and free: the whole value leaves', () => {
    const v2 = packageWith((pkg) => {
      const trades = part(pkg, 'trades');
      trades.rows = 'free';
      delete trades.fixedRows;
      trades.columns = (trades.columns as Json[]).filter((column) => column.type !== 'label');
    });
    const sheet = changed(FILLED, v2);
    expect(sheet).not.toHaveProperty('trades');
    expect(recordOf(sheet).trades).toMatchObject({ value: FILLED.trades, rows: [{ id: 'caulk', label: 'Caulk' }, { id: 'swim', label: 'Swim' }] });
  });

  it('a resource that no longer stores its maximum or its temporary points: those numbers leave, the current value stays', () => {
    const before = packageWith((pkg) => { delete part(pkg, 'strain').max; part(pkg, 'strain').temporary = true; });
    const after = packageWith();
    const sheet = changed({ ...FILLED, strain: { current: 3, maximum: 12, temporary: 2 } }, after, before);
    expect(sheet.strain).toEqual({ current: 3 });
    expect(recordOf(sheet).strain).toEqual({ label: 'Strain', value: { maximum: 12, temporary: 2 }, version: '1.0.0', retiredAt: AT, type: 'resource' });
  });

  describe('a resource whose current value nothing wrote, which the sheet showed full', () => {
    // Grit 40 and nerve 55 give Stamina a maximum of 9; Strain's is 10.
    const unwritten: Sheet = { ...FILLED };
    delete unwritten.stamina;

    it('taken away: what the sheet showed, its maximum then, is kept as its current value', () => {
      const without = packageWith((pkg) => { removePart(pkg, 'stamina'); delete (pkg.table as Json).hitPoints; });
      const sheet = changed(unwritten, without);
      expect(sheet).not.toHaveProperty('stamina');
      expect(recordOf(sheet).stamina).toEqual({ label: 'Stamina', value: { current: 9 }, version: '1.0.0', retiredAt: AT, type: 'resource' });
      const withoutStrain = packageWith((pkg) => {
        removePart(pkg, 'strain');
        removePart(pkg, 'strain_level');
        for (const preset of pkg.presets as Json[]) delete (preset.data as Json).strain;
      });
      // Strain starts empty, so the sheet showed 0.
      expect(recordOf(changed({ ...FILLED, strain: {} }, withoutStrain)).strain)
        .toMatchObject({ value: { current: 0 } });
    });

    it('made a resource whose maximum the player types: the current value it showed is kept, and the field starts empty', () => {
      const full = packageWith((pkg) => { delete part(pkg, 'strain').starts; });
      const typed = packageWith((pkg) => { delete part(pkg, 'strain').max; delete part(pkg, 'strain').starts; });
      const sheet = changed({ ...FILLED, strain: {} }, typed, full);
      expect(sheet.strain).toEqual({});
      expect(recordOf(sheet).strain).toEqual({ label: 'Strain', value: { current: 10 }, version: '1.0.0', retiredAt: AT, type: 'resource' });
    });

    it('started otherwise by the new version: what the sheet showed is written in, so it shows what it did', () => {
      const full = packageWith((pkg) => { delete part(pkg, 'strain').starts; });
      const toFull = changed({ ...FILLED, strain: {} }, full);
      expect(toFull.strain).toEqual({ current: 0 });
      expect(toFull).not.toHaveProperty('retired');
      const toEmpty = changed(unwritten, packageWith((pkg) => { part(pkg, 'stamina').starts = 'empty'; delete (pkg.table as Json).hitPoints; }));
      expect(toEmpty.stamina).toEqual({ current: 9 });
      expect(retire({ ...FILLED, strain: { current: 3 } }, full)).toEqual({ kind: 'unchanged' });
    });

    it('nothing more is kept for one whose current value was written, or whose maximum stays the package\'s', () => {
      expect(recordOf(changed(FILLED, packageWith((pkg) => { removePart(pkg, 'stamina'); delete (pkg.table as Json).hitPoints; }))).stamina)
        .toMatchObject({ value: { current: 6 } });
      expect(retire(unwritten, packageWith((pkg) => { part(pkg, 'stamina').max = 12; }))).toEqual({ kind: 'unchanged' });
    });
  });

  it('a list that can no longer be ticked: each tick leaves with its entry\'s id, the text stays', () => {
    const v2 = packageWith((pkg) => { delete part(pkg, 'cargo').checkable; });
    const sheet = changed(FILLED, v2);
    expect(sheet.cargo).toEqual([{ id: 'entry-1', text: 'Rope' }, { id: 'entry-2', text: 'Tar' }]);
    expect(recordOf(sheet).cargo).toMatchObject({ value: [{ id: 'entry-1', checked: true }], type: 'list' });
  });

  it('a text that becomes the name: one that cannot be a name leaves, an empty one just goes', () => {
    const v2 = packageWith((pkg) => { (pkg.sheet as Json).nameField = 'motto'; });
    expect(retire(FILLED, v2)).toEqual({ kind: 'unchanged' });
    const long = changed({ ...FILLED, motto: 'w'.repeat(300) }, v2);
    expect(long).not.toHaveProperty('motto');
    expect(recordOf(long).motto).toMatchObject({ value: 'w'.repeat(300) });
    const empty = changed({ ...FILLED, motto: '' }, v2);
    expect(empty).not.toHaveProperty('motto');
    expect(empty).not.toHaveProperty('retired');
  });

  it('a GM-only part taken away: the value is marked as the GM\'s', () => {
    const v2 = packageWith((pkg) => { removePart(pkg, 'gm_notes'); });
    expect(recordOf(changed(FILLED, v2)).gm_notes).toEqual({
      label: "GM's notes", value: 'Owes more than she says.', version: '1.0.0', retiredAt: AT, gmOnly: true, type: 'longtext',
    });
  });

  it('on a template, which everyone reads and whose editors discard what it keeps, no value is marked as the GM\'s', () => {
    const v2 = packageWith((pkg) => { removePart(pkg, 'gm_notes'); });
    const result = retireForDefinition({ sheet: structuredClone(FILLED), before: V1, after: v2, version: '1.0.0', retiredAt: AT, kind: 'characterTemplate' });
    if (result.kind !== 'changed') throw new Error(result.kind);
    expect(recordOf(result.sheet).gm_notes).toEqual({ label: "GM's notes", value: 'Owes more than she says.', version: '1.0.0', retiredAt: AT, type: 'longtext' });
  });

  describe('a part only the GM read that the new version opens to everyone', () => {
    /** Version 1.0.0 with the tools table the GM's too, beside the GM's notes. */
    const gmTools = packageWith((pkg) => { part(pkg, 'tools').gmOnly = true; });
    /** Version 2.0.0, with both open. */
    const opened = packageWith((pkg) => { pkg.version = '2.0.0'; delete part(pkg, 'gm_notes').gmOnly; });

    it('moves every value of it whole to the record as the GM\'s, though it fits, and the open part starts empty', () => {
      const sheet = changed(FILLED, opened, gmTools);
      expect(sheet).not.toHaveProperty('gm_notes');
      expect(sheet).not.toHaveProperty('tools');
      expect(recordOf(sheet).gm_notes).toEqual({
        label: "GM's notes", value: 'Owes more than she says.', version: '1.0.0', retiredAt: AT, gmOnly: true, type: 'longtext',
      });
      expect(recordOf(sheet).tools).toMatchObject({ label: 'Tools', value: FILLED.tools, gmOnly: true, type: 'table' });
      untouchedBut(FILLED, sheet, ['gm_notes', 'tools', 'retired']);
      // Nobody but the GM is sent any of it.
      expect(JSON.stringify(sheetWithoutGmOnlyRetired(sheet))).not.toMatch(/Owes more|Adze|Mallet/);
    });

    it('never brings the value back by itself into the open part, and brings it back once a later version makes the part the GM\'s again', () => {
      const once = changed(FILLED, opened, gmTools);
      const written = { ...once, gm_notes: 'A player writes here now.' };
      const later = packageWith((pkg) => { pkg.version = '2.1.0'; delete part(pkg, 'gm_notes').gmOnly; part(pkg, 'motto').label = 'Saying'; });
      expect(retire(once, later, opened)).toEqual({ kind: 'unchanged' });
      expect(retire(written, later, opened)).toEqual({ kind: 'unchanged' });
      const closedAgain = packageWith((pkg) => { pkg.version = '3.0.0'; part(pkg, 'tools').gmOnly = true; });
      const back = changed(once, closedAgain, opened);
      expect(back.gm_notes).toBe('Owes more than she says.');
      expect(back.tools).toEqual(FILLED.tools);
      expect(back).not.toHaveProperty('retired');
    });

    it('on a template, which holds no value of a part only the GM read, a value written while the part was open stays', () => {
      const result = retireForDefinition({ sheet: structuredClone(FILLED), before: gmTools, after: opened, version: '1.0.0', retiredAt: AT, kind: 'characterTemplate' });
      expect(result).toEqual({ kind: 'unchanged' });
    });

    it('a part made the GM\'s alone keeps its values, which only the GM is sent from then on', () => {
      expect(retire(FILLED, gmTools, V1)).toEqual({ kind: 'unchanged' });
    });
  });

  it('a key no version names leaves under its own id', () => {
    const sheet = changed({ ...FILLED, crew: 'Six hands' }, V1);
    expect(recordOf(sheet).crew).toEqual({ label: 'crew', value: 'Six hands', version: '1.0.0', retiredAt: AT });
  });
});

describe('everything that fits stays as it was', () => {
  it('a version that changes nothing stored leaves the sheet as it is', () => {
    const v2 = packageWith((pkg) => {
      pkg.version = '1.1.0';
      part(pkg, 'motto').label = 'Saying';
      part(pkg, 'luck').max = 200;
      (sections(pkg)[0].fields as Json[]).push({ id: 'berth', label: 'Berth', type: 'text' });
    });
    expect(retire(FILLED, v2)).toEqual({ kind: 'unchanged' });
    expect(retire({}, v2)).toEqual({ kind: 'unchanged' });
  });

  it('every part an update leaves alone holds the same value, an empty one too, and the keys every sheet carries are never touched', () => {
    const v2 = packageWith((pkg) => { removePart(pkg, 'veteran'); });
    const sheet = changed({ ...FILLED, motto: '', themeColor: 'not a colour' }, v2);
    untouchedBut({ ...FILLED, motto: '', themeColor: 'not a colour' }, sheet, ['veteran', 'retired']);
    expect(sheet.motto).toBe('');
  });

  it('what is stored is a sheet the new version takes as it is', () => {
    const v2 = packageWith((pkg) => {
      removePart(pkg, 'motto');
      narrowGrit(pkg, 30);
      delete part(pkg, 'cargo').checkable;
      // Total reads Practised, so it goes with it.
      part(pkg, 'trades').columns = (part(pkg, 'trades').columns as Json[]).filter((column) => column.id !== 'practised' && column.id !== 'total');
    });
    const sheet = changed(FILLED, v2);
    const { retired: _record, themeColor: _colour, playerName: _player, ...parts } = sheet;
    expect(buildSheetSchema(v2).parse(parts)).toEqual(parts);
  });

  it('never throws, whatever the sheet or its record holds', () => {
    const v2 = packageWith((pkg) => { removePart(pkg, 'motto'); });
    for (const sheet of [null, 'text', 7, [], { retired: 'nonsense' }, { retired: [1, 2] }, { motto: { deep: [null] }, retired: { motto: { label: 3 } } }]) {
      expect(() => retire(sheet, v2)).not.toThrow();
    }
    expect(retire('text', v2)).toEqual({ kind: 'unchanged' });
  });
});

describe('a value the record keeps comes back where a later version gives its place again', () => {
  const v2 = packageWith((pkg) => { pkg.version = '2.0.0'; removePart(pkg, 'motto'); narrowGrit(pkg, 30); });

  it('on a restore, a part given back takes its value again and the record lets it go', () => {
    const updated = changed(FILLED, v2);
    const restored = changed(updated, V1, v2, LATER);
    expect(restored.motto).toBe('Read the water first.');
    expect(restored.grit).toBe(40);
    expect(restored).not.toHaveProperty('retired');
    expect(restored).toEqual(FILLED);
  });

  it('not into a field written in meanwhile, which keeps what was written; the earlier value stays in the record', () => {
    const updated = changed(FILLED, v2);
    const v3 = packageWith((pkg) => { pkg.version = '3.0.0'; });
    const written = changed({ ...updated, motto: 'Written after.' }, v3, v2, LATER);
    expect(written.motto).toBe('Written after.');
    expect(recordOf(written).motto).toMatchObject({ value: 'Read the water first.', version: '1.0.0' });
  });

  it('not to a part of another type, nor where the value does not fit', () => {
    const updated = changed(FILLED, v2);
    const retyped = packageWith((pkg) => {
      pkg.version = '3.0.0';
      const motto = part(pkg, 'motto');
      motto.type = 'select';
      motto.options = [{ id: 'steady', label: 'Steady' }];
      narrowGrit(pkg, 35);
    });
    expect(retire(updated, retyped, v2, LATER)).toEqual({ kind: 'unchanged' });
    expect(Object.keys(recordOf(updated))).toEqual(['motto', 'grit']);
  });

  it('a text kept when its part left comes back to a long text of its id', () => {
    const updated = changed(FILLED, v2);
    const longer = packageWith((pkg) => { pkg.version = '3.0.0'; part(pkg, 'motto').type = 'longtext'; narrowGrit(pkg, 30); });
    const sheet = changed(updated, longer, v2, LATER);
    expect(sheet.motto).toBe('Read the water first.');
    expect(Object.keys(recordOf(sheet))).toEqual(['grit']);
  });

  it('a value only the GM was sent comes back to a part that is the GM\'s, never to one everyone reads', () => {
    const away = packageWith((pkg) => { pkg.version = '2.0.0'; removePart(pkg, 'gm_notes'); });
    const updated = changed(FILLED, away);
    const open = packageWith((pkg) => { pkg.version = '3.0.0'; delete part(pkg, 'gm_notes').gmOnly; });
    expect(retire(updated, open, away)).toEqual({ kind: 'unchanged' });
    const restored = changed(updated, V1, away, LATER);
    expect(restored.gm_notes).toBe('Owes more than she says.');
    expect(restored).not.toHaveProperty('retired');
  });

  it('an open value never comes back to a part that is the GM\'s', () => {
    // A key no part of the version it was stored under had, kept open, and a later version that makes it a part only the GM reads.
    const sheet = { ...FILLED, retired: { ledger: { label: 'ledger', value: 'Planted by a player', version: '1.0.0', retiredAt: AT } } };
    const secret = packageWith((pkg) => {
      pkg.version = '2.0.0';
      (sections(pkg)[2].fields as Json[]).push({ id: 'ledger', label: 'Ledger', type: 'text', gmOnly: true });
    });
    expect(retire(sheet, secret)).toEqual({ kind: 'unchanged' });
    const open = packageWith((pkg) => {
      pkg.version = '2.0.0';
      (sections(pkg)[2].fields as Json[]).push({ id: 'ledger', label: 'Ledger', type: 'text' });
    });
    expect(changed(sheet, open).ledger).toBe('Planted by a player');
  });

  it('a current value below zero, when the hit points no longer go below zero: the sheet shows 0, never full, and the record keeps the number', () => {
    const below = packageWith((pkg) => { part(pkg, 'stamina').belowZero = true; });
    const sheet = changed({ ...FILLED, stamina: { current: -4 } }, V1, below);
    expect(sheet.stamina).toEqual({ current: 0 });
    expect(recordOf(sheet).stamina).toMatchObject({ value: { current: -4 } });
  });

  it('a table\'s cells and a resource\'s numbers come back piece by piece', () => {
    const narrower = packageWith((pkg) => {
      pkg.version = '2.0.0';
      // Total reads Practised, so it goes with it.
      part(pkg, 'trades').columns = (part(pkg, 'trades').columns as Json[]).filter((column) => column.id !== 'practised' && column.id !== 'total');
      part(pkg, 'tools').columns = (part(pkg, 'tools').columns as Json[]).filter((column) => column.id !== 'condition');
      part(pkg, 'strain').max = 10;
    });
    const wider = packageWith((pkg) => { delete part(pkg, 'strain').max; });
    const sheet = { ...FILLED, strain: { current: 3, maximum: 12 } };
    const updated = changed(sheet, narrower, wider);
    expect(updated.strain).toEqual({ current: 3 });
    // A row added meanwhile keeps its cells; the rows kept take their cells back.
    const played = { ...updated, tools: [...(updated.tools as unknown[]), { id: 'row-3', tool: 'Awl' }], strain: { current: 1 } };
    const restored = changed(played, wider, narrower, LATER);
    expect(restored.trades).toEqual(FILLED.trades);
    expect(restored.tools).toEqual([...(FILLED.tools as unknown[]), { id: 'row-3', tool: 'Awl' }]);
    expect(restored.strain).toEqual({ current: 1, maximum: 12 });
    expect(restored).not.toHaveProperty('retired');
  });

  it('a part that leaves again keeps the value that left before under `earlier`, the latest first', () => {
    const updated = changed(FILLED, v2);
    const v3 = packageWith((pkg) => { pkg.version = '3.0.0'; narrowGrit(pkg, 10); removePart(pkg, 'motto'); });
    const again = changed({ ...updated, grit: 20 }, v3, v2, LATER);
    expect(recordOf(again).grit).toEqual({
      label: 'Grit', value: 20, version: '2.0.0', retiredAt: LATER, type: 'number',
      earlier: [{ label: 'Grit', value: 40, version: '1.0.0', retiredAt: AT, type: 'number' }],
    });
    // A restore brings back the latest value that fits, and keeps the other.
    const restored = changed(again, V1, v3, '2026-12-01T00:00:00.000Z');
    expect(restored.grit).toBe(20);
    expect(recordOf(restored).grit).toMatchObject({ value: 40, version: '1.0.0' });
    expect(recordOf(restored).grit).not.toHaveProperty('earlier');
  });
});

describe('the record is bounded', () => {
  it('a change that would make it larger than its limit is not made, and nothing is dropped', () => {
    const v2 = packageWith((pkg) => { removePart(pkg, 'story'); });
    const full = { label: 'Debts', value: 'x'.repeat(PACKAGE_RETIRED_MAX_BYTES - 200), version: '0.9.0', retiredAt: AT };
    expect(retire({ ...FILLED, retired: { old_debts: full } }, v2)).toEqual({ kind: 'overLimit' });
    // Without the value that would go over, the same change is made.
    expect(retire({ ...FILLED, retired: { old_debts: { ...full, value: 'x' } } }, v2).kind).toBe('changed');
  });
});

describe('the record is the server\'s', () => {
  const stored = { name: 'Maren', retired: { motto: { label: 'Motto', value: 'Kept', version: '1.0.0', retiredAt: AT } } };

  it('a save keeps the stored record whatever the request sent, and stores none where the sheet kept none', () => {
    expect(sheetKeepingRetired({ name: 'Maren', retired: { motto: { label: 'Motto', value: 'Forged', version: '1.0.0', retiredAt: AT } } }, stored))
      .toEqual(stored);
    expect(sheetKeepingRetired({ name: 'Maren' }, stored)).toEqual(stored);
    expect(sheetKeepingRetired({ name: 'Maren', retired: { grit: 1 } }, { name: 'Maren' })).toEqual({ name: 'Maren' });
    const untouched = { name: 'Maren' };
    expect(sheetKeepingRetired(untouched, { name: 'Old' })).toBe(untouched);
  });

  it('anyone but the GM is sent the record without a value only the GM was sent, or an entry nothing says whose it is', () => {
    const sheet = {
      name: 'Maren',
      retired: {
        motto: { label: 'Motto', value: 'Open', version: '1.0.0', retiredAt: AT },
        gm_notes: { label: "GM's notes", value: 'Secret', version: '1.0.0', retiredAt: AT, gmOnly: true },
        mixed: { label: 'Mixed', value: 'Later and open', version: '2.0.0', retiredAt: LATER, earlier: [{ label: 'Mixed', value: 'Secret too', version: '1.0.0', retiredAt: AT, gmOnly: true }] },
        unreadable: { value: 'Secret, or not' },
      },
    };
    const sent = sheetWithoutGmOnlyRetired(sheet);
    expect(JSON.stringify(sent)).not.toContain('Secret');
    expect(packageRetiredEntries(sent).map(([id, entry]) => [id, entry.value])).toEqual([['motto', 'Open'], ['mixed', 'Later and open']]);
    expect(sheetWithoutGmOnlyRetired({ name: 'Maren', retired: { gm_notes: sheet.retired.gm_notes } })).toEqual({ name: 'Maren' });
    // Nothing to take out: the same sheet.
    const open = { name: 'Maren', retired: { motto: sheet.retired.motto } };
    expect(sheetWithoutGmOnlyRetired(open)).toBe(open);
    const none = { name: 'Maren' };
    expect(sheetWithoutGmOnlyRetired(none)).toBe(none);
  });
});

describe('a column worked out for each row, which a sheet stores nothing for', () => {
  /** The Value column of Trades and the Edge column of Tools worked out by these formulas, under these labels. */
  const workOut = (pkg: Json, value: string, edge: string, edgeLabel = 'Edge'): void => {
    put(pkg, 'sheet.sections.4.columns.1', { id: 'value', label: 'Value', type: 'computed', formula: value });
    put(pkg, 'sheet.sections.5.columns.2', { id: 'edge', label: edgeLabel, type: 'computed', formula: edge });
  };
  const worked = packageWith((pkg) => {
    pkg.version = '2.0.0';
    workOut(pkg, 'grit', 'floor(grit / 10)');
  });

  it('a number column made one: every cell of it leaves for the record under its label, from fixed rows and from rows a player adds', () => {
    const sheet = changed(FILLED, worked);
    expect(sheet.trades).toEqual({ caulk: { practised: true }, swim: {} });
    expect(sheet.tools).toEqual([{ id: 'row-1', tool: 'Adze', condition: 'sound' }, { id: 'row-2', tool: 'Mallet' }]);
    expect(recordOf(sheet)).toEqual({
      trades: {
        label: 'Trades', value: { caulk: { value: 40 }, swim: { value: 25 } }, version: '1.0.0', retiredAt: AT, type: 'table',
        columns: [{ id: 'value', label: 'Value', type: 'number' }], rows: [{ id: 'caulk', label: 'Caulk' }, { id: 'swim', label: 'Swim' }],
      },
      tools: {
        label: 'Tools', value: [{ id: 'row-1', edge: 3 }, { id: 'row-2', edge: 1 }], version: '1.0.0', retiredAt: AT, type: 'table',
        columns: [{ id: 'edge', label: 'Edge', type: 'number' }],
      },
    });
    untouchedBut(FILLED, sheet, ['trades', 'tools']);
  });

  it('one made a number column again: it starts empty, and each cell the record keeps comes back, as on a restore', () => {
    const updated = changed(FILLED, worked);
    const restored = changed(updated, V1, worked, LATER);
    expect(restored).toEqual(FILLED);
    // Where the record keeps nothing for it, the column starts empty.
    const fresh = { ...FILLED, trades: { caulk: { practised: true } }, tools: [{ id: 'row-1', tool: 'Adze' }] };
    expect(retire(fresh, V1, worked, LATER)).toEqual({ kind: 'unchanged' });
  });

  it('one added, or its formula or label changed: nothing moves', () => {
    const added = packageWith((pkg) => {
      push(pkg, 'sheet.sections.4.columns', { id: 'sum', label: 'Sum', type: 'computed', formula: 'value + 5' });
      push(pkg, 'sheet.sections.5.columns', { id: 'reach', label: 'Reach', type: 'computed', formula: 'edge * 2' });
    });
    expect(retire(FILLED, added)).toEqual({ kind: 'unchanged' });
    const updated = changed(FILLED, worked);
    const relabelled = packageWith((pkg) => {
      pkg.version = '2.1.0';
      workOut(pkg, 'grit + 1', 'floor(grit / 5)', 'Bite');
    });
    expect(retire(updated, relabelled, worked, LATER)).toEqual({ kind: 'unchanged' });
  });

  it('a cell a sheet holds under one, which no save writes, leaves for the record named as worked out, as a computed field\'s value does', () => {
    // Stored by hand: a cell that fits the number column the next version makes of it, and one that does not.
    const strays = { ...FILLED, tools: [{ id: 'row-1', tool: 'Adze', edge: 3 }, { id: 'row-2', tool: 'Mallet', edge: 'sharp' }] };
    const sheet = changed(strays, V1, worked, LATER);
    // Neither becomes a stored value: the column it was under was worked out.
    expect(sheet.tools).toEqual([{ id: 'row-1', tool: 'Adze' }, { id: 'row-2', tool: 'Mallet' }]);
    expect(recordOf(sheet).tools).toEqual({
      label: 'Tools', value: [{ id: 'row-1', edge: 3 }, { id: 'row-2', edge: 'sharp' }], version: '2.0.0', retiredAt: LATER, type: 'table',
      columns: [{ id: 'edge', label: 'Edge', type: 'computed' }],
    });
    // A later version where the column takes text, which either cell would fit: nothing comes back from the record.
    const asText = packageWith((pkg) => {
      pkg.version = '3.0.0';
      put(pkg, 'sheet.sections.5.columns.2', { id: 'edge', label: 'Edge', type: 'text' });
      delete sections(pkg)[5].rowRoll;
    });
    expect(retire(sheet, asText, V1, LATER)).toEqual({ kind: 'unchanged' });
    const away = packageWith((pkg) => { pkg.version = '3.0.0'; removePart(pkg, 'tools'); });
    expect(recordOf(changed(strays, away, worked, LATER)).tools).toEqual({
      label: 'Tools', value: strays.tools, version: '2.0.0', retiredAt: LATER, type: 'table',
      columns: [{ id: 'tool', label: 'Tool', type: 'text' }, { id: 'edge', label: 'Edge', type: 'computed' }],
    });
  });

  it('a character file holding a cell under one is created with the cell kept in the record named as worked out, and it never comes back as a stored value', () => {
    const created = sheetToCreate({
      definition: worked,
      sent: { name: 'Maren Tolk', tools: [{ id: 'r', tool: 'A', edge: 5 }], trades: { caulk: { value: 40, practised: true } } },
      version: '2.0.0',
      kind: 'character',
      mayWriteGmOnly: false,
      now: AT,
    });
    if (!created.ok) throw new Error('refused');
    expect(created.sheet).toEqual({ name: 'Maren Tolk', tools: [{ id: 'r', tool: 'A' }], trades: { caulk: { practised: true } } });
    expect(created.retired).toEqual({
      tools: { label: 'Tools', value: [{ id: 'r', edge: 5 }], version: '2.0.0', retiredAt: AT, type: 'table', columns: [{ id: 'edge', label: 'Edge', type: 'computed' }] },
      trades: {
        label: 'Trades', value: { caulk: { value: 40 } }, version: '2.0.0', retiredAt: AT, type: 'table',
        columns: [{ id: 'value', label: 'Value', type: 'computed' }], rows: [{ id: 'caulk', label: 'Caulk' }],
      },
    });
    // As stored, then an update or a restore that makes both columns numbers again: the cells stay in the record.
    const stored = { ...(created.sheet as Sheet), retired: created.retired };
    expect(retire(stored, V1, worked, LATER)).toEqual({ kind: 'unchanged' });
    // The same of a computed field: its value is kept, named as worked out, and never comes back.
    const fieldWorked = packageWith((pkg) => {
      pkg.version = '2.0.0';
      const luck = part(pkg, 'luck');
      for (const key of Object.keys(luck)) if (!['id', 'label'].includes(key)) delete luck[key];
      luck.type = 'computed';
      luck.formula = 'grit';
    });
    const fieldCreated = sheetToCreate({ definition: fieldWorked, sent: { name: 'Maren Tolk', luck: 9 }, version: '2.0.0', kind: 'character', mayWriteGmOnly: false, now: AT });
    if (!fieldCreated.ok) throw new Error('refused');
    expect(fieldCreated.retired).toEqual({ luck: { label: 'Luck', value: 9, version: '2.0.0', retiredAt: AT, type: 'computed' } });
    expect(retire({ ...(fieldCreated.sheet as Sheet), retired: fieldCreated.retired }, V1, fieldWorked, LATER)).toEqual({ kind: 'unchanged' });
  });

  it.each([
    ['a text column', 5, 'tool', 'edge * 2', 'text', [{ id: 'row-1', tool: 'Adze' }, { id: 'row-2', tool: 'Mallet' }]],
    ['a select column', 5, 'condition', 'edge', 'select', [{ id: 'row-1', condition: 'sound' }]],
    ['a checkbox column', 4, 'practised', 'value > 30', 'boolean', { caulk: { practised: true } }],
  ] as const)('%s made one: its cells leave under its type, and come back on a restore', (_what, section, id, formula, type, cells) => {
    const v2 = packageWith((pkg) => {
      pkg.version = '2.0.0';
      const columns = sections(pkg)[section].columns as Json[];
      const at = columns.findIndex((column) => column.id === id);
      put(pkg, `sheet.sections.${section}.columns.${at}`, { id, label: columns[at].label as string, type: 'computed', formula });
    });
    const sheet = changed(FILLED, v2);
    const part = section === 5 ? 'tools' : 'trades';
    expect(recordOf(sheet)[part]).toMatchObject({ value: cells, columns: [expect.objectContaining({ id, type })] });
    untouchedBut(FILLED, sheet, [part]);
    expect(changed(sheet, V1, v2, LATER)).toEqual(FILLED);
  });

  describe('across several versions', () => {
    // 2.0.0 works Edge out; 3.0.0 stores Edge again and works Condition out.
    const v3 = packageWith((pkg) => {
      pkg.version = '3.0.0';
      put(pkg, 'sheet.sections.5.columns.1', { id: 'condition', label: 'Condition', type: 'computed', formula: 'if(edge > 2, 1, 0)' });
    });
    const conditionKept = { label: 'Tools', value: [{ id: 'row-1', condition: 'sound' }], type: 'table', columns: [expect.objectContaining({ id: 'condition', type: 'select' })] };

    /** A sheet without its record, and what its record keeps, by part: the values alone, without when or under which version they left. */
    const parts = (sheet: Sheet) => Object.fromEntries(Object.entries(sheet).filter(([key]) => key !== 'retired'));
    const kept = (sheet: Sheet) => packageRetiredEntries(sheet).map(([id, entry]) => [id, entry.value, entry.earlier?.map((value) => value.value)]);

    it('two updates in a row, then Restore version twice, go back and forth with nothing lost', () => {
      const atV2 = changed(FILLED, worked);
      const atV3 = changed(atV2, v3, worked, LATER);
      // Edge and Value came back from the record; Condition left for it.
      expect(atV3.tools).toEqual([{ id: 'row-1', tool: 'Adze', edge: 3 }, { id: 'row-2', tool: 'Mallet', edge: 1 }]);
      expect(atV3.trades).toEqual(FILLED.trades);
      expect(recordOf(atV3)).toEqual({ tools: { ...conditionKept, version: '2.0.0', retiredAt: LATER, columns: [{ id: 'condition', label: 'Condition', type: 'select', options: [{ id: 'sound', label: 'Sound' }] }] } });
      // Restore version puts 2.0.0 back: the sheet is as it was there, and the record keeps the same values, now from 3.0.0.
      const restored = changed(atV3, worked, v3, LATER);
      expect(parts(restored)).toEqual(parts(atV2));
      expect(kept(restored)).toEqual(kept(atV2));
      expect(packageRetiredEntries(restored).map(([, entry]) => entry.version)).toEqual(['3.0.0', '3.0.0']);
      // And again, which goes forward to 3.0.0: the same as the first time.
      const again = changed(restored, v3, worked, LATER);
      expect(again).toEqual(atV3);
    });

    it('3.0.0 straight back to 1.0.0 gives back every cell', () => {
      const atV3 = changed(changed(FILLED, worked), v3, worked, LATER);
      expect(changed(atV3, V1, v3, LATER)).toEqual(FILLED);
      // And 1.0.0 straight to 3.0.0 moves Condition alone.
      const direct = changed(FILLED, v3);
      expect(direct.tools).toEqual(atV3.tools);
      expect(recordOf(direct)).toEqual({ tools: { ...conditionKept, value: [{ id: 'row-1', condition: 'sound' }], version: '1.0.0', retiredAt: AT, columns: [{ id: 'condition', label: 'Condition', type: 'select', options: [{ id: 'sound', label: 'Sound' }] }] } });
    });
  });

  it('a column whose id changes as it becomes one: the old column\'s cells leave, as for a column taken away, and come back to it', () => {
    const renamed = packageWith((pkg) => {
      pkg.version = '2.0.0';
      put(pkg, 'sheet.sections.5.columns.2', { id: 'sharpness', label: 'Edge', type: 'computed', formula: 'floor(grit / 10)' });
      put(pkg, 'sheet.sections.5.rowRoll.dice', '1d6 + {sharpness}');
    });
    const sheet = changed(FILLED, renamed);
    expect(sheet.tools).toEqual([{ id: 'row-1', tool: 'Adze', condition: 'sound' }, { id: 'row-2', tool: 'Mallet' }]);
    expect(recordOf(sheet).tools).toMatchObject({ value: [{ id: 'row-1', edge: 3 }, { id: 'row-2', edge: 1 }], columns: [{ id: 'edge', label: 'Edge', type: 'number' }] });
    expect(changed(sheet, V1, renamed, LATER)).toEqual(FILLED);
  });

  it('a table whose rows change from fixed to free in the update that works a column of it out: the whole table leaves, and comes back whole', () => {
    const freed = packageWith((pkg) => {
      pkg.version = '2.0.0';
      const trades = sections(pkg)[4];
      trades.rows = 'free';
      delete trades.fixedRows;
      trades.columns = [{ id: 'trade', label: 'Trade', type: 'text' }, { id: 'value', label: 'Value', type: 'computed', formula: 'grit' }, { id: 'practised', label: 'Practised', type: 'boolean' }];
    });
    const sheet = changed(FILLED, freed);
    expect(sheet).not.toHaveProperty('trades');
    expect(recordOf(sheet).trades).toMatchObject({
      value: FILLED.trades, type: 'table',
      columns: [{ id: 'value', label: 'Value', type: 'number' }, { id: 'practised', label: 'Practised', type: 'boolean' }],
    });
    untouchedBut(FILLED, sheet, ['trades']);
    expect(changed(sheet, V1, freed, LATER)).toEqual(FILLED);
  });

  it('a stored sheet of 1,000 rows sharing one id, each with a cell of the wrong kind under one, is split without a throw, both ways', () => {
    const rows = Array.from({ length: 1_000 }, () => ({ id: 'same', tool: 'Adze', edge: 'sharp', condition: 7 }));
    const hostile = { ...FILLED, tools: rows, trades: { caulk: { value: 'high', practised: 'yes' } } };
    for (const [after, before] of [[worked, V1], [V1, worked]] as const) {
      const result = retire(hostile, after, before, LATER);
      expect(result.kind).toBe('changed');
      if (result.kind !== 'changed') continue;
      expect(buildSheetSchema(after).safeParse(Object.fromEntries(Object.entries(result.sheet).filter(([key]) => key !== 'retired'))).success).toBe(true);
    }
  });
});
