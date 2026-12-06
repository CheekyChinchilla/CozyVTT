/**
 * A table wider than the sheet scrolls inside its own box, and nothing in
 * that box may reach past it. A header cell that only a screen reader
 * names (`sr-only`) is positioned absolutely, and with no positioned box
 * between it and the page it was placed against the page: the box
 * scrolled sideways, and so did the whole page, by the table's width.
 * jsdom lays nothing out, so the test finds the cell and checks that a box
 * at or below the scroll box is positioned (`relative`).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import type { Character, CharacterData } from '@/types';
import { clearInstalledSystems, holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import type { PackageSystemEntry } from '@/game-systems/entry';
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

const POSITIONED = ['relative', 'absolute', 'fixed', 'sticky'];

/** The scroll boxes in `root` that hold an absolutely positioned screen-reader-only element no positioned box contains. */
function escapingBoxes(root: HTMLElement): string[] {
  const escaping: string[] = [];
  for (const hidden of root.querySelectorAll('.sr-only')) {
    let box: Element | null = null;
    let positioned = false;
    for (let at = hidden.parentElement; at && at !== root; at = at.parentElement) {
      if (POSITIONED.some((name) => at?.classList.contains(name))) positioned = true;
      if (at.classList.contains('overflow-x-auto')) { box = at; break; }
    }
    if (box && !positioned) escaping.push(hidden.textContent ?? '');
  }
  return escaping;
}

describe('a table\'s scroll box on an installed game system\'s sheet', () => {
  it('holds the screen-reader-only roll header of the sheet, so the page does not scroll sideways to it', () => {
    const { container } = render(<PackageSheetView character={character} entry={entry()} onRoll={vi.fn()} />);
    expect(container.querySelectorAll('.sr-only').length).toBeGreaterThan(0);
    expect(escapingBoxes(container)).toEqual([]);
  });

  it('holds the screen-reader-only move and remove header of the editor', () => {
    const { container } = render(<PackageSheetEditor character={character} entry={entry()} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(container.querySelectorAll('.sr-only').length).toBeGreaterThan(0);
    expect(escapingBoxes(container)).toEqual([]);
  });
});
