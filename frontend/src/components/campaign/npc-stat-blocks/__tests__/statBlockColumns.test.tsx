/**
 * The columns of a creature's groups on its stat block follow the stat
 * block's own width, as its editor's do: it is drawn in panels narrower
 * than a sheet (Edit Token, the Creature Library), where columns by the
 * screen's width left a field too narrow for its number. A character's
 * sheet keeps its columns by the screen's width.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import StatBlockViewer from '../StatBlockViewer';
import { clearInstalledSystems, holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import type { NpcStatBlock } from '@/types';
import type { PackageGroupSection } from '@/utils/rules/packageDefinition';
import { GroupSection, creatureColumns, groupColumns } from '@/components/character-sheets/package/sections/GroupSection';
import type { SheetReading } from '@/components/character-sheets/package/sheetValues';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gm', platformRole: 'USER' }, authenticated: true }) }));
vi.mock('@/services/api', () => {
  const client = { getGameSystemDefinition: () => new Promise(() => undefined), listGameSystems: () => Promise.resolve([]) };
  return { api: client, default: client };
});

const NEUTRAL = { ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } };
const crab: NpcStatBlock = { ...NEUTRAL, gameSystem: EXAMPLE_ID, hpMax: 10, values: { grit: 60, knack: 45, nerve: 50 } };

function hold(): void {
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage())).toBe(true);
}

const classes = (element: Element | null | undefined) => (element?.className ?? '').split(/\s+/);

afterEach(() => clearInstalledSystems());

describe("a creature's stat block", () => {
  it('lays its groups out by its own width, in the columns its editor uses', () => {
    hold();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <StatBlockViewer statBlock={crab} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} onRoll={vi.fn()} />
      </QueryClientProvider>,
    );
    const grid = screen.getByRole('region', { name: 'Makings' }).querySelector('dl');
    // The example creature's Makings asks for three columns.
    expect(classes(grid)).toEqual(expect.arrayContaining(creatureColumns(3).split(' ')));
    expect(classes(grid)).not.toContain('sm:grid-cols-3');
    expect(grid?.closest('.\\@container')).not.toBeNull();
  });
});

describe('the classes of a creature group\'s columns', () => {
  it('give one column in a narrow place and up to as many as the package asks for as the place widens', () => {
    expect([1, 2, 3, 4].map(creatureColumns)).toEqual([
      'grid-cols-1',
      'grid-cols-1 @xs:grid-cols-2',
      'grid-cols-1 @xs:grid-cols-2 @lg:grid-cols-3',
      'grid-cols-1 @xs:grid-cols-2 @2xl:grid-cols-4',
    ]);
    expect(creatureColumns(undefined)).toBe('grid-cols-1');
    expect(creatureColumns(9)).toBe(creatureColumns(4));
  });
});

describe("a group's columns", () => {
  function group(columnClasses?: string) {
    hold();
    const entry = installedEntry(EXAMPLE_ID);
    const section = entry?.definition?.sheet.sections.find((each): each is PackageGroupSection => each.id === 'makings' && each.type === 'group');
    if (entry?.sheet == null || section === undefined) throw new Error('The example has changed');
    const reading: SheetReading = { stored: new Map(), values: entry.sheet.over({}), shown: () => true, roll: null, numbers: null };
    render(<GroupSection section={section} reading={reading} columnClasses={columnClasses} />);
    return screen.getByRole('region', { name: 'Makings' }).querySelector('dl');
  }

  it("are a character sheet's by the screen's width where no classes are given", () => {
    expect(classes(group())).toEqual(expect.arrayContaining(groupColumns(3).split(' ')));
  });

  it('are the classes given, in place of the sheet\'s', () => {
    const grid = group(creatureColumns(3));
    expect(classes(grid)).toEqual(expect.arrayContaining(creatureColumns(3).split(' ')));
    expect(classes(grid)).not.toContain('sm:grid-cols-3');
  });
});
