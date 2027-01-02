/**
 * The stat block a creature is shown in, by the game system it is read as:
 * the one its label names where the page holds it, the campaign's
 * otherwise.
 *
 * - A creature of an installed package with a `creatures` block shows that
 *   block's sections, its hit points under the package's name for them, the
 *   lists the package names under its titles, and its notes; never the AC,
 *   speed, rating or six scores every stat block keeps, which hold neutral
 *   values for it. Its roll buttons roll where the host has a table.
 * - Its values may be from before the package was last updated: one out of
 *   its part's bounds reads as none, and nothing throws.
 * - A stat block naming a package the page does not hold fetches its
 *   definition, and shows a notice, its lists and its notes while it loads
 *   or where it cannot be had, and none of the envelope's numbers.
 * - A 5E creature keeps its 5E stat block in a campaign of another system,
 *   and an unlabelled one in a package campaign, made before the package had
 *   creatures, is shown plain, as in a campaign with no system.
 */

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import type { ReactElement, ReactNode } from 'react';
import { act, fireEvent, render as renderBare, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import StatBlockViewer from '../StatBlockViewer';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import type { NpcStatBlock } from '@/types';
import type { SystemPackage } from '@/utils/rules/packageDefinition';
import { buildNpcRolls } from '@/utils/npcRolls';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gm', platformRole: 'USER' }, authenticated: true }) }));

// The server's answer for a package's definition: by default, none for this user.
const definitionReply = vi.hoisted(() => ({ fetch: (_id: string): Promise<unknown> => Promise.reject({ response: { status: 404 } }) }));
vi.mock('@/services/api', () => {
  const client = { getGameSystemDefinition: (id: string) => definitionReply.fetch(id), listGameSystems: () => Promise.resolve([]) };
  return { api: client, default: client };
});

/** The query cache a page under the campaign page has, new for each test. */
let queries = new QueryClient();
function Providers({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queries}>{children}</QueryClientProvider>;
}
const render = (node: ReactElement) => renderBare(node, { wrapper: Providers });

beforeEach(() => {
  queries = new QueryClient();
  definitionReply.fetch = () => Promise.reject({ response: { status: 404 } });
});

const NEUTRAL = { ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } };

const crab = (values: unknown, extra: Partial<NpcStatBlock> = {}): NpcStatBlock => ({
  ...NEUTRAL,
  gameSystem: EXAMPLE_ID,
  hpMax: 10,
  values: values as Record<string, unknown>,
  traits: [{ name: 'Sidestep', description: 'Moves sideways through the shallows.' }],
  actions: [{ name: 'Pinch', description: 'A claw closes on a hand.' }],
  reactions: [{ name: 'Burrow', description: 'Not a list this game uses.' }],
  notes: 'Lives under the north pier.',
  ...extra,
});

const FILLED = { grit: 60, knack: 45, nerve: 50, knacks: [{ id: 'a', knack_name: 'Climb', value: 70 }] };

function hold(): void {
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage())).toBe(true);
}

afterEach(() => clearInstalledSystems());

