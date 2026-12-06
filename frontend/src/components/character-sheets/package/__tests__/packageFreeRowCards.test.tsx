/**
 * The rows a player added to a table of an installed game system's sheet
 * editor, on a phone. A table of three columns is wider than a phone, so
 * its Move up, Move down and Remove buttons were two scrolls away at the
 * right. Below 640 px each such row is a card: every column's name over its
 * box, then the row's buttons. From 640 px up the rows are the table's. It
 * is one set of cells either way, so each box and button is named once.
 * jsdom lays nothing out, so the classes and the names are what is checked;
 * the screenshots show the layout.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import type { Character, CharacterData } from '@/types';
import { clearInstalledSystems, holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { PackageSheetEditor } from '../PackageSheetEditor';

vi.mock('@/hooks/queries', () => ({
  useServerConfigQuery: () => ({ data: undefined }),
}));

beforeEach(() => clearInstalledSystems());

const character: Character = {
  id: 'char-1', userId: 'owner', campaignId: 'camp-1', gameSystem: EXAMPLE_ID, name: 'Wren Tallow', tokenImageUrl: null,
  data: {
    name: 'Wren Tallow',
    tools: [{ id: 'a', tool: 'Adze', condition: 'sound', edge: 3 }, { id: 'b', tool: 'Mallet' }],
  } as unknown as CharacterData,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};

function drawn() {
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage())).toBe(true);
  const entry = installedEntry(EXAMPLE_ID);
  if (entry === undefined) throw new Error('The definition was not held');
  render(<PackageSheetEditor character={character} entry={entry} onSave={vi.fn()} onCancel={vi.fn()} />);
  const region = screen.getByRole('region', { name: 'Tools' });
  const table = region.querySelector('table');
  if (!table) throw new Error('No table');
  return { region, table };
}

describe('the rows a player added to a table, below 640 px', () => {
  it('are cards: the table, its body and each row are blocks until the table layout from sm up', () => {
    const { table } = drawn();
    expect([...table.classList]).toEqual(expect.arrayContaining(['block', 'sm:table']));
    const body = table.querySelector('tbody');
    expect([...(body?.classList ?? [])]).toEqual(expect.arrayContaining(['block', 'sm:table-row-group']));
    const rows = table.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(2);
    for (const row of rows) expect([...row.classList]).toEqual(expect.arrayContaining(['block', 'sm:table-row']));
  });

  it('name each column over its box, and draw the heading row only from sm up', () => {
    const { table } = drawn();
    expect([...(table.querySelector('thead')?.classList ?? [])]).toEqual(expect.arrayContaining(['hidden', 'sm:table-header-group']));
    const row = table.querySelector('tbody tr');
    if (!row) throw new Error('No row');
    const labelled = [...row.querySelectorAll('td[data-label]')];
    expect(labelled.map((cell) => cell.getAttribute('data-label'))).toEqual(['Tool', 'Condition', 'Edge']);
    for (const cell of labelled) expect(cell.className).toContain('before:content-[attr(data-label)]');
  });

  it('keep each row\'s buttons named by the row\'s first text, 44 px on a touch screen, and each name once', () => {
    const { region } = drawn();
    const names = ['Move Adze up', 'Move Adze down', 'Remove Adze', 'Move Mallet up', 'Move Mallet down', 'Remove Mallet'];
    for (const name of names) {
      const buttons = within(region).getAllByRole('button', { name });
      expect(buttons).toHaveLength(1);
      expect(buttons[0].classList.contains('touch-target')).toBe(true);
    }
    expect(within(region).getAllByRole('textbox', { name: 'Tools 1, Tool' })).toHaveLength(1);
  });

  it('leave a table with fixed rows as a table', () => {
    drawn();
    const table = screen.getByRole('region', { name: 'Trades' }).querySelector('table');
    expect(table?.classList.contains('block')).toBe(false);
    expect(table?.querySelector('thead')?.classList.contains('hidden')).toBe(false);
    expect(table?.querySelectorAll('[data-label]')).toHaveLength(0);
  });
});
