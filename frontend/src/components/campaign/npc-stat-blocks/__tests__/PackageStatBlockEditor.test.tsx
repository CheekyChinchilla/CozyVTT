/**
 * The stat block editor of a creature of an installed package with a
 * `creatures` block: the creature's own parts, its hit points, the lists the
 * package names under its titles, and notes, and nothing of the 5E envelope.
 *
 * A stat block is edited as it is read (statBlockReading), so a 5E creature
 * borrowed into a package campaign keeps the 5E editor and its label, and an
 * unlabelled one, made there before the package had creatures, is edited as
 * a 5E one and stays unlabelled. A
 * stat block naming a package whose definition the page does not hold is
 * shown read-only: the 5E editor would write a 5E stat block over its values.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useState, type ReactNode } from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { NpcStatBlock } from '@/types';
import type { SystemPackage } from '@/utils/rules/packageDefinition';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import StatBlockEditor from '../StatBlockEditor';
import { blankStatBlock, creatureModel } from '../creatureModel';
import stored from './storedStatBlocks/brine-and-bellows.json';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gm', platformRole: 'USER' }, authenticated: true }) }));

// The server's answer for a package's definition: by default, none for this user.
const definitionReply = vi.hoisted(() => ({ fetch: (_id: string): Promise<unknown> => Promise.reject({ response: { status: 404 } }) }));
const definitionsAsked = vi.hoisted(() => [] as string[]);
vi.mock('@/services/api', () => {
  const client = {
    getGameSystemDefinition: (id: string) => {
      definitionsAsked.push(id);
      return definitionReply.fetch(id);
    },
    listGameSystems: () => Promise.resolve([]),
  };
  return { api: client, default: client };
});

/** The query cache a page under the campaign page has, new for each test. */
let queries = new QueryClient();
function Providers({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queries}>{children}</QueryClientProvider>;
}

const storedBlock = (): NpcStatBlock => JSON.parse(JSON.stringify(stored)) as NpcStatBlock;

/** Holds the example package, or `definition` under its id, with its definition. */
function holdExample(definition: SystemPackage = examplePackage()): void {
  holdListedSystems([exampleRow()]);
  if (!holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)) throw new Error('The definition was not held');
}

function edit(statBlock: NpcStatBlock, gameSystem: string | null = EXAMPLE_ID) {
  const onChange = vi.fn<(next: NpcStatBlock) => void>();
  const view = render(<StatBlockEditor statBlock={statBlock} onChange={onChange} gameSystem={gameSystem} />, { wrapper: Providers });
  return { onChange, ...view };
}

const lastEdit = (onChange: ReturnType<typeof edit>['onChange']): NpcStatBlock => {
  const edited = onChange.mock.lastCall?.[0];
  if (edited === undefined) throw new Error('Nothing was written');
  return edited;
};

beforeEach(() => {
  clearInstalledSystems();
  queries = new QueryClient();
  definitionsAsked.length = 0;
  definitionReply.fetch = () => Promise.reject({ response: { status: 404 } });
});
afterEach(() => clearInstalledSystems());

describe('the creature model of a package', () => {
  it('is the package\'s own once its definition is held with a creatures block, and no system\'s before and without one', () => {
    holdListedSystems([exampleRow()]);
    expect(creatureModel(EXAMPLE_ID)).toBe('derived');
    holdExample();
    expect(creatureModel(EXAMPLE_ID)).toBe('package');
    const without = examplePackage();
    delete without.creatures;
    clearInstalledSystems();
    holdExample(without);
    expect(creatureModel(EXAMPLE_ID)).toBe('derived');
  });
});

