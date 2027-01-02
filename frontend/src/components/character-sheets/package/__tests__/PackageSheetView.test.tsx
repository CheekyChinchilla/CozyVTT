/**
 * The sheet of a character on an installed game system, as the package's
 * definition lays it out: its sections in order, each field with its label,
 * the values a formula works out read from the shared rules, its rolls, and
 * what is for the GM alone only where the server sent it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Character, CharacterData } from '@/types';
import type { PackageSystemEntry } from '@/game-systems/entry';
import type { PackageField, PackageGroupSection, SystemPackage } from '@/utils/rules/packageDefinition';
import { clearInstalledSystems, holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { MAX_ROLL_PURPOSE_LENGTH } from '@/constants/diceLimits';
import { ListDisplay } from '../../flexible/components/sections/ListDisplay';
import { PackageSheetView } from '../PackageSheetView';

beforeEach(() => clearInstalledSystems());

/** The entry of `definition`, held as the page holds a fetched one. */
function entryOf(definition: SystemPackage = examplePackage()): PackageSystemEntry {
  if (definition.id === EXAMPLE_ID) holdListedSystems([exampleRow()]);
  expect(holdDefinition(definition.id, EXAMPLE_CHECKSUM, definition)).toBe(true);
  const entry = installedEntry(definition.id);
  if (entry === undefined) throw new Error('The definition was not held');
  return entry;
}