describe("a package creature's stat block", () => {
  it("shows its sections, its hit points by the package's name, its lists under the package's titles and its notes", () => {
    hold();
    const { container } = render(<StatBlockViewer statBlock={crab(FILLED)} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} />);
    const text = container.textContent ?? '';
    expect(screen.getByRole('region', { name: 'Makings' })).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Knacks' })).toBeTruthy();
    expect(screen.getByText('Grit')).toBeTruthy();
    expect(screen.getByText('60')).toBeTruthy();
    // Quickness, floor(knack / 10).
    expect(screen.getByText('Quickness')).toBeTruthy();
    expect(screen.getByText('4')).toBeTruthy();
    expect(screen.getByText('Climb')).toBeTruthy();
    // floor((grit + nerve) / 10) is 11, worked out over the stored 10.
    expect(text).toContain('Stamina 11');
    expect(screen.getByRole('region', { name: 'Habits' }).textContent).toContain('Sidestep');
    expect(screen.getByRole('region', { name: 'Attacks' }).textContent).toContain('Pinch');
    // A list the package does not name is shown all the same, under its plain title, where it holds entries.
    expect(screen.getByRole('region', { name: 'Reactions' }).textContent).toContain('Burrow');
    expect(screen.queryByRole('region', { name: 'Bonus Actions' })).toBeNull();
    expect(text).toContain('Lives under the north pier.');
  });

  it('shows the traits an update wrote values into where the package names no lists', () => {
    const definition = examplePackage();
    if (definition.creatures) delete definition.creatures.texts;
    holdListedSystems([exampleRow()]);
    expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
    const overflow = { name: 'Values (part 2)', description: 'Knacks, Climb rigging: Value 75' };
    render(<StatBlockViewer statBlock={crab(FILLED, { traits: [overflow], actions: [] })} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} />);
    const traits = screen.getByRole('region', { name: 'Traits' });
    expect(traits.textContent).toContain('Values (part 2)');
    expect(traits.textContent).toContain('Knacks, Climb rigging: Value 75');
    expect(screen.queryByRole('region', { name: 'Actions' })).toBeNull();
  });

  it('shows none of the envelope: no AC, speed, rating or six scores', () => {
    hold();
    const { container } = render(<StatBlockViewer statBlock={crab(FILLED, { challengeRating: '1' })} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} />);
    const text = container.textContent ?? '';
    for (const word of ['AC', 'Speed', 'CR', 'STR', 'DEX', 'CHA']) expect(text).not.toMatch(new RegExp(`\\b${word}\\b`));
    expect(screen.queryByText('10')).toBeNull();
  });

  it("gives its rolls buttons where the host can roll, with the target in the roll's name", () => {
    hold();
    const onRoll = vi.fn();
    render(<StatBlockViewer statBlock={crab(FILLED)} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} onRoll={onRoll} />);
    fireEvent.click(screen.getByRole('button', { name: 'Roll Grit' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d100', 'Grit - target: 60');
    fireEvent.click(screen.getByRole('button', { name: 'Roll Climb' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d100', 'Climb - target: 70');
  });

  it('has no roll buttons where the host has no table', () => {
    hold();
    render(<StatBlockViewer statBlock={crab(FILLED)} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} />);
    expect(screen.queryByRole('button', { name: /^Roll / })).toBeNull();
  });

  it("reads a value out of its part's bounds, or of the wrong kind, as none, and never throws", () => {
    hold();
    const odd = { grit: 400, knack: 'lots', nerve: { deep: true }, knacks: [{ id: 'a', knack_name: 7, value: -5 }, 'not a row', null] };
    const { container } = render(<StatBlockViewer statBlock={crab(odd)} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} onRoll={vi.fn()} />);
    // Grit 400 is past its 300: Stamina comes to nothing, and the stored maximum is shown.
    expect(container.textContent).toContain('Stamina 10');
    expect(screen.getByRole('button', { name: 'Roll Grit' })).toBeTruthy();
    for (const values of [undefined, null, 7, 'grit', [1, 2], { knacks: 'many' }]) {
      expect(() => render(<StatBlockViewer statBlock={crab(values)} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} onRoll={vi.fn()} />)).not.toThrow();
    }
  });
});

describe('a stat block naming a package the page does not hold', () => {
  it('shows its list titles and its notes at 12 px or larger, so a phone can read them', () => {
    hold();
    const { container } = render(<StatBlockViewer statBlock={crab(FILLED)} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} />);
    expect(screen.getByRole('region', { name: 'Habits' })).toBeInTheDocument();
    const small = [...container.querySelectorAll('*')].filter((element) => /(^|\s)text-\[(\d|1[01])px\](\s|$)/.test(element.getAttribute('class') ?? ''));
    expect(small.map((element) => element.textContent)).toEqual([]);
    expect(screen.getByText('Lives under the north pier.').className).toContain('text-xs');
  });

  it('shows a notice, its lists and its notes, and none of the envelope as numbers, where the definition cannot be had', async () => {
    const { container } = render(<StatBlockViewer statBlock={crab(FILLED)} tokenName="Dock Crab" gameSystem="FIFTH_EDITION" />);
    expect(await screen.findByText(
      `This creature was made for ${EXAMPLE_ID}, which is not available here. Its numbers are kept, and show again once that game system is available.`,
    )).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Traits' }).textContent).toContain('Sidestep');
    expect(screen.getByRole('region', { name: 'Reactions' }).textContent).toContain('Burrow');
    expect(container.textContent).toContain('Lives under the north pier.');
    expect(container.textContent).not.toMatch(/\d/);
  });

  it('says it is loading the game system while the definition is fetched, then shows the creature', async () => {
    let arrive: (reply: unknown) => void = () => undefined;
    definitionReply.fetch = () => new Promise((resolve) => { arrive = resolve; });
    holdListedSystems([exampleRow()]);
    const { container } = render(<StatBlockViewer statBlock={crab(FILLED)} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} />);
    expect(screen.getByRole('status').textContent).toBe('Loading game system…');
    expect(container.textContent).not.toMatch(/\d/);
    await act(async () => { arrive({ id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: examplePackage() }); });
    expect(await screen.findByRole('region', { name: 'Makings' })).toBeTruthy();
  });

  it('says the game system is not available when the fetch fails, and shows the creature once Try again fetches it', async () => {
    definitionReply.fetch = () => Promise.reject({ response: { status: 500 } });
    queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    holdListedSystems([exampleRow()]);
    render(<StatBlockViewer statBlock={crab(FILLED)} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} />);
    expect(await screen.findByText(/which is not available here/)).toBeTruthy();
    definitionReply.fetch = (id) => Promise.resolve({ id, checksum: EXAMPLE_CHECKSUM, definition: examplePackage() });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Try again/ })); });
    expect(await screen.findByRole('region', { name: 'Makings' })).toBeTruthy();
  });

  it("fetches the definition of a listed package that is not the campaign's, and shows the creature", async () => {
    definitionReply.fetch = (id) => Promise.resolve({ id, checksum: EXAMPLE_CHECKSUM, definition: examplePackage() });
    holdListedSystems([exampleRow()]);
    render(<StatBlockViewer statBlock={crab(FILLED)} tokenName="Dock Crab" gameSystem="HORROR_D100" />);
    expect(await screen.findByRole('region', { name: 'Makings' })).toBeTruthy();
    expect(screen.queryByText('Loading game system…')).toBeNull();
  });
});

