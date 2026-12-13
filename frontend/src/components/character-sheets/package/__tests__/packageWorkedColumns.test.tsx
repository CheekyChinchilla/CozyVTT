/**
 * A table's worked-out column on the sheet of an installed game system: the
 * view and the editor show each row's value as text, worked out by the
 * shared rules from the values the reader has (`reading.values.cell`), a
 * dash where the row gives none, and never a box. The editor's value follows
 * what the player types before anything is saved. The row's roll may add
 * it. A GM-only table's column is drawn only where the table is.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Character, CharacterData } from '@/types';
import type { PackageSystemEntry } from '@/game-systems/entry';
import type { PackageColumn, PackageTableSection, SystemPackage } from '@/utils/rules/packageDefinition';
import { buildPackageSheet, type PackageSheetValues } from '@/utils/rules/packageSheet';
import { clearInstalledSystems, holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { PackageSheetView } from '../PackageSheetView';
import { PackageSheetEditor } from '../PackageSheetEditor';
import { TableSection } from '../sections/TableSection';
import { ownKeys } from '../sheetValues';
import { packageCharacterRolls } from '../rolls';
import { packagePathLabels } from '../pathLabels';

vi.mock('@/hooks/queries', () => ({
  useServerConfigQuery: () => ({ data: undefined }),
}));

beforeEach(() => clearInstalledSystems());

function table(definition: SystemPackage, id: string): PackageTableSection {
  const found = definition.sheet.sections.find((each) => each.id === id);
  if (found?.type !== 'table') throw new Error(`No table ${id}`);
  return found;
}

/**
 * The example with a worked-out Total in each row of Trades, between Value
 * and Practised in place of the example's own, and in Tools a Total and a Wear its edge looks up, the
 * row's roll adding the Total.
 */
function worked(change: (definition: SystemPackage) => void = () => {}): SystemPackage {
  const definition = examplePackage();
  const trades = table(definition, 'trades');
  trades.columns = trades.columns.filter((column) => column.id !== 'total');
  trades.columns.splice(2, 0, { id: 'total', label: 'Total', type: 'computed', formula: 'value + floor(grit / 10)' });
  const tools = table(definition, 'tools');
  tools.columns.push(
    { id: 'total', label: 'Total', type: 'computed', formula: 'edge + floor(grit / 10)' },
    { id: 'wear', label: 'Wear', type: 'computed', formula: 'lookup(strain_table, edge)' },
  );
  tools.rowRoll = { dice: '1d20 + {total}' };
  change(definition);
  return definition;
}

function entryOf(definition: SystemPackage): PackageSystemEntry {
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
  const entry = installedEntry(EXAMPLE_ID);
  if (entry === undefined) throw new Error('The definition was not held');
  return entry;
}

