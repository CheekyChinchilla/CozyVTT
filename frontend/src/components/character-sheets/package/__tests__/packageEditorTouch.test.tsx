/**
 * The boxes of an installed game system's sheet editor by touch.
 *
 * On a phone a field's box was 42 px high, a table cell's 34 px and a
 * table's Add Row 40 px, under the 44 px a finger needs. Each is at least
 * 44 px high where the pointer is coarse (`pointer-coarse:min-h-11`, or
 * `touch-target`, which also sets the width); a mouse keeps the sizes they
 * had. A list's entries and its Add Item are drawn by the Flexible sheet's
 * list editor and are not checked here. jsdom evaluates no media query, so
 * the classes are what is checked; the screenshots show the sizes.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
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
    tools: [{ id: 'a', tool: 'Adze', condition: 'sound', edge: 3 }],
    cargo: [{ id: 'c1', text: 'Tar', checked: true }],
  } as unknown as CharacterData,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};

const TALL_ENOUGH = ['pointer-coarse:min-h-11', 'touch-target'];

describe('the boxes of an installed game system\'s sheet editor', () => {
  it('are at least 44 px high on a touch screen, in fields and in table cells', () => {
    holdListedSystems([exampleRow()]);
    expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage())).toBe(true);
    const entry = installedEntry(EXAMPLE_ID);
    if (entry === undefined) throw new Error('The definition was not held');
    const { container } = render(<PackageSheetEditor character={character} entry={entry} onSave={vi.fn()} onCancel={vi.fn()} />);
    const sheet = container.firstElementChild;
    if (!sheet) throw new Error('No sheet');
    // The token picture's file input is hidden; its round picture is what is tapped.
    const boxes = [...sheet.querySelectorAll('input, select, textarea')].filter((box) => !box.classList.contains('hidden'));
    // Text, number, select, checkbox and long text, in fields and in both tables.
    expect(boxes.length).toBeGreaterThan(20);
    expect(sheet.querySelectorAll('td input, td select').length).toBeGreaterThan(5);
    // A list's entries are the Flexible sheet's list editor's, shared and left as they are.
    const short = boxes
      .filter((box) => !(box.getAttribute('aria-label') ?? '').startsWith('Cargo, entry'))
      .filter((box) => !TALL_ENOUGH.some((rule) => box.classList.contains(rule)))
      .map((box) => `${box.tagName.toLowerCase()} ${box.getAttribute('aria-label') ?? box.getAttribute('id') ?? ''}`);
    expect(short).toEqual([]);
  });

  it('offer Add Row at least 44 px high on a touch screen', () => {
    holdListedSystems([exampleRow()]);
    expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage())).toBe(true);
    const entry = installedEntry(EXAMPLE_ID);
    if (entry === undefined) throw new Error('The definition was not held');
    render(<PackageSheetEditor character={character} entry={entry} onSave={vi.fn()} onCancel={vi.fn()} />);
    // Tools and Weapons, the example's two tables with free rows.
    const adds = screen.getAllByRole('button', { name: /^Add Row: (?:Tools|Weapons)$/ });
    expect(adds).toHaveLength(2);
    for (const add of adds) expect(TALL_ENOUGH.some((rule) => add.classList.contains(rule))).toBe(true);
  });
});
