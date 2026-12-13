/**
 * The row of links to a package sheet's sections, for a phone. The sheet is
 * one long column there, so a sheet of six sections or more, in the view and
 * in the editor, starts with a button for each section it draws, which
 * scrolls to that section. It is drawn below 640 px only (`sm:hidden`), and
 * a shorter sheet has none. jsdom lays nothing out, so the buttons, their
 * names and the scroll they ask for are what is checked; the screenshots
 * show the row.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import type { Character, CharacterData } from '@/types';
import type { PackageSystemEntry } from '@/game-systems/entry';
import type { SystemPackage } from '@/utils/rules/packageDefinition';
import { clearInstalledSystems, holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { PackageSheetView } from '../PackageSheetView';
import { PackageSheetEditor } from '../PackageSheetEditor';

vi.mock('@/hooks/queries', () => ({
  useServerConfigQuery: () => ({ data: undefined }),
}));

const scrolled = vi.fn();

beforeEach(() => {
  clearInstalledSystems();
  scrolled.mockReset();
  // jsdom has no scrollIntoView; the section it was asked on is what the test reads.
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolled(this); };
});

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
});

function entryOf(definition: SystemPackage = examplePackage()): PackageSystemEntry {
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
  const held = installedEntry(EXAMPLE_ID);
  if (held === undefined) throw new Error('The definition was not held');
  return held;
}

const character: Character = {
  id: 'char-1', userId: 'owner', campaignId: 'camp-1', gameSystem: EXAMPLE_ID, name: 'Wren Tallow', tokenImageUrl: null,
  data: { name: 'Wren Tallow', tools: [{ id: 'a', tool: 'Adze', condition: 'sound', edge: 3 }] } as unknown as CharacterData,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};

/** The example with only its first `count` sections: the rest of it is not read by those. */
function shortened(count: number): SystemPackage {
  const definition = examplePackage();
  definition.sheet.sections = definition.sheet.sections.slice(0, count);
  return definition;
}

describe('the links to a package sheet\'s sections', () => {
  it('start a sheet of six sections or more, one button for each section drawn, in order', () => {
    render(<PackageSheetView character={character} entry={entryOf()} />);
    const row = screen.getByRole('navigation', { name: 'Sections' });
    // The example's GM's notes are for the GM alone, and a player's sheet holds none.
    expect(within(row).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Identity', 'Makings', 'Wear', 'Stamina', 'Trades', 'Tools', 'Cargo', 'Story so far', 'Weapons',
    ]);
  });

  it('list the GM\'s part for the GM', () => {
    render(<PackageSheetView character={character} entry={entryOf()} readerIsGm />);
    expect(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name: 'GM\'s notes' })).toBeInTheDocument();
  });

  it('are drawn below 640 px only, and as big as a finger needs', () => {
    render(<PackageSheetView character={character} entry={entryOf()} />);
    const row = screen.getByRole('navigation', { name: 'Sections' });
    expect(row.classList.contains('sm:hidden')).toBe(true);
    for (const button of within(row).getAllByRole('button')) expect(button.classList.contains('touch-target')).toBe(true);
  });

  it('scroll to the section a button names, and focus it', () => {
    render(<PackageSheetView character={character} entry={entryOf()} />);
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Sections' })).getByRole('button', { name: 'Cargo' }));
    expect(scrolled).toHaveBeenCalledTimes(1);
    const target: Element = scrolled.mock.calls[0][0];
    expect(target.contains(screen.getByRole('region', { name: 'Cargo' }))).toBe(true);
    expect(target).toHaveFocus();
  });

  it('are left out of a sheet of fewer than six sections', () => {
    render(<PackageSheetView character={character} entry={entryOf(shortened(5))} />);
    expect(screen.queryByRole('navigation', { name: 'Sections' })).toBeNull();
  });

  it('start the editor of a long sheet too, and scroll to a section of it', () => {
    render(<PackageSheetEditor character={character} entry={entryOf()} onSave={vi.fn()} onCancel={vi.fn()} />);
    const row = screen.getByRole('navigation', { name: 'Sections' });
    fireEvent.click(within(row).getByRole('button', { name: 'Stamina' }));
    const target: Element = scrolled.mock.calls[0][0];
    expect(target.contains(screen.getByRole('region', { name: 'Stamina' }))).toBe(true);
  });

  it('keep two open sheets\' anchors apart', () => {
    const entry = entryOf();
    const { container } = render(
      <>
        <PackageSheetView character={character} entry={entry} />
        <PackageSheetView character={character} entry={entry} />
      </>
    );
    const ids = [...container.querySelectorAll('[id$="-section-0"]')].map((anchor) => anchor.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });
});
