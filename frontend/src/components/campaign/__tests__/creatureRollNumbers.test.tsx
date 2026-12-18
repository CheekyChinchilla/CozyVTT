/**
 * A creature's number that goes back after a roll (`"afterRoll": "reset"`
 * on a `number` field of a package's `creatures`), changed where the
 * creature's roll is made: in its Roll... menu and on its stat block where
 * the stat block's roll buttons are live. The control starts at the stat
 * block's number, the rolls listed and the roll made read the number shown,
 * and once a roll that read it is made it is back at the stat block's
 * number. Nothing is ever written: no request of any kind leaves the page,
 * and the stat block handed in is left as it was.
 */

import { describe, it, expect, vi, afterEach, beforeEach, type Mock } from 'vitest';
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import NpcRollPicker from '../NpcRollPicker';
import StatBlockViewer from '../npc-stat-blocks/StatBlockViewer';
import { LayoutProvider } from '@/contexts/LayoutContext';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import type { PackageCreatureField, SystemPackage } from '@/utils/rules/packageDefinition';
import type { NpcStatBlock, Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';

/** Every call the page makes to the server, by the method's name: there must be none that writes. */
const calls = vi.hoisted(() => ({ made: [] as string[] }));
vi.mock('@/services/api', () => {
  const client = new Proxy({}, {
    get: (_target, name) => (...args: unknown[]) => {
      calls.made.push(String(name));
      void args;
      return new Promise(() => undefined);
    },
  });
  return { api: client, default: client };
});
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gm', platformRole: 'USER' }, authenticated: true }) }));

/** The calls made that are no read: every one but fetching a game system. */
const writes = () => calls.made.filter((name) => !/^(get|list)/.test(name));

const NEUTRAL = { ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } };

/** A creature of the example package, keeping `values`. */
const creature = (values: Record<string, unknown>): NpcStatBlock => ({ ...NEUTRAL, gameSystem: EXAMPLE_ID, values });

/** Knack 45 is 4 in tens. */
const VALUES = { grit: 60, knack: 45, nerve: 50 };

/**
 * The example package, its creatures given Extra dice (0 to 3), which goes
 * back after a roll and which Pool, a pool of Quickness and Extra dice
 * keeping the highest, reads; and Spare dice, which goes back after a roll
 * and which no roll reads.
 */
function hold(change: (definition: SystemPackage) => void = () => undefined): void {
  const definition = examplePackage();
  const makings = definition.creatures?.sections[0];
  if (makings?.type !== 'group') throw new Error('the example creature starts with a group');
  const fields: PackageCreatureField[] = [
    { id: 'extra_dice', label: 'Extra dice', type: 'number', min: 0, max: 3, integer: true, default: 0, afterRoll: 'reset' },
    { id: 'pool', label: 'Pool', type: 'computed', formula: 'knack_tens + extra_dice', roll: { dice: '{pool}d6kh1' } },
    { id: 'spare', label: 'Spare dice', type: 'number', min: 0, max: 3, integer: true, afterRoll: 'reset' },
  ];
  makings.fields.push(...fields);
  change(definition);
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
}

const token = (statBlock: NpcStatBlock): Token => ({
  id: 'c', name: 'Dock Crab', characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, statBlock,
});

type MenuRoll = (expression: string, purpose: string, characterName?: string) => void | Promise<boolean>;

function menu(statBlock: NpcStatBlock, options: { onRoll?: Mock<MenuRoll>; compact?: boolean; campaignSystem?: string | null } = {}) {
  const onRoll = options.onRoll ?? vi.fn<MenuRoll>().mockResolvedValue(true);
  const onClose = vi.fn();
  const picker = (
    <NpcRollPicker
      token={token(statBlock)} gameSystem={options.campaignSystem === undefined ? EXAMPLE_ID : options.campaignSystem}
      onRoll={onRoll} onClose={onClose} anchorX={0} anchorY={0}
    />
  );
  render(options.compact ? <LayoutProvider compact>{picker}</LayoutProvider> : picker);
  return { onRoll, onClose };
}

