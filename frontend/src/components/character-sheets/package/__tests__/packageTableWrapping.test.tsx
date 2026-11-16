/**
 * How the words of an installed game system's tables break on a narrow
 * screen, in the sheet and in its editor.
 *
 * The sheet's root lets any text break anywhere (`wrap-anywhere`), so a
 * label of one long word cannot push a field card past a phone's edge. A
 * table lays its columns out from the narrowest each could be, and with
 * that rule a column's narrowest is one letter: at 375 px "Trade" and
 * "Caulk" came out as "Trad e" and "Caul k". A table therefore takes
 * `wrap-break-word`, so its headers and row labels break between words. A
 * label may be 200 characters of one word, which would then widen its
 * column as far, so each header and row label is held in a box of at most
 * 12rem (`max-w-48`), whose narrowest is never wider than that: a word
 * longer breaks inside it. jsdom lays nothing out, so the rules are checked
 * by their classes; the screenshots show the layout.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import type { Character, CharacterData } from '@/types';
import type { PackageSystemEntry } from '@/game-systems/entry';
import { clearInstalledSystems, holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { PackageSheetView } from '../PackageSheetView';
import { PackageSheetEditor } from '../PackageSheetEditor';

vi.mock('@/hooks/queries', () => ({
  useServerConfigQuery: () => ({ data: undefined }),
}));

beforeEach(() => clearInstalledSystems());

function entry(): PackageSystemEntry {
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage())).toBe(true);
  const held = installedEntry(EXAMPLE_ID);
  if (held === undefined) throw new Error('The definition was not held');
  return held;
}

const character: Character = {
  id: 'char-1', userId: 'owner', campaignId: 'camp-1', gameSystem: EXAMPLE_ID, name: 'Wren Tallow', tokenImageUrl: null,
  data: { name: 'Wren Tallow', tools: [{ id: 'a', tool: 'Adze', condition: 'sound', edge: 3 }] } as unknown as CharacterData,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};

const WRAP_RULES = ['wrap-anywhere', 'wrap-break-word', 'wrap-normal'];

/** The wrap class nearest `element`: on it, or on the closest box that sets one. */
function wrapRule(element: Element): string | null {
  for (let at: Element | null = element; at; at = at.parentElement) {
    const found = WRAP_RULES.find((rule) => at?.classList.contains(rule));
    if (found) return found;
  }
  return null;
}

function headerCells(container: HTMLElement): HTMLTableCellElement[] {
  // A column that only a screen reader names (the editor's move and remove buttons, the sheet's rolls) shows no label.
  const cells = [...container.querySelectorAll('th')].filter((cell) => (cell.textContent ?? '').trim() !== '' && !cell.querySelector('.sr-only'));
  // The example's fixed-row table (Trades) and its free one (Tools): column headers and row labels.
  expect(cells.map((cell) => cell.textContent)).toEqual(expect.arrayContaining(['Trade', 'Practised', 'Caulk', 'Tool']));
  return cells;
}

/** The box a header or row label's text is held in: a block of at most 12rem, the only child of its cell. */
function labelBox(cell: HTMLTableCellElement): string[] {
  const box = cell.firstElementChild;
  if (!box || cell.children.length !== 1 || box.textContent !== cell.textContent) return [];
  return [...box.classList].filter((name) => name === 'block' || name === 'max-w-48');
}

describe('the tables of an installed game system\'s sheet', () => {
  it('break their headers and row labels between words in the sheet', () => {
    const { container } = render(<PackageSheetView character={character} entry={entry()} />);
    for (const cell of headerCells(container)) expect([cell.textContent, wrapRule(cell)]).toEqual([cell.textContent, 'wrap-break-word']);
  });

  it('hold each header and row label to 12rem in the sheet, so a word longer than that still wraps', () => {
    const { container } = render(<PackageSheetView character={character} entry={entry()} />);
    for (const cell of headerCells(container)) expect([cell.textContent, labelBox(cell)]).toEqual([cell.textContent, ['block', 'max-w-48']]);
  });

  it('hold each header and row label to 12rem in the editor, so a word longer than that still wraps', () => {
    const { container } = render(<PackageSheetEditor character={character} entry={entry()} onSave={vi.fn()} onCancel={vi.fn()} />);
    for (const cell of headerCells(container)) expect([cell.textContent, labelBox(cell)]).toEqual([cell.textContent, ['block', 'max-w-48']]);
  });

  it('break their headers and row labels between words in the editor', () => {
    const { container } = render(<PackageSheetEditor character={character} entry={entry()} onSave={vi.fn()} onCancel={vi.fn()} />);
    for (const cell of headerCells(container)) expect([cell.textContent, wrapRule(cell)]).toEqual([cell.textContent, 'wrap-break-word']);
  });

  it('still let any other text on the sheet break anywhere', () => {
    const { container } = render(<PackageSheetView character={character} entry={entry()} />);
    const label = [...container.querySelectorAll('dt')].find((term) => term.textContent === 'Sailed through a great storm');
    if (!label) throw new Error('No field labelled Sailed through a great storm');
    expect(wrapRule(label)).toBe('wrap-anywhere');
  });
});