describe('a stat block labelled with another system', () => {
  const fifth: NpcStatBlock = {
    ac: 13, speed: '30 ft.', hpMax: 11, challengeRating: '1/2', gameSystem: 'FIFTH_EDITION',
    abilities: { str: 10, dex: 14, con: 12, int: 6, wis: 10, cha: 6 },
  };

  it.each([
    ['a Horror d100 campaign', 'HORROR_D100'],
    ['a Fantasy d20 campaign', 'FANTASY_D20'],
    ['a campaign with no system', null],
  ])('shows a 5E creature as 5E in %s', (_case, campaignSystem) => {
    const { container: inCampaign } = render(<StatBlockViewer statBlock={fifth} tokenName="Reed Lurker" gameSystem={campaignSystem} />);
    const { container: inFifth } = render(<StatBlockViewer statBlock={fifth} tokenName="Reed Lurker" gameSystem="FIFTH_EDITION" />);
    expect(inCampaign.innerHTML).toBe(inFifth.innerHTML);
  });

  it("shows a 5E creature as 5E in a package's campaign", () => {
    hold();
    const { container: inCampaign } = render(<StatBlockViewer statBlock={fifth} tokenName="Reed Lurker" gameSystem={EXAMPLE_ID} />);
    const { container: inFifth } = render(<StatBlockViewer statBlock={fifth} tokenName="Reed Lurker" gameSystem="FIFTH_EDITION" />);
    expect(inCampaign.innerHTML).toBe(inFifth.innerHTML);
    expect(screen.queryByRole('region', { name: 'Makings' })).toBeNull();
  });

  it("shows an unlabelled stat block in a package campaign plain, as a campaign with no system does, never as the package's creature", () => {
    hold();
    const unlabelled: NpcStatBlock = { ...fifth, gameSystem: undefined };
    const { container: inPackage } = render(<StatBlockViewer statBlock={unlabelled} tokenName="Reed Lurker" gameSystem={EXAMPLE_ID} />);
    const { container: inNone } = render(<StatBlockViewer statBlock={unlabelled} tokenName="Reed Lurker" gameSystem={null} />);
    expect(inPackage.innerHTML).toBe(inNone.innerHTML);
    expect(inPackage.textContent).toContain('AC');
    expect(screen.queryByRole('region', { name: 'Makings' })).toBeNull();
  });

  it('shows an unlabelled stat block as the campaign\'s system does', () => {
    const { container: unlabelled } = render(<StatBlockViewer statBlock={{ ...fifth, gameSystem: undefined }} tokenName="Reed Lurker" gameSystem="HORROR_D100" />);
    const { container: horror } = render(<StatBlockViewer statBlock={{ ...fifth, gameSystem: 'HORROR_D100' }} tokenName="Reed Lurker" gameSystem="HORROR_D100" />);
    expect(unlabelled.innerHTML).toBe(horror.innerHTML);
  });
});