const box = () => screen.getByRole('spinbutton', { name: 'Extra dice' });
const listed = (name: string) => screen.queryByRole('button', { name });
const press = async (name: string) => {
  await act(async () => { fireEvent.click(screen.getByRole('button', { name })); });
};

beforeEach(() => { calls.made = []; });
afterEach(() => clearInstalledSystems());

describe("the creature's Roll... menu", () => {
  it('offers a control for each number that goes back after a roll that a listed roll reads, under its label, and no other', () => {
    hold();
    menu(creature(VALUES));
    const group = screen.getByRole('group', { name: 'Extra dice' });
    expect(within(group).getByText('Extra dice')).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'One fewer: Extra dice' })).toBeInTheDocument();
    expect(within(group).getByRole('button', { name: 'One more: Extra dice' })).toBeInTheDocument();
    expect(box()).toHaveValue(null);
    expect(box()).toHaveAttribute('placeholder', '0');
    // Spare dice goes back after a roll, but no roll reads it.
    expect(screen.queryByRole('group', { name: 'Spare dice' })).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('');
  });

  it('starts at the stat block\'s number, and the dice listed and the roll made follow the number shown', async () => {
    hold();
    const { onRoll } = menu(creature({ ...VALUES, extra_dice: 1 }));
    expect(box()).toHaveValue(1);
    expect(listed('Pool (5d6kh1)')).not.toBeNull();
    await press('One more: Extra dice');
    expect(box()).toHaveValue(2);
    expect(screen.getByRole('status')).toHaveTextContent('Extra dice set to 2');
    expect(listed('Pool (5d6kh1)')).toBeNull();
    await press('Pool (6d6kh1)');
    expect(onRoll).toHaveBeenCalledWith('6d6kh1', 'Pool', 'Dock Crab');
  });

  it('asks to close as it rolls, writes nothing anywhere, and opened again starts from the stat block\'s number', async () => {
    hold();
    const statBlock = creature({ ...VALUES, extra_dice: 1 });
    const before = structuredClone(statBlock);
    const { onClose } = menu(statBlock);
    await press('One more: Extra dice');
    await act(async () => { fireEvent.change(box(), { target: { value: '3' } }); });
    // Pressing a roll takes the focus from the box.
    fireEvent.blur(box());
    await press('Pool (7d6kh1)');
    expect(onClose).toHaveBeenCalled();
    // The host takes the menu away, and the number changed in it with it.
    cleanup();
    menu(statBlock);
    expect(box()).toHaveValue(1);
    expect(listed('Pool (5d6kh1)')).not.toBeNull();
    expect(statBlock).toEqual(before);
    expect(writes()).toEqual([]);
  });

  it('keeps the number where the roll is not made', async () => {
    hold();
    menu(creature(VALUES), { onRoll: vi.fn<MenuRoll>().mockResolvedValue(false) });
    await press('One more: Extra dice');
    await press('Pool (5d6kh1)');
    expect(box()).toHaveValue(1);
  });

  it('is back at the field\'s starting value after a roll where the stat block holds none, and a roll that reads none of them leaves it', async () => {
    hold();
    const { onRoll } = menu(creature(VALUES));
    await press('One more: Extra dice');
    await press('Grit (1d100, target: 60)');
    expect(onRoll).toHaveBeenCalledWith('1d100', 'Grit - target: 60', 'Dock Crab');
    expect(box()).toHaveValue(1);
    await press('Pool (5d6kh1)');
    expect(box()).toHaveValue(null);
    expect(listed('Pool (4d6kh1)')).not.toBeNull();
  });

  it('left alone, lists and rolls as before', async () => {
    hold();
    const { onRoll } = menu(creature({ ...VALUES, extra_dice: 2 }));
    await press('Pool (6d6kh1)');
    expect(onRoll).toHaveBeenCalledWith('6d6kh1', 'Pool', 'Dock Crab');
    expect(box()).toHaveValue(2);
  });

  it('offers nothing for a creature whose package has no such number, nor for a built-in game system\'s creature', () => {
    holdListedSystems([exampleRow()]);
    expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage())).toBe(true);
    menu(creature(VALUES));
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.queryByRole('spinbutton')).toBeNull();
    cleanup();
    hold();
    menu({ ...NEUTRAL, gameSystem: 'FIFTH_EDITION', values: { extra_dice: 1 } }, { campaignSystem: 'FIFTH_EDITION' });
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.queryByRole('spinbutton')).toBeNull();
  });

  it('leaves Enter in the box and Escape to what they did: Enter rolls nothing, Escape closes the menu', () => {
    hold();
    const { onRoll, onClose } = menu(creature(VALUES));
    box().focus();
    fireEvent.keyDown(box(), { key: 'Enter' });
    expect(onRoll).not.toHaveBeenCalled();
    fireEvent.keyDown(box(), { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('draws every part of the control 44 px or more on the compact layout', () => {
    hold();
    menu(creature(VALUES), { compact: true });
    const group = screen.getByRole('group', { name: 'Extra dice' });
    for (const control of [...within(group).getAllByRole('button'), box()]) expect(control.className).toContain('min-h-11');
  });
});

describe("a creature's stat block", () => {
  const queries = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Providers = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queries()}>{children}</QueryClientProvider>;
  type BlockRoll = (expression: string, purpose: string) => void | Promise<boolean>;

  function block(statBlock: NpcStatBlock, onRoll?: Mock<BlockRoll>) {
    render(<StatBlockViewer statBlock={statBlock} tokenName="Dock Crab" gameSystem={EXAMPLE_ID} {...(onRoll ? { onRoll } : {})} />, { wrapper: Providers });
  }

  it('draws the number as its control where its rolls are live: the roll reads the number shown, and is back at the stat block\'s after it', async () => {
    hold();
    const statBlock = creature({ ...VALUES, extra_dice: 1 });
    const before = structuredClone(statBlock);
    const onRoll = vi.fn<BlockRoll>().mockResolvedValue(true);
    block(statBlock, onRoll);
    expect(screen.getByRole('group', { name: 'Extra dice' })).toBeInTheDocument();
    expect(box()).toHaveValue(1);
    await press('One more: Extra dice');
    expect(box()).toHaveValue(2);
    expect(screen.getByRole('status')).toHaveTextContent('Extra dice set to 2');
    await press('Roll Pool');
    expect(onRoll).toHaveBeenCalledWith('6d6kh1', 'Pool');
    expect(box()).toHaveValue(1);
    expect(screen.getByRole('status')).toHaveTextContent('Extra dice set back to 1');
    expect(statBlock).toEqual(before);
    expect(writes()).toEqual([]);
  });

  it('keeps a number changed after the roll was pressed and before the table made it', async () => {
    hold();
    let answer: (made: boolean) => void = () => undefined;
    const onRoll = vi.fn<BlockRoll>(() => new Promise<boolean>((resolve) => { answer = resolve; }));
    block(creature({ ...VALUES, extra_dice: 1 }), onRoll);
    await press('One more: Extra dice');
    await press('Roll Pool');
    expect(onRoll).toHaveBeenCalledWith('6d6kh1', 'Pool');
    await press('One more: Extra dice');
    await act(async () => { answer(true); });
    expect(box()).toHaveValue(3);
    expect(screen.getByRole('status')).toHaveTextContent('Extra dice set to 3');
    await press('Roll Pool');
    expect(onRoll).toHaveBeenLastCalledWith('7d6kh1', 'Pool');
  });

  it('keeps the number where the roll is not made', async () => {
    hold();
    block(creature(VALUES), vi.fn<BlockRoll>().mockResolvedValue(false));
    await press('One more: Extra dice');
    await press('Roll Pool');
    expect(box()).toHaveValue(1);
  });

  it('shows the plain number where it has no way to roll', () => {
    hold();
    block(creature({ ...VALUES, extra_dice: 2 }));
    expect(screen.queryByRole('group')).toBeNull();
    expect(screen.queryByRole('spinbutton')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Roll Pool' })).toBeNull();
    expect(screen.getByText('Extra dice').parentElement?.textContent).toContain('2');
  });
});