describe('a package creature\'s stat block, opened in a campaign on the package', () => {
  it('shows the creature\'s parts, its hit points, the lists the package names and notes, and none of the 5E envelope', () => {
    holdExample();
    edit(storedBlock());
    expect(screen.getByRole('region', { name: 'Makings' })).toBeTruthy();
    expect((screen.getByRole('spinbutton', { name: 'Grit' }) as HTMLInputElement).value).toBe('60');
    expect(within(screen.getByRole('group', { name: 'Quickness' })).getByText('4')).toBeTruthy();
    expect((screen.getByRole('textbox', { name: 'Knacks 1, Knack' }) as HTMLInputElement).value).toBe('Climb rigging');
    expect(within(screen.getByRole('group', { name: 'Stamina' })).getByText('11')).toBeTruthy();
    expect((screen.getByRole('textbox', { name: 'Habits 1, name' }) as HTMLInputElement).value).toBe('Salt-crusted');
    expect((screen.getByRole('textbox', { name: 'Attacks 1, name' }) as HTMLInputElement).value).toBe('Boathook');
    expect((screen.getByRole('textbox', { name: 'Notes' }) as HTMLTextAreaElement).value).toBe('Found under the old pier at low tide.');
    for (const gone of ['STR', 'AC', 'CR', 'Speed', 'Creature Type']) expect(screen.queryByLabelText(gone)).toBeNull();
    // A list the package does not name is shown all the same, under its plain title, where it holds entries.
    expect((screen.getByRole('textbox', { name: 'Reactions 1, name' }) as HTMLInputElement).value).toBe('Duck under the boom');
    expect(screen.queryByText('Bonus Actions')).toBeNull();
  });

  it('edits the traits an update wrote values into where the package names no lists', () => {
    const definition = examplePackage();
    if (definition.creatures) delete definition.creatures.texts;
    holdExample(definition);
    const overflow = { name: 'Values (part 2)', description: 'Knacks, Climb rigging: Value 75' };
    const { onChange } = edit({ ...storedBlock(), traits: [overflow], actions: [], reactions: [] });
    expect((screen.getByRole('textbox', { name: 'Traits 1, name' }) as HTMLInputElement).value).toBe('Values (part 2)');
    expect(screen.queryByText('Actions')).toBeNull();
    fireEvent.change(screen.getByRole('textbox', { name: 'Traits 1, description' }), { target: { value: 'Copied back.' } });
    expect(lastEdit(onChange).traits).toEqual([{ name: 'Values (part 2)', description: 'Copied back.' }]);
  });

  it('writes nothing as it opens', () => {
    holdExample();
    const { onChange } = edit(storedBlock());
    expect(onChange).not.toHaveBeenCalled();
  });

  it('writes the edited value and the hit points its formula comes to, and keeps everything else as stored', () => {
    holdExample();
    const { onChange } = edit(storedBlock());
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Grit' }), { target: { value: '70' } });
    const expected = storedBlock();
    expect(lastEdit(onChange)).toEqual({ ...expected, hpMax: 12, values: { ...expected.values, grit: 70 } });
  });

  it('works the hit points out on every change, and keeps none the values no longer give', () => {
    holdExample();
    const stale = { ...storedBlock(), hpMax: 99 };
    const { onChange, rerender } = edit(stale);
    expect(within(screen.getByRole('group', { name: 'Stamina' })).getByText('11')).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox', { name: 'Notes' }), { target: { value: 'Moved.' } });
    expect(lastEdit(onChange).hpMax).toBe(11);
    rerender(<StatBlockEditor statBlock={stale} onChange={onChange} gameSystem={EXAMPLE_ID} />);
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Grit' }), { target: { value: '' } });
    expect(lastEdit(onChange)).not.toHaveProperty('hpMax');
    rerender(<StatBlockEditor statBlock={lastEdit(onChange)} onChange={onChange} gameSystem={EXAMPLE_ID} />);
    expect(within(screen.getByRole('group', { name: 'Stamina' })).getByText('—')).toBeTruthy();
  });

  it('writes a list entry under the package\'s list, and notes', () => {
    holdExample();
    const { onChange } = edit(storedBlock());
    fireEvent.change(screen.getByRole('textbox', { name: 'Attacks 1, description' }), { target: { value: 'Pulls hard.' } });
    expect(lastEdit(onChange).actions).toEqual([{ name: 'Boathook', description: 'Pulls hard.' }]);
    fireEvent.change(screen.getByRole('textbox', { name: 'Notes' }), { target: { value: 'Moved to the wreck.' } });
    expect(lastEdit(onChange).notes).toBe('Moved to the wreck.');
    expect(lastEdit(onChange).reactions).toEqual(stored.reactions);
  });

  it('edits a stat block that names nothing as a 5E one, and leaves it unnamed: a creature made before the package had creatures', () => {
    holdExample();
    const unnamed: NpcStatBlock = { ac: 13, speed: '30 ft.', abilities: { str: 10, dex: 14, con: 10, int: 10, wis: 10, cha: 10 } };
    const { onChange } = edit(unnamed);
    expect(screen.queryByRole('spinbutton', { name: 'Nerve' })).toBeNull();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'STR' }), { target: { value: '12' } });
    expect(lastEdit(onChange).gameSystem).toBeUndefined();
    expect(lastEdit(onChange).abilities.str).toBe(12);
  });

  it('shows a stored value outside its part\'s bounds and keeps it while another part is edited', () => {
    holdExample();
    const outside = storedBlock();
    outside.values = { ...outside.values, grit: 400 };
    const { onChange } = edit(outside);
    const grit = screen.getByRole('spinbutton', { name: 'Grit' }) as HTMLInputElement;
    expect(grit.value).toBe('400');
    expect(grit.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('note').textContent).toContain('Grit: A whole number from 1 to 300');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Nerve' }), { target: { value: '65' } });
    expect(lastEdit(onChange).values).toMatchObject({ grit: 400, nerve: 65 });
  });

  it('names a table cell outside its column\'s bounds at the top, and says nothing where every value fits', () => {
    holdExample();
    const outside = storedBlock();
    outside.values = { ...outside.values, knacks: [{ id: 'a', knack_name: 'Climb', value: 1200 }] };
    const { unmount } = edit(outside);
    expect(screen.getByRole('note').textContent).toContain('Knacks 1, Value: A whole number from 0 to 999');
    unmount();
    edit(storedBlock());
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('opens values of unknown keys and kinds without breaking, and keeps them', () => {
    holdExample();
    const odd = storedBlock();
    odd.values = { grit: 'sixty', knacks: 'none', mystery: { deep: [1, 2] }, constructor: 3 };
    const { onChange } = edit(odd);
    expect((screen.getByRole('spinbutton', { name: 'Grit' }) as HTMLInputElement).value).toBe('');
    expect(screen.getByText('No rows yet.')).toBeTruthy();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Nerve' }), { target: { value: '65' } });
    expect(lastEdit(onChange).values).toEqual({ grit: 'sixty', knacks: 'none', mystery: { deep: [1, 2] }, constructor: 3, nerve: 65 });
  });

  it('stops Add Row at the rows a stored creature keeps', () => {
    holdExample();
    const full = storedBlock();
    full.values = { knacks: Array.from({ length: 50 }, (_row, at) => ({ id: `r${at}`, knack_name: `Knack ${at}`, value: 1 })) };
    edit(full);
    expect((screen.getByRole('button', { name: /^Add Row: / }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('draws the package\'s long labels and titles as text that wraps', () => {
    const definition = examplePackage();
    const creatures = definition.creatures;
    if (creatures === undefined) throw new Error('No creatures');
    const long = `<b>Unbroken</b>${'x'.repeat(190)}`;
    const group = creatures.sections[0];
    if (group.type !== 'group') throw new Error('Not a group');
    group.title = long;
    group.fields[0] = { ...group.fields[0], label: long };
    creatures.texts = [{ list: 'traits', title: long }];
    holdExample(definition);
    const { container } = edit(storedBlock());
    expect(container.querySelector('b')).toBeNull();
    expect(screen.getAllByText(long).length).toBeGreaterThanOrEqual(3);
    expect(container.firstElementChild?.className).toContain('wrap-anywhere');
  });

  it('lays a group\'s columns out by the editor\'s own width, so a narrow panel shows one or two', () => {
    holdExample();
    const { container } = edit(storedBlock());
    expect(container.firstElementChild?.classList.contains('@container')).toBe(true);
    const grid = screen.getByRole('spinbutton', { name: 'Grit' }).closest('.grid');
    expect(grid?.className.split(' ')).toEqual(expect.arrayContaining(['grid-cols-1', '@xs:grid-cols-2', '@lg:grid-cols-3']));
    expect(grid?.className).not.toMatch(/(^| )sm:/);
  });

  it('gives its boxes and buttons room for a finger on a touch screen', () => {
    holdExample();
    const { container } = edit(storedBlock());
    const tallEnough = (element: Element) => ['pointer-coarse:min-h-11', 'touch-target'].some((rule) => element.classList.contains(rule));
    const short = [...container.querySelectorAll('input, select, textarea, button')]
      .filter((element) => !tallEnough(element))
      .map((element) => `${element.tagName.toLowerCase()} ${element.getAttribute('aria-label') ?? element.textContent ?? ''}`);
    expect(short).toEqual([]);
  });
});

describe('the hit points of a package creature', () => {
  it('are typed into the stat block where the package works out none', () => {
    const definition = examplePackage();
    if (definition.creatures === undefined) throw new Error('No creatures');
    definition.creatures.hitPoints = { label: 'Stamina' };
    holdExample(definition);
    const { onChange } = edit(storedBlock());
    const box = screen.getByRole('spinbutton', { name: 'Stamina' }) as HTMLInputElement;
    expect(box.value).toBe('11');
    fireEvent.change(box, { target: { value: '30' } });
    expect(lastEdit(onChange).hpMax).toBe(30);
  });

  it('are the package\'s number, read-only, where it fixes one', () => {
    const definition = examplePackage();
    if (definition.creatures === undefined) throw new Error('No creatures');
    definition.creatures.hitPoints = { max: 25 };
    holdExample(definition);
    edit(storedBlock());
    expect(screen.queryByRole('spinbutton', { name: 'Hit points' })).toBeNull();
    expect(within(screen.getByRole('group', { name: 'Hit points' })).getByText('25')).toBeTruthy();
  });
});

describe('a package creature\'s fixed table, choices, ticks and texts', () => {
  it('writes each in the shape the server keeps', () => {
    const definition = examplePackage();
    if (definition.creatures === undefined) throw new Error('No creatures');
    definition.creatures.sections.push(
      {
        id: 'bearing', type: 'group', title: 'Bearing',
        fields: [
          { id: 'mood', label: 'Mood', type: 'select', options: [{ id: 'calm', label: 'Calm' }, { id: 'wild', label: 'Wild' }] },
          { id: 'wary', label: 'Wary', type: 'boolean' },
          { id: 'haunt', label: 'Haunt', type: 'text' },
        ],
      },
      {
        id: 'wards', type: 'table', title: 'Wards', rows: 'fixed',
        columns: [{ id: 'ward', label: 'Ward', type: 'label' }, { id: 'rating', label: 'Rating', type: 'number', min: 0, max: 9, integer: true }],
        fixedRows: [{ id: 'salt', labels: { ward: 'Salt' } }, { id: 'iron', labels: { ward: 'Iron' } }],
      },
    );
    holdExample(definition);
    const { onChange, rerender } = edit(storedBlock());
    const again = () => rerender(<StatBlockEditor statBlock={lastEdit(onChange)} onChange={onChange} gameSystem={EXAMPLE_ID} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Mood' }), { target: { value: '1' } });
    again();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Wary' }));
    again();
    fireEvent.change(screen.getByRole('textbox', { name: 'Haunt' }), { target: { value: 'The lighthouse' } });
    again();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Iron, Rating' }), { target: { value: '3' } });
    expect(lastEdit(onChange).values).toMatchObject({ mood: 'wild', wary: true, haunt: 'The lighthouse', wards: { iron: { rating: 3 } } });
  });
});

describe('a stat block of another system in a package campaign', () => {
  it('opens a 5E creature in the 5E editor and keeps its 5E label', () => {
    holdExample();
    const { onChange } = edit({ gameSystem: 'FIFTH_EDITION', ac: 13, speed: '30 ft.', abilities: { str: 12, dex: 14, con: 10, int: 8, wis: 10, cha: 8 } });
    expect(screen.getByLabelText('CR')).toBeTruthy();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'STR' }), { target: { value: '15' } });
    expect(lastEdit(onChange)).toMatchObject({ gameSystem: 'FIFTH_EDITION', abilities: { str: 15 } });
  });

});

describe('a stat block naming a package whose definition the page does not hold', () => {
  it('says the game system is loading while its definition is fetched, offers no box, and writes nothing', async () => {
    holdListedSystems([exampleRow()]);
    definitionReply.fetch = () => new Promise(() => {});
    const { onChange, container } = edit(storedBlock(), 'HORROR_D100');
    expect(await screen.findByText('Loading game system…')).toBeTruthy();
    expect(definitionsAsked).toEqual([EXAMPLE_ID]);
    expect(container.querySelectorAll('input, textarea, select').length).toBe(0);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('says so plainly once the server has none for this user, in any campaign, and never opens another system\'s editor', async () => {
    for (const campaign of [EXAMPLE_ID, 'HORROR_D100', 'FIFTH_EDITION', 'tide-flats', null]) {
      const { onChange, container, unmount } = edit(storedBlock(), campaign);
      expect(await screen.findByText(/stat block can.t be edited here/)).toBeTruthy();
      expect(screen.queryByText('Loading game system…')).toBeNull();
      expect(container.querySelectorAll('input, textarea, select').length).toBe(0);
      expect(onChange).not.toHaveBeenCalled();
      unmount();
    }
  });

  it('opens the editor once the definition arrives', async () => {
    holdListedSystems([exampleRow()]);
    definitionReply.fetch = (id) => Promise.resolve({ id, checksum: EXAMPLE_CHECKSUM, definition: examplePackage() });
    edit(storedBlock(), 'FIFTH_EDITION');
    expect(await screen.findByRole('spinbutton', { name: 'Grit' })).toBeTruthy();
  });

  it('holds values a package without a creatures block no longer reads read-only, with the plain notice', async () => {
    const without = examplePackage();
    delete without.creatures;
    holdExample(without);
    const { container, onChange } = edit(storedBlock());
    expect(await screen.findByText(/stat block can.t be edited here/)).toBeTruthy();
    expect(container.querySelectorAll('input, textarea, select').length).toBe(0);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('opens a stat block of that package holding no values in the editor every campaign with no game system has', () => {
    const without = examplePackage();
    delete without.creatures;
    holdExample(without);
    const { values: _values, ...noValues } = storedBlock();
    edit(noValues);
    expect(screen.getByRole('spinbutton', { name: 'STR' })).toBeTruthy();
  });
});

describe('a new stat block', () => {
  it('is the neutral envelope with the package\'s defaults and the hit points they give, named for the package', () => {
    holdExample();
    expect(blankStatBlock(EXAMPLE_ID)).toEqual({
      gameSystem: EXAMPLE_ID,
      ac: 0,
      speed: '',
      abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      hpMax: 10,
      values: { grit: 50, knack: 50, nerve: 50 },
    });
  });

  it('is the blank it always was for a built-in system, no system, and a package before its definition is held', () => {
    const blank = { ac: 10, speed: '30 ft.', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } };
    holdListedSystems([exampleRow()]);
    for (const system of ['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100', null, EXAMPLE_ID]) expect(blankStatBlock(system)).toEqual(blank);
  });
});

describe('a creature\'s table with a worked-out column', () => {
  /** The example with a Best worked out in each row of its creatures' Knacks. */
  function workedCreature(): SystemPackage {
    const definition = examplePackage();
    const knacks = definition.creatures?.sections.find((each) => each.id === 'knacks');
    if (knacks?.type !== 'table') throw new Error('No knacks');
    knacks.columns.push({ id: 'best', label: 'Best', type: 'computed', formula: 'value + floor(grit / 10)' });
    return definition;
  }

  it('shows it read-only, follows what the GM types, and writes nothing for it', () => {
    holdExample(workedCreature());
    const written: NpcStatBlock[] = [];
    function Host() {
      const [block, setBlock] = useState(storedBlock());
      return <StatBlockEditor statBlock={block} onChange={(next) => { written.push(next); setBlock(next); }} gameSystem={EXAMPLE_ID} />;
    }
    render(<Host />, { wrapper: Providers });
    const knacks = screen.getByRole('region', { name: 'Knacks' });
    expect(within(knacks).getByRole('cell', { name: 'Knacks 1, Best: 76' }).querySelector('input, [tabindex]')).toBeNull();
    fireEvent.change(within(knacks).getByRole('spinbutton', { name: 'Knacks 1, Value' }), { target: { value: '80' } });
    expect(within(knacks).getByRole('cell', { name: 'Knacks 1, Best: 86' })).toBeTruthy();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Grit' }), { target: { value: '90' } });
    expect(within(knacks).getByRole('cell', { name: 'Knacks 1, Best: 89' })).toBeTruthy();
    expect(within(knacks).getByRole('cell', { name: 'Knacks 2, Best: 44' })).toBeTruthy();
    expect(JSON.stringify(written.map((block) => block.values))).not.toContain('best');
  });
});