function characterWith(data: unknown, gameSystem = EXAMPLE_ID): Character {
  return {
    id: 'char-1', userId: 'owner', campaignId: 'camp-1', gameSystem, name: 'Wren Tallow', tokenImageUrl: null,
    data: data as CharacterData, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

/** A sheet of the example package with something in every part but the GM's notes. */
const FILLED = {
  name: 'Wren Tallow', calling: 'pilot', motto: 'Read the water first.', veteran: true,
  grit: 41, knack: 65, nerve: 55,
  strain: { current: 5 }, luck: 7, debts: 'Owes the chandler\nfor rope',
  stamina: { current: 4 },
  trades: { caulk: { value: 30, practised: true }, rig: { value: 45 } },
  tools: [{ id: 'a', tool: 'Adze', condition: 'sound', edge: 3 }, { id: 'b', tool: 'Mallet', condition: 'rusty' }],
  cargo: [{ id: 'c1', text: 'Tar', checked: true }, { id: 'c2', text: 'Oakum', checked: false }],
  story: 'Came down the coast in the autumn.\n\n**Not bold**',
};

function show(data: unknown = FILLED, props: Partial<Parameters<typeof PackageSheetView>[0]> = {}, definition?: SystemPackage) {
  const entry = entryOf(definition);
  return render(<PackageSheetView character={characterWith(data, entry.id)} entry={entry} {...props} />);
}

const titles = (root: ParentNode) => [...root.querySelectorAll('h3')].map((heading) => heading.textContent);
const labels = (root: ParentNode) => [...root.querySelectorAll('dt')].map((term) => term.textContent);
const section = (title: string) => screen.getByRole('region', { name: title });

/** The value shown under a field's label. */
function valueOf(label: string, root: HTMLElement = document.body): string {
  const term = [...root.querySelectorAll('dt')].find((each) => each.textContent === label);
  if (!term) throw new Error(`No field labelled ${label}`);
  const value = term.parentElement?.querySelector('dd');
  if (!value) throw new Error(`No value for ${label}`);
  return value.textContent ?? '';
}

/** The example package with `change` made to a copy of it. */
function changed(change: (definition: SystemPackage) => void): SystemPackage {
  const definition = examplePackage();
  change(definition);
  return definition;
}

function group(definition: SystemPackage, id: string): PackageGroupSection {
  const found = definition.sheet.sections.find((each) => each.id === id);
  if (found?.type !== 'group') throw new Error(`No group ${id}`);
  return found;
}

describe('the sheet of an installed game system', () => {
  it('shows every section and field with its label, in order, with each group\'s columns', () => {
    show();
    expect(screen.getByRole('heading', { level: 2, name: 'Wren Tallow' })).toBeInTheDocument();
    expect(screen.getByText('Brine & Bellows')).toBeInTheDocument();
    expect(titles(document.body)).toEqual(['Identity', 'Makings', 'Wear', 'Stamina', 'Trades', 'Tools', 'Cargo', 'Story so far', 'Weapons']);

    expect(labels(section('Identity'))).toEqual(['Name', 'Calling', 'Motto', 'Sailed through a great storm']);
    expect(labels(section('Makings'))).toEqual(['Grit', 'Knack', 'Nerve', 'Grit, hard going', 'Quickness', 'Haul', 'Tinker', 'Hammer', 'Extra dice', 'Heave']);
    expect(labels(section('Wear'))).toEqual(['Strain', 'How it shows', 'Luck', 'Debts']);

    const columns = (title: string) => section(title).querySelector('dl')?.className.split(/\s+/) ?? [];
    expect(columns('Identity')).toEqual(expect.arrayContaining(['grid-cols-1', 'sm:grid-cols-2']));
    expect(columns('Makings')).toEqual(expect.arrayContaining(['grid-cols-1', 'sm:grid-cols-3']));
    expect(columns('Wear')).toEqual(expect.arrayContaining(['grid-cols-1', 'sm:grid-cols-2']));
  });

  it('shows each kind of field\'s value', () => {
    show();
    expect(valueOf('Name')).toBe('Wren Tallow');
    expect(valueOf('Motto')).toBe('Read the water first.');
    expect(valueOf('Sailed through a great storm')).toBe('Yes');
    expect(valueOf('Grit')).toBe('41');
    expect(valueOf('Luck')).toBe('7');
    expect(valueOf('Debts')).toBe('Owes the chandler\nfor rope');
    expect(valueOf('Strain')).toContain('5 / 10');
  });

  it('shows a value a formula works out, and "—" where it comes to nothing', () => {
    const { rerender } = show();
    expect(valueOf('Grit, hard going')).toBe('20');
    expect(valueOf('Quickness')).toBe('6');
    expect(valueOf('Haul')).toBe('2');
    expect(valueOf('How it shows')).toBe('Tired');

    const entry = installedEntry(EXAMPLE_ID)!;
    rerender(<PackageSheetView character={characterWith({ ...FILLED, knack: undefined, strain: undefined })} entry={entry} />);
    expect(valueOf('Quickness')).toBe('—');
    // Strain with nothing written reads as 0, since it starts empty.
    expect(valueOf('How it shows')).toBe('Fresh');
    expect(valueOf('Knack')).toBe('—');
  });

  it('shows the label of the chosen option, and nothing for an id the select does not offer', () => {
    const { rerender } = show();
    expect(valueOf('Calling')).toBe('Pilot');

    const entry = installedEntry(EXAMPLE_ID)!;
    rerender(<PackageSheetView character={characterWith({ ...FILLED, calling: 'admiral' })} entry={entry} />);
    expect(valueOf('Calling')).toBe('');
    expect(screen.queryByText(/admiral/)).toBeNull();
  });

  it('shows a label holding markup as text', () => {
    const hostile = changed((definition) => {
      const identity = group(definition, 'identity');
      identity.title = '<i>Identity</i>';
      identity.fields[0].label = '<b>Name</b>';
      const calling = identity.fields[1];
      if (calling.type === 'select') calling.options[2].label = '<img src="x" onerror="alert(1)">';
      const trades = definition.sheet.sections.find((each) => each.type === 'table' && each.id === 'trades');
      if (trades?.type === 'table') {
        trades.columns[1].label = '<u>Value</u>';
        if (trades.fixedRows) trades.fixedRows[0].labels.trade = '<b>Caulk</b>';
      }
      definition.licence.notice = '<a href="https://example.com">Credits</a>';
    });
    const { container } = show(FILLED, {}, hostile);
    expect(screen.getByRole('heading', { name: '<i>Identity</i>' })).toBeInTheDocument();
    expect(valueOf('<b>Name</b>')).toBe('Wren Tallow');
    expect(valueOf('Calling')).toBe('<img src="x" onerror="alert(1)">');
    expect(screen.getByRole('columnheader', { name: '<u>Value</u>' })).toBeInTheDocument();
    expect(screen.getByRole('rowheader', { name: '<b>Caulk</b>' })).toBeInTheDocument();
    expect(screen.getByText('<a href="https://example.com">Credits</a>')).toBeInTheDocument();
    expect(container.querySelector('b, i, u, img, a, script')).toBeNull();
  });

  it('shows a long text as it was written, never as formatting', () => {
    show();
    const story = within(section('Story so far')).getByText(/Came down the coast/);
    expect(story.textContent).toBe('Came down the coast in the autumn.\n\n**Not bold**');
    expect(story.className).toContain('whitespace-pre-wrap');
    expect(section('Story so far').querySelector('strong, b')).toBeNull();
  });

  it('shows a resource\'s current value against its maximum, worked out where a formula gives it', () => {
    show();
    const stamina = section('Stamina');
    expect(within(stamina).getByText('4 / 9')).toBeInTheDocument();
    expect(stamina.querySelector<HTMLElement>('.rounded-full > div')?.style.width).toBe('44%');
    expect(section('Wear').querySelector<HTMLElement>('.rounded-full > div')?.style.width).toBe('50%');
  });

  it('shows a resource nothing is written in yet as it starts, full or empty, with its bar, in its formulas and in its rolls', () => {
    const definition = changed((pkg) => {
      group(pkg, 'wear').fields.push({ id: 'spent', label: 'Spent', type: 'computed', formula: 'stamina.maximum - stamina.current' });
      group(pkg, 'makings').fields.push({ id: 'push', label: 'Push', type: 'number', roll: { dice: '1d6 + {stamina.current}' } });
    });
    show({ grit: 40, nerve: 55, push: 1 }, { onRoll: vi.fn() }, definition);
    const stamina = section('Stamina');
    expect(within(stamina).getByText('9 / 9')).toBeInTheDocument();
    expect(stamina.querySelector<HTMLElement>('.rounded-full > div')?.style.width).toBe('100%');
    expect(valueOf('Strain')).toMatch(/^0 \/ 10/);
    expect(valueOf('Spent')).toBe('0');
    expect(screen.getByRole('button', { name: 'Roll Push' })).toBeInTheDocument();
  });

  it('shows a table\'s fixed rows with their labels, and the rows a player added', () => {
    show();
    const trades = section('Trades');
    expect(within(trades).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Trade', 'Value', 'Practised', 'Total']);
    expect(within(trades).getAllByRole('rowheader').map((cell) => cell.textContent)).toEqual(['Caulk', 'Rig', 'Haggle', 'Forecast', 'Swim']);
    const caulk = within(trades).getByRole('rowheader', { name: 'Caulk' }).closest('tr') as HTMLElement;
    expect(within(caulk).getByText('30')).toBeInTheDocument();
    expect(within(caulk).getByText('Yes')).toBeInTheDocument();

    const tools = section('Tools');
    expect(within(tools).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Tool', 'Condition', 'Edge']);
    const rows = within(tools).getAllByRole('row').slice(1);
    expect(rows.map((row) => [...row.querySelectorAll('td')].slice(0, 3).map((cell) => cell.textContent))).toEqual([
      ['Adze', 'Sound', '3'],
      ['Mallet', '', '—'],
    ]);
  });

  it('shows a list\'s entries, ticked where they are', () => {
    show();
    const cargo = section('Cargo');
    expect(within(cargo).getByText('Tar')).toBeInTheDocument();
    expect(within(cargo).getByText('Oakum')).toBeInTheDocument();
    expect(cargo.querySelectorAll('svg.lucide-circle-check-big, svg.lucide-check-circle-2, svg.lucide-circle-check').length).toBe(1);
  });

  it('says a list with nothing in it has nothing listed, and nothing about editing', () => {
    show({ ...FILLED, cargo: [] });
    expect(within(section('Cargo')).getByText('Nothing listed yet.')).toBeInTheDocument();
    expect(screen.queryByText(/Switch to edit mode/)).toBeNull();
    // The Flexible sheet's list keeps its own words.
    render(<ListDisplay section={{ id: 'kit', title: 'Kit', type: 'list', items: [] }} called="Kit" />);
    expect(screen.getByText('No items in this list. Switch to edit mode to add items.')).toBeInTheDocument();
  });

  it('shows the package\'s licence as its footer', () => {
    show();
    const footer = screen.getByText(/AGPL-3\.0/).closest('footer') as HTMLElement;
    expect(footer).not.toBeNull();
    expect(within(footer).getByText(/Brine & Bellows is an invented game/)).toBeInTheDocument();
  });

  it('offers Edit to a reader who may edit', async () => {
    const onEdit = vi.fn();
    const { unmount } = show(FILLED, { onEdit });
    await userEvent.click(screen.getByRole('button', { name: 'Edit' }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    unmount();
    show();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
  });

  it('draws a sheet that holds values of the wrong kind, or none, with nothing in their place', () => {
    const odd = { name: 7, calling: ['pilot'], grit: 'lots', veteran: 'yes', strain: 5, stamina: [], trades: [], tools: 'none', cargo: {}, story: 12 };
    const { unmount } = show(odd);
    expect(valueOf('Grit')).toBe('—');
    expect(valueOf('Grit, hard going')).toBe('—');
    expect(valueOf('Calling')).toBe('');
    expect(valueOf('Sailed through a great storm')).toBe('No');
    expect(titles(document.body)).toEqual(['Identity', 'Makings', 'Wear', 'Stamina', 'Trades', 'Tools', 'Cargo', 'Story so far', 'Weapons']);
    unmount();
    for (const data of [null, [], 'sheet', 42]) {
      const { unmount: again } = show(data);
      expect(valueOf('Grit')).toBe('—');
      again();
    }
  });
});

describe('the rolls of an installed game system\'s sheet', () => {
  it('roll their dice, with each placeholder filled from the sheet, named by the roll\'s label with its target after it', async () => {
    const onRoll = vi.fn();
    show(FILLED, { onRoll });
    await userEvent.click(screen.getByRole('button', { name: 'Roll Grit' }));
    await userEvent.click(screen.getByRole('button', { name: 'Roll Hard going' }));
    await userEvent.click(screen.getByRole('button', { name: 'Roll Haul' }));
    await userEvent.click(screen.getByRole('button', { name: 'Roll Caulk' }));
    await userEvent.click(screen.getByRole('button', { name: 'Roll Adze' }));
    expect(onRoll.mock.calls).toEqual([
      ['1d100', 'Grit - target: 41'],
      // Half of grit 41, rounded down.
      ['1d100', 'Hard going - target: 20'],
      ['1d6 + 2', 'Haul'],
      ['1d100', 'Caulk - target: 30'],
      ['1d6 + 3', 'Adze'],
    ]);
  });

  it('roll a roll that takes its dice from the sheet as written in any Roll mode, and a d20 roll in the mode', async () => {
    const onRoll = vi.fn();
    show({ ...FILLED, pool: 1, aim: 1 }, { onRoll, rollMode: 'advantage' }, changed((definition) => {
      definition.dice = { ...definition.dice, advantage: true };
      group(definition, 'makings').fields.push(
        { id: 'pool', label: 'Pool', type: 'number', min: 0, max: 10, roll: { dice: '{pool}d20 + 3' } },
        { id: 'aim', label: 'Aim', type: 'number', roll: { dice: '1d20 + 3' } },
      );
    }));
    await userEvent.click(screen.getByRole('button', { name: 'Roll Pool' }));
    await userEvent.click(screen.getByRole('button', { name: 'Roll Aim' }));
    expect(onRoll.mock.calls).toEqual([['1d20 + 3', 'Pool'], ['2d20kh1 + 3', 'Aim (Advantage)']]);
  });

  it('roll a roll that counts successes as written in any Roll mode, a d20 beside the count included', async () => {
    for (const rollMode of ['advantage', 'disadvantage'] as const) {
      const onRoll = vi.fn();
      const { unmount } = show({ ...FILLED, hammer: 4, aim: 1 }, { onRoll, rollMode }, changed((definition) => {
        definition.dice = { ...definition.dice, advantage: true };
        // The example's Hammer counts successes as Mend.
        group(definition, 'makings').fields.push({ id: 'aim', label: 'Aim', type: 'number', roll: { dice: '1d20 + 6d6=2,4,6x2' } });
      }));
      await userEvent.click(screen.getByRole('button', { name: 'Roll Mend' }));
      await userEvent.click(screen.getByRole('button', { name: 'Roll Aim' }));
      expect(onRoll.mock.calls).toEqual([['4d6>=5', 'Mend'], ['1d20 + 6d6=2,4,6x2', 'Aim']]);
      unmount();
    }
  });

  it('roll a pool\'s zeroPool from its button where the sheet leaves it no dice, under the roll\'s own name', async () => {
    const onRoll = vi.fn();
    show({ ...FILLED, pool: 0, deep: 2 }, { onRoll, rollMode: 'advantage' }, changed((definition) => {
      definition.dice = { ...definition.dice, advantage: true };
      group(definition, 'makings').fields.push(
        { id: 'pool', label: 'Pool', type: 'number', min: 0, max: 10, roll: { dice: '{pool}d6kh1', zeroPool: '2d6kl1' } },
        { id: 'deep', label: 'Deep', type: 'number', min: 0, max: 10, roll: { dice: '{deep}d6kh1', zeroPool: '2d6kl1' } },
      );
    }));
    await userEvent.click(screen.getByRole('button', { name: 'Roll Pool' }));
    await userEvent.click(screen.getByRole('button', { name: 'Roll Deep' }));
    expect(onRoll.mock.calls).toEqual([['2d6kl1', 'Pool'], ['2d6kh1', 'Deep']]);
  });

  it('name a roll whose target comes to no number without one', async () => {
    const onRoll = vi.fn();
    show({ ...FILLED, nerve: undefined }, { onRoll });
    // Nothing is written in Haggle's row, nor in Nerve.
    await userEvent.click(screen.getByRole('button', { name: 'Roll Haggle' }));
    await userEvent.click(screen.getByRole('button', { name: 'Roll Nerve' }));
    expect(onRoll.mock.calls).toEqual([['1d100', 'Haggle'], ['1d100', 'Nerve']]);
  });

  it('write a target as the sheet writes a number', async () => {
    const onRoll = vi.fn();
    show(FILLED, { onRoll }, changed((definition) => {
      const grit = group(definition, 'makings').fields[0];
      if (grit.type === 'number' && grit.roll) grit.roll.target = 'grit / 3';
    }));
    await userEvent.click(screen.getByRole('button', { name: 'Roll Grit' }));
    expect(onRoll).toHaveBeenCalledWith('1d100', 'Grit - target: 13.67');
  });

  it('offer no roll whose placeholder the sheet has no whole number for', () => {
    show({ ...FILLED, grit: undefined }, { onRoll: vi.fn() });
    expect(screen.queryByRole('button', { name: 'Roll Haul' })).toBeNull();
    // A placeholder for a column the row leaves empty.
    expect(screen.queryByRole('button', { name: 'Roll Mallet' })).toBeNull();
    // A roll with no placeholder still rolls.
    expect(screen.getByRole('button', { name: 'Roll Grit' })).toBeInTheDocument();
  });

  it('offer no roll whose dice, once filled, the dice roller would refuse', () => {
    show({ ...FILLED, tools: [{ id: 'a', tool: 'Adze', edge: 20 }] }, { onRoll: vi.fn() }, changed((definition) => {
      const tools = definition.sheet.sections.find((each) => each.id === 'tools');
      if (tools?.type === 'table') tools.rowRoll = { dice: '1d6 * {edge} * {edge} * {edge} * {edge} * {edge} * {edge} * {edge}' };
    }));
    expect(screen.queryByRole('button', { name: 'Roll Adze' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Roll Caulk' })).toBeInTheDocument();
  });

  it('name a row\'s roll by its label and the row', async () => {
    const onRoll = vi.fn();
    show(FILLED, { onRoll }, changed((definition) => {
      const tools = definition.sheet.sections.find((each) => each.id === 'tools');
      if (tools?.type === 'table') tools.rowRoll = { dice: '1d6 + {edge}', label: 'Strike' };
    }));
    await userEvent.click(screen.getByRole('button', { name: 'Roll Strike: Adze' }));
    expect(onRoll).toHaveBeenCalledWith('1d6 + 3', 'Strike: Adze');
  });

  it('are named within what the dice log takes with room for a roll mode, a row\'s and a field\'s alike, and keep the target whole', async () => {
    const onRoll = vi.fn();
    const longRow = 'Adze '.repeat(200).trim();
    show({ ...FILLED, tools: [{ id: 'a', tool: longRow, edge: 3 }] }, { onRoll }, changed((definition) => {
      const tools = definition.sheet.sections.find((each) => each.id === 'tools');
      if (tools?.type === 'table') tools.rowRoll = { dice: '1d6 + {edge}', label: 'S'.repeat(200) };
      const grit = group(definition, 'makings').fields[0];
      if (grit.type === 'number' && grit.roll) grit.roll.label = 'G'.repeat(400);
    }));
    await userEvent.click(screen.getByRole('button', { name: /^Roll S+: Adze/ }));
    await userEvent.click(screen.getByRole('button', { name: /^Roll G+/ }));
    const [[, rowPurpose], [, fieldPurpose]] = onRoll.mock.calls;
    // The longest a roll mode adds is " (Disadvantage)".
    const room = MAX_ROLL_PURPOSE_LENGTH - ' (Disadvantage)'.length;
    expect(rowPurpose).toHaveLength(room);
    expect(rowPurpose).toBe(`${'S'.repeat(200)}: ${longRow}`.slice(0, room - 1) + '…');
    expect(fieldPurpose).toHaveLength(room);
    expect(fieldPurpose).toBe(`${'G'.repeat(room - ' - target: 41'.length - 1)}… - target: 41`);
  });

  it('are offered only where the sheet rolls, and carry the mark the roll\'s pulse looks for', () => {
    const { unmount } = show();
    expect(screen.queryByRole('button', { name: /^Roll / })).toBeNull();
    unmount();
    show(FILLED, { onRoll: vi.fn() });
    const roll = screen.getByRole('button', { name: 'Roll Grit' });
    expect(roll).toHaveAttribute('data-sheet-roll');
    // No right-click menu of roll modes: it would read the roll's name, the
    // package's text, from an attribute. The window's Roll mode applies instead.
    expect(roll).not.toHaveAttribute('data-roll');
  });

  it('put nothing of the package in an attribute but the button\'s name', () => {
    show(FILLED, { onRoll: vi.fn() });
    for (const button of screen.getAllByRole('button', { name: /^Roll / })) {
      const others = [...button.attributes].filter((attribute) => attribute.name !== 'aria-label');
      for (const attribute of others) expect(attribute.value).not.toMatch(/Grit|Hard going|Haul|Caulk|Adze| - target/);
    }
  });

  // A roll's name carries its part's numbers, and the dice log goes to the
  // whole table, so a roll of a part for the GM alone is a secret roll.
  it('roll a part for the GM alone as a secret roll, a field\'s and a table row\'s, and any other part as before', async () => {
    const onRoll = vi.fn();
    show({ ...FILLED, secret: 12 }, { onRoll, readerIsGm: true }, changed((definition) => {
      group(definition, 'makings').fields.push({ id: 'secret', label: 'Secret', type: 'number', gmOnly: true, roll: { dice: '1d100', target: 'secret' } });
      const tools = definition.sheet.sections.find((each) => each.id === 'tools');
      if (tools?.type === 'table') tools.gmOnly = true;
    }));
    await userEvent.click(screen.getByRole('button', { name: 'Roll Secret' }));
    await userEvent.click(screen.getByRole('button', { name: 'Roll Adze' }));
    await userEvent.click(screen.getByRole('button', { name: 'Roll Grit' }));
    expect(onRoll.mock.calls).toEqual([
      ['1d100', 'Secret - target: 12', true],
      ['1d6 + 3', 'Adze', true],
      ['1d100', 'Grit - target: 41'],
    ]);
  });

  it('roll a pool of a part for the GM alone as a secret roll, its dice and its zeroPool, a field\'s and a table row\'s', async () => {
    const onRoll = vi.fn();
    const tools = [{ id: 'a', tool: 'Adze', edge: 2 }, { id: 'b', tool: 'Mallet', edge: 0 }];
    show({ ...FILLED, deep: 2, shallow: 0, tools }, { onRoll, readerIsGm: true, rollMode: 'advantage' }, changed((definition) => {
      definition.dice = { ...definition.dice, advantage: true };
      group(definition, 'makings').fields.push(
        { id: 'deep', label: 'Deep', type: 'number', min: 0, max: 10, gmOnly: true, roll: { dice: '{deep}d6kh1', zeroPool: '2d6kl1' } },
        { id: 'shallow', label: 'Shallow', type: 'number', min: 0, max: 10, gmOnly: true, roll: { dice: '{shallow}d6kh1', zeroPool: '2d6kl1' } },
      );
      const table = definition.sheet.sections.find((each) => each.id === 'tools');
      if (table?.type === 'table') {
        table.gmOnly = true;
        table.rowRoll = { dice: '{edge}d6kh1', zeroPool: '2d6kl1' };
      }
    }));
    await userEvent.click(screen.getByRole('button', { name: 'Roll Deep' }));
    await userEvent.click(screen.getByRole('button', { name: 'Roll Shallow' }));
    await userEvent.click(screen.getByRole('button', { name: 'Roll Adze' }));
    await userEvent.click(screen.getByRole('button', { name: 'Roll Mallet' }));
    expect(onRoll.mock.calls).toEqual([
      ['2d6kh1', 'Deep', true],
      ['2d6kl1', 'Shallow', true],
      ['2d6kh1', 'Adze', true],
      ['2d6kl1', 'Mallet', true],
    ]);
  });
});

describe('the parts of an installed game system\'s sheet for the GM alone', () => {
  it('show a GM-only section, headed GM only, when the server sent it, and not otherwise', () => {
    const { unmount } = show({ ...FILLED, gm_notes: 'Owes the harbourmaster' });
    const notes = section("GM's notes");
    expect(within(notes).getByText('GM only')).toBeInTheDocument();
    expect(within(notes).getByText('Owes the harbourmaster')).toBeInTheDocument();
    unmount();

    show(FILLED);
    expect(screen.queryByRole('region', { name: "GM's notes" })).toBeNull();
    expect(screen.queryByText('GM only')).toBeNull();
  });

  it('show a GM-only field when the server sent it, and a GM-only worked-out value with it', () => {
    const withSecrets = changed((definition) => {
      const secret: PackageField = { id: 'secret', label: 'Secret debt', type: 'number', gmOnly: true };
      const half: PackageField = { id: 'secret_half', label: 'Half the secret', type: 'computed', formula: 'floor(secret / 2)', gmOnly: true };
      group(definition, 'wear').fields.push(secret, half);
    });
    const { unmount } = show({ ...FILLED, secret: 8 }, {}, withSecrets);
    expect(valueOf('Secret debt')).toBe('8');
    expect(valueOf('Half the secret')).toBe('4');
    expect(within(section('Wear')).getAllByText('GM only')).toHaveLength(2);
    unmount();

    clearInstalledSystems();
    show(FILLED, {}, withSecrets);
    expect(labels(section('Wear'))).toEqual(['Strain', 'How it shows', 'Luck', 'Debts']);
    expect(screen.queryByText('GM only')).toBeNull();
  });

  it('show the campaign\'s GM every part for the GM alone, the ones nothing is written in yet too', () => {
    const withSecrets = changed((definition) => {
      const secret: PackageField = { id: 'secret', label: 'Secret debt', type: 'number', gmOnly: true };
      const half: PackageField = { id: 'secret_half', label: 'Half the secret', type: 'computed', formula: 'floor(secret / 2)', gmOnly: true };
      group(definition, 'wear').fields.push(secret, half);
    });
    // A character a player made: the server sends its GM the sheet as stored, with nothing for the GM in it.
    show(FILLED, { readerIsGm: true }, withSecrets);
    const notes = section("GM's notes");
    expect(within(notes).getByText('GM only')).toBeInTheDocument();
    expect(within(notes).getByText('Nothing written yet.')).toBeInTheDocument();
    expect(labels(section('Wear'))).toEqual(['Strain', 'How it shows', 'Luck', 'Debts', 'Secret debt', 'Half the secret']);
    expect(valueOf('Secret debt')).toBe('—');
    expect(valueOf('Half the secret')).toBe('—');
  });

  it('show a GM-only worked-out value to the campaign\'s GM where it is the package\'s only part for the GM alone', () => {
    const onlyComputed = changed((definition) => {
      definition.sheet.sections = definition.sheet.sections.filter((each) => each.id !== 'gm_notes');
      group(definition, 'makings').fields.push({ id: 'grit_odds', label: 'Grit, as the GM reads it', type: 'computed', formula: 'grit * 2', gmOnly: true });
    });
    const { unmount } = show(FILLED, { readerIsGm: true }, onlyComputed);
    expect(valueOf('Grit, as the GM reads it')).toBe('82');
    expect(within(section('Makings')).getByText('GM only')).toBeInTheDocument();
    unmount();

    // Anyone else, or a host that does not say: the value is drawn for no one the server's data does not show is the GM.
    show(FILLED, {}, onlyComputed);
    expect(labels(section('Makings'))).toEqual(['Grit', 'Knack', 'Nerve', 'Grit, hard going', 'Quickness', 'Haul', 'Tinker', 'Hammer', 'Extra dice', 'Heave']);
    expect(screen.queryByText('GM only')).toBeNull();
  });

  it('draw for a reader who is not the GM only what the server sent', () => {
    show({ ...FILLED, gm_notes: 'Owes the harbourmaster' }, { readerIsGm: false });
    expect(within(section("GM's notes")).getByText('Owes the harbourmaster')).toBeInTheDocument();
  });
});

describe('the layout of an installed game system\'s sheet', () => {
  it('is one column under 640 px, whatever each group asks for', () => {
    const everyCount = changed((definition) => {
      group(definition, 'identity').columns = 4;
      group(definition, 'makings').columns = 1;
      delete group(definition, 'wear').columns;
    });
    const { container } = show(FILLED, { onRoll: vi.fn() }, everyCount);
    const grids = [...container.querySelectorAll('[class*="grid-cols-"]')];
    expect(grids.length).toBeGreaterThanOrEqual(3);
    for (const grid of grids) {
      const phone = grid.className.split(/\s+/).filter((cls) => /^grid-cols-/.test(cls));
      expect(phone).toEqual(['grid-cols-1']);
    }
    expect(section('Identity').querySelector('dl')?.className.split(/\s+/)).toEqual(expect.arrayContaining(['sm:grid-cols-2', 'lg:grid-cols-4']));
    // A table wider than the phone scrolls inside its own box, and the page does not.
    for (const table of container.querySelectorAll('table')) {
      expect(table.parentElement?.className.split(/\s+/)).toContain('overflow-x-auto');
    }
  });

  // The render is held to 3 seconds, measured around it alone. It takes
  // about 0.2 s here, and CI runs these tests with coverage at about 2.7
  // times the time they take on a developer's machine. The test's own
  // timeout is the one the Flexible editor's tests give 1,000 rows.
  const RENDER_BOUND_MS = 3_000;
  it('draws 1,000 fields within the time bound', { timeout: 20_000 }, () => {
    const definition = examplePackage();
    definition.id = 'many-fields';
    const kinds = (index: number): PackageField => {
      const id = `f${index}`;
      switch (index % 5) {
        case 0: return { id, label: `Number ${index}`, type: 'number', min: 0, max: 99, roll: { dice: `1d20 + {${id}}` } };
        case 1: return { id, label: `Worked out ${index}`, type: 'computed', formula: `f${index - 1} * 2` };
        case 2: return { id, label: `Text ${index}`, type: 'text' };
        case 3: return { id, label: `Choice ${index}`, type: 'select', options: [{ id: 'one', label: 'One' }, { id: 'two', label: 'Two' }] };
        default: return { id, label: `Tick ${index}`, type: 'boolean' };
      }
    };
    definition.sheet = {
      nameField: 'f2',
      sections: Array.from({ length: 10 }, (_, at): PackageGroupSection => ({
        id: `g${at}`, title: `Group ${at}`, type: 'group', columns: 3,
        fields: Array.from({ length: 100 }, (_, index) => kinds(at * 100 + index)),
      })),
    };
    definition.table = {};
    definition.presets = [];
    const data = Object.fromEntries(Array.from({ length: 1000 }, (_, index) => [`f${index}`, index % 5 === 0 ? index % 100 : index % 5 === 3 ? 'two' : 'x']));
    const entry = entryOf(definition);
    const started = performance.now();
    const { container } = render(<PackageSheetView character={characterWith(data, entry.id)} entry={entry} onRoll={vi.fn()} />);
    const took = performance.now() - started;
    expect(took).toBeLessThan(RENDER_BOUND_MS);
    expect(container.querySelectorAll('dt')).toHaveLength(1000);
    expect(valueOf('Worked out 101')).toBe('0');
    expect(valueOf('Worked out 996')).toBe('190');
  });
});

describe('an entry whose definition is not held', () => {
  it('draws the character\'s name and says the sheet is not loaded', () => {
    holdListedSystems([exampleRow()]);
    const entry = installedEntry(EXAMPLE_ID)!;
    expect(entry.definition).toBeNull();
    render(<PackageSheetView character={characterWith(FILLED)} entry={entry} />);
    expect(screen.getByRole('heading', { level: 2, name: 'Wren Tallow' })).toBeInTheDocument();
    expect(screen.getByText('This game system\'s sheet has not loaded yet.')).toBeInTheDocument();
    expect(screen.queryAllByRole('region')).toEqual([]);
  });
});