describe('a creature\'s table with a worked-out column', () => {
  /** The example with a Best worked out in each row of its creatures' Knacks, which the row's roll adds. */
  function holdWorked(): void {
    const definition: SystemPackage = examplePackage();
    const knacks = definition.creatures?.sections.find((each) => each.id === 'knacks');
    if (knacks?.type !== 'table') throw new Error('No knacks');
    knacks.columns.push({ id: 'best', label: 'Best', type: 'computed', formula: 'value + floor(grit / 10)' });
    knacks.rowRoll = { dice: '1d20 + {best}' };
    holdListedSystems([exampleRow()]);
    expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
  }

  it('shows each row\'s value, a dash where the row gives none, and rolls the row with it', () => {
    holdWorked();
    const onRoll = vi.fn();
    const values = { ...FILLED, knacks: [{ id: 'a', knack_name: 'Climb', value: 70 }, { id: 'b', knack_name: 'Swim' }] };
    render(<StatBlockViewer statBlock={crab(values)} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} onRoll={onRoll} />);
    const knacks = screen.getByRole('region', { name: 'Knacks' });
    const best = [...knacks.querySelectorAll('tbody tr')].map((row) => row.children[2]?.textContent);
    expect(best).toEqual(['76', '—']);
    fireEvent.click(screen.getByRole('button', { name: 'Roll Climb' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d20 + 76', 'Climb');
    expect(screen.queryByRole('button', { name: 'Roll Swim' })).toBeNull();
  });

  it('lists the row\'s roll with it in the creature\'s roll list', () => {
    holdWorked();
    const rolls = buildNpcRolls(crab(FILLED), EXAMPLE_ID);
    expect(rolls.groups?.find((group) => group.title === 'Knacks')?.rolls.map((roll) => [roll.label, roll.expression])).toEqual([['Climb (1d20 + 76)', '1d20 + 76']]);
  });
});

describe('a creature\'s table with several rolls on a row', () => {
  /** The example with an attack and a count of successes on each row of its creatures' Knacks. */
  function holdRolls(): void {
    const definition: SystemPackage = examplePackage();
    const knacks = definition.creatures?.sections.find((each) => each.id === 'knacks');
    if (knacks?.type !== 'table') throw new Error('No knacks');
    delete knacks.rowRoll;
    knacks.rowRolls = [{ dice: '1d100', target: 'value', label: 'Use' }, { dice: '{grit}d6>=5', label: 'Count' }, { dice: '1d20 + {spare}', label: 'Spare' }];
    knacks.columns.push({ id: 'spare', label: 'Spare', type: 'number' });
    holdListedSystems([exampleRow()]);
    expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
  }

  it('shows a button for each roll a row can make, showing its label, each rolling with the row\'s name', () => {
    holdRolls();
    const onRoll = vi.fn();
    const values = { grit: 6, knacks: [{ id: 'a', knack_name: 'Climb', value: 70 }, { id: 'b', knack_name: 'Swim', value: 40, spare: 2 }] };
    render(<StatBlockViewer statBlock={crab(values)} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} onRoll={onRoll} />);
    const knacks = screen.getByRole('region', { name: 'Knacks' });
    const buttons = [...knacks.querySelectorAll('button')];
    expect(buttons.map((button) => [button.getAttribute('aria-label'), button.textContent])).toEqual([
      ['Roll Use: Climb', 'Use'], ['Roll Count: Climb', 'Count'], ['Roll Use: Swim', 'Use'], ['Roll Count: Swim', 'Count'], ['Roll Spare: Swim', 'Spare'],
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Roll Count: Swim' }));
    expect(onRoll).toHaveBeenLastCalledWith('6d6>=5', 'Count: Swim');
    fireEvent.click(screen.getByRole('button', { name: 'Roll Use: Climb' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d100', 'Use: Climb - target: 70');
  });

  it('lists each roll of each row in the creature\'s roll list, named by the roll and the row', () => {
    holdRolls();
    const rolls = buildNpcRolls(crab({ grit: 6, knacks: [{ id: 'a', knack_name: 'Climb', value: 70 }] }), EXAMPLE_ID);
    expect(rolls.groups?.find((group) => group.title === 'Knacks')?.rolls.map((roll) => [roll.label, roll.expression, roll.purpose])).toEqual([
      ['Use: Climb (1d100, target: 70)', '1d100', 'Use: Climb - target: 70'],
      ['Count: Climb (6d6>=5)', '6d6>=5', 'Count: Climb'],
    ]);
  });
});