function characterWith(data: unknown): Character {
  return {
    id: 'char-1', userId: 'owner', campaignId: 'camp-1', gameSystem: EXAMPLE_ID, name: 'Wren Tallow', tokenImageUrl: null,
    data: data as CharacterData, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

/** Grit 41 adds 4 to each Total. */
const SHEET = {
  name: 'Wren Tallow',
  grit: 41,
  trades: { caulk: { value: 30, practised: true }, rig: { practised: false } },
  tools: [{ id: 'a', tool: 'Adze', edge: 3 }, { id: 'b', tool: 'Mallet' }, { tool: 'No id' }, { id: 'a', tool: 'Second Adze', edge: 9 }],
};

const region = (title: string) => screen.getByRole('region', { name: title });
/** The texts of a table's column, row by row, by the column's place among the table's cells. */
function column(title: string, label: string): string[] {
  const root = region(title);
  const heads = [...root.querySelectorAll('thead th')].map((head) => head.textContent);
  const at = heads.indexOf(label);
  if (at < 0) throw new Error(`No column ${label}`);
  return [...root.querySelectorAll('tbody tr')].map((row) => row.children[at]?.textContent ?? '');
}

describe('the sheet', () => {
  it('shows each row\'s value as text, a dash where the row gives none, and the text a lookup gives', () => {
    render(<PackageSheetView character={characterWith(SHEET)} entry={entryOf(worked())} />);
    // Caulk 30 + 4; Rig holds no value; a row the sheet holds nothing for is not found.
    expect(column('Trades', 'Total')).toEqual(['34', '—', '—', '—', '—']);
    // Adze 3 + 4; Mallet holds no edge; a row with no id of its own, and the second of an id, show a dash, as their rolls are none.
    expect(column('Tools', 'Total')).toEqual(['7', '—', '—', '—']);
    expect(column('Tools', 'Wear')).toEqual(['Fresh', '—', '—', '—']);
    expect(within(region('Tools')).queryAllByRole('textbox')).toEqual([]);
  });

  it('rolls the row\'s roll with it, and offers none where it comes to nothing', async () => {
    const onRoll = vi.fn();
    render(<PackageSheetView character={characterWith(SHEET)} entry={entryOf(worked())} onRoll={onRoll} />);
    await userEvent.click(within(region('Tools')).getByRole('button', { name: 'Roll Adze' }));
    expect(onRoll.mock.calls).toEqual([['1d20 + 7', 'Adze']]);
    expect(within(region('Tools')).getAllByRole('button', { name: /^Roll / })).toHaveLength(1);
  });

  it('lists the row\'s roll with it in the roll picker', () => {
    const definition = worked();
    const built = buildPackageSheet(definition);
    if (!built.ok) throw new Error('refused');
    const rolls = packageCharacterRolls(definition, built.sheet, SHEET, false);
    expect(rolls.groups?.find((each) => each.title === 'Tools')?.rolls.map((roll) => [roll.label, roll.expression, roll.purpose])).toEqual([['Adze (1d20 + 7)', '1d20 + 7', 'Adze']]);
  });

  it('draws a GM-only table\'s column only where the table is drawn: for the GM, and for no one the server sends no table', () => {
    const definition = worked((each) => { table(each, 'tools').gmOnly = true; });
    const { unmount } = render(<PackageSheetView character={characterWith(SHEET)} entry={entryOf(definition)} readerIsGm />);
    expect(column('Tools', 'Total')[0]).toBe('7');
    unmount();
    // A player is sent the sheet without the GM's table (the server's sheetWithoutGmNotes).
    const { tools: _tools, ...sent } = SHEET;
    render(<PackageSheetView character={characterWith(sent)} entry={entryOf(definition)} />);
    expect(screen.queryByRole('region', { name: 'Tools' })).toBeNull();
    expect([...document.querySelectorAll('th')].map((head) => head.textContent)).not.toContain('Wear');
  });

  it('never throws over hostile rows: 1,000 sharing one id, a cell of the wrong kind the column reads, a row that is no object', () => {
    const hostile = {
      grit: 'many',
      trades: { caulk: { value: 'high' }, rig: 7 },
      tools: [...Array.from({ length: 1000 }, () => ({ id: 'same', edge: 'sharp' })), null, 'row', [1]],
    };
    render(<PackageSheetView character={characterWith(hostile)} entry={entryOf(worked())} />);
    expect(column('Tools', 'Total').every((text) => text === '—')).toBe(true);
    expect(column('Trades', 'Total').every((text) => text === '—')).toBe(true);
  });

  it('works each cell of 1,000 rows by ten columns out once, however often the table is drawn', () => {
    const columns: PackageColumn[] = [{ id: 'base', label: 'Base', type: 'number', min: 0, max: 99 }];
    for (let at = 1; at <= 10; at++) columns.push({ id: `c${at}`, label: `C${at}`, type: 'computed', formula: `${at === 1 ? 'base' : `c${at - 1}`} + 1` });
    const definition = examplePackage();
    const wide: PackageTableSection = { id: 'tools', type: 'table', title: 'Tools', rows: 'free', columns };
    definition.sheet.sections = definition.sheet.sections.map((each) => (each.id === 'tools' ? wide : each));
    const built = buildPackageSheet(definition);
    if (!built.ok) throw new Error(`refused: ${JSON.stringify(built.issues)}`);
    const data = { tools: Array.from({ length: 1000 }, (_, at) => ({ id: `row-${at}`, base: at % 90 })) };
    const values: PackageSheetValues = built.sheet.over(data);
    const reading = { stored: ownKeys(data), values, shown: () => true, roll: null };
    const { rerender } = render(<TableSection section={wide} reading={reading} />);
    expect(values.cellsWorked()).toBe(10_000);
    expect(column('Tools', 'C10').slice(0, 2)).toEqual(['10', '11']);
    rerender(<TableSection section={wide} reading={{ ...reading }} />);
    expect(values.cellsWorked()).toBe(10_000);
  });

  it('names the column where a stale save lists a change', () => {
    const name = packagePathLabels(worked());
    expect(name(['tools', 0, 'total'], { id: 'a', tool: 'Adze' })).toBe('Total');
    expect(name(['trades', 'caulk', 'total'], {})).toBe('Total');
  });
});

describe('the editor', () => {
  function edit(data: unknown = SHEET, definition: SystemPackage = worked()) {
    render(<PackageSheetEditor character={characterWith(data)} entry={entryOf(definition)} onSave={vi.fn()} onCancel={vi.fn()} />);
  }

  it('shows the value read-only, as text and never a box, named for a screen reader by its row and column', () => {
    edit();
    const cell = within(region('Trades')).getByRole('cell', { name: 'Caulk, Total: 34' });
    expect(cell.querySelector('input, select, textarea, button, [tabindex]')).toBeNull();
    expect(within(region('Trades')).getByRole('cell', { name: 'Rig, Total: —' })).toBeTruthy();
    expect(within(region('Tools')).getByRole('cell', { name: 'Tools 1, Total: 7' })).toBeTruthy();
    expect(within(region('Tools')).getByRole('cell', { name: 'Tools 1, Wear: Fresh' })).toBeTruthy();
    // A row with no id of its own, and the second of an id, give none.
    expect(within(region('Tools')).getByRole('cell', { name: 'Tools 3, Total: —' })).toBeTruthy();
    expect(within(region('Tools')).getByRole('cell', { name: 'Tools 4, Total: —' })).toBeTruthy();
  });

  it('changes as the player types in a column of the row or a field it reads, before anything is saved', async () => {
    edit();
    const value = within(region('Trades')).getByRole('spinbutton', { name: 'Rig, Value' });
    await userEvent.type(value, '12');
    expect(within(region('Trades')).getByRole('cell', { name: 'Rig, Total: 16' })).toBeTruthy();
    const grit = screen.getByRole('spinbutton', { name: 'Grit' });
    await userEvent.clear(grit);
    await userEvent.type(grit, '60');
    expect(within(region('Trades')).getByRole('cell', { name: 'Rig, Total: 18' })).toBeTruthy();
    expect(within(region('Tools')).getByRole('cell', { name: 'Tools 1, Total: 9' })).toBeTruthy();
  });

  it('is no stop for Tab: Tab goes from the box before it to the box after it', async () => {
    edit();
    within(region('Trades')).getByRole('spinbutton', { name: 'Caulk, Value' }).focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(within(region('Trades')).getByRole('checkbox', { name: 'Caulk, Practised' }));
  });

  it('on a phone\'s card, carries its column\'s name as the other cells do, and wraps a long text inside the card', () => {
    edit({ ...SHEET, tools: [{ id: 'a', tool: 'Adze', edge: 3 }] });
    const row = region('Tools').querySelector('tbody tr');
    if (!row) throw new Error('No row');
    const labelled = [...row.querySelectorAll('td[data-label]')];
    expect(labelled.map((cell) => cell.getAttribute('data-label'))).toEqual(['Tool', 'Condition', 'Edge', 'Total', 'Wear']);
    for (const cell of labelled) expect(cell.className).toContain('before:content-[attr(data-label)]');
    const wear = within(region('Tools')).getByRole('cell', { name: 'Tools 1, Wear: Fresh' });
    expect(wear.firstElementChild?.className).toContain('wrap-anywhere');
  });

  // A thousand rows of boxes take a few seconds to draw here.
  it('never throws over hostile rows', { timeout: 30_000 }, () => {
    edit({ grit: 41, trades: { caulk: { value: [1] }, rig: 'x' }, tools: [...Array.from({ length: 1000 }, () => ({ id: 'same', edge: {} })), null] });
    expect(within(region('Tools')).getAllByRole('cell', { name: /, Total: —$/ })).toHaveLength(1001);
  });
});
