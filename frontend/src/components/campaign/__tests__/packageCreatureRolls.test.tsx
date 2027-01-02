/**
 * What a creature of an installed game system package offers to roll: the
 * rolls of its `creatures` block, as a package character's sheet offers
 * its own, from the values its stat block keeps. Each roll has its
 * placeholders filled from those values and its target in its name, as the
 * dice log names a package roll ("Grit - target: 60"); a roll mode changes
 * only a roll that starts with one d20, and only where the package allows
 * advantage. The values are a stranger's, kept from before the package was
 * last updated: one out of its part's bounds is no number, never a crash.
 * A 5E creature in the package's campaign keeps its 5E rolls, and so does
 * an unlabelled one, made there before the package had creatures. A stat
 * block naming a package the page does not hold offers nothing to roll from
 * it, as its stat block shows only a notice.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import NpcRollPicker from '../NpcRollPicker';
import { buildNpcRolls } from '@/utils/npcRolls';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import type { SystemPackage } from '@/utils/rules/packageDefinition';
import type { NpcStatBlock, Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';

const NEUTRAL = { ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } };

/** A creature of the example package, keeping `values`. */
const creature = (values: unknown): NpcStatBlock => ({ ...NEUTRAL, gameSystem: EXAMPLE_ID, values: values as Record<string, unknown> });

const FILLED = { grit: 60, knack: 45, nerve: 50, knacks: [{ id: 'a', knack_name: 'Climb', value: 70 }] };

/** The example package, held as the page holds it, with `change` made; its creatures' Nerve rolls 1d20 + Quickness. */
function hold(change: (definition: SystemPackage) => void = () => undefined): void {
  const definition = examplePackage();
  const makings = definition.creatures?.sections[0];
  if (makings?.type !== 'group') throw new Error('the example creature starts with a group');
  const nerve = makings.fields[2];
  if (nerve.type !== 'number') throw new Error('the third is Nerve');
  nerve.roll = { dice: '1d20 + {knack_tens}' };
  change(definition);
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition)).toBe(true);
}

const token = (statBlock: NpcStatBlock): Token => ({
  id: 'c', name: 'Dock Crab', characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, statBlock,
});

function openPicker(statBlock: NpcStatBlock, campaignSystem: string | null = EXAMPLE_ID) {
  const onRoll = vi.fn();
  render(<NpcRollPicker token={token(statBlock)} gameSystem={campaignSystem} onRoll={onRoll} onClose={() => undefined} anchorX={0} anchorY={0} />);
  return onRoll;
}

afterEach(() => clearInstalledSystems());

describe("a package creature's rolls", () => {
  it("are its block's rolls, under its sections' titles, with its values filled in and each target in the name", () => {
    hold();
    const rolls = buildNpcRolls(creature(FILLED), EXAMPLE_ID);
    expect(rolls.abilities).toEqual([]);
    expect(rolls.groups).toEqual([
      {
        title: 'Makings',
        key: 'makings',
        rolls: [
          { key: 'field:grit', label: 'Grit (1d100, target: 60)', expression: '1d100', purpose: 'Grit - target: 60', supportsAdvantage: false },
          { key: 'field:knack', label: 'Knack (1d100, target: 45)', expression: '1d100', purpose: 'Knack - target: 45', supportsAdvantage: false },
          { key: 'field:nerve', label: 'Nerve (1d20 + 4)', expression: '1d20 + 4', purpose: 'Nerve', supportsAdvantage: false },
        ],
      },
      { title: 'Knacks', key: 'knacks', rolls: [{ key: 'row:a:0', label: 'Climb (1d100, target: 70)', expression: '1d100', purpose: 'Climb - target: 70', supportsAdvantage: false }] },
    ]);
  });

  it('are listed by Roll... and rolled with the target in the name, under the token\'s name', () => {
    hold();
    const onRoll = openPicker(creature(FILLED));
    expect(screen.getByText('Makings')).toBeTruthy();
    expect(screen.getByText('Knacks')).toBeTruthy();
    expect(screen.queryByText('Nothing on this stat block can be rolled.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Climb (1d100, target: 70)' }));
    expect(onRoll).toHaveBeenCalledWith('1d100', 'Climb - target: 70', 'Dock Crab');
  });

  it('read a value out of its part\'s bounds, or of the wrong kind, as none: no target, and no roll that needs it', () => {
    hold();
    const odd = creature({ grit: 400, knack: 'lots', knacks: [{ id: 'a', knack_name: 'Climb', value: -5 }, 'not a row'] });
    const rolls = buildNpcRolls(odd, EXAMPLE_ID);
    expect(rolls.groups).toEqual([
      {
        title: 'Makings',
        key: 'makings',
        rolls: [
          { key: 'field:grit', label: 'Grit (1d100)', expression: '1d100', purpose: 'Grit', supportsAdvantage: false },
          { key: 'field:knack', label: 'Knack (1d100)', expression: '1d100', purpose: 'Knack', supportsAdvantage: false },
        ],
      },
      { title: 'Knacks', key: 'knacks', rolls: [{ key: 'row:a:0', label: 'Climb (1d100)', expression: '1d100', purpose: 'Climb', supportsAdvantage: false }] },
    ]);
    for (const values of [undefined, null, 7, 'grit', [1, 2], { knacks: 'many' }]) {
      expect(() => buildNpcRolls(creature(values), EXAMPLE_ID)).not.toThrow();
      expect(() => openPicker(creature(values))).not.toThrow();
    }
  });

  it('wait for the definition, offering nothing to roll from the stat block until it comes', () => {
    holdListedSystems([exampleRow()]);
    openPicker(creature(FILLED));
    expect(screen.getByText('Nothing on this stat block can be rolled.')).toBeTruthy();
    act(() => { hold(); });
    expect(screen.getByRole('button', { name: 'Grit (1d100, target: 60)' })).toBeTruthy();
  });
});

describe("a package creature's roll modes", () => {
  it('change only a roll that starts with one d20, where the package allows advantage', () => {
    hold((definition) => { definition.dice = { ...definition.dice, advantage: true }; });
    const onRoll = openPicker(creature(FILLED));
    fireEvent.click(screen.getByRole('button', { name: 'Roll mode: Normal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Advantage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Nerve (1d20 + 4)' }));
    expect(onRoll).toHaveBeenLastCalledWith('2d20kh1 + 4', 'Nerve (Advantage)', 'Dock Crab');
  });

  it('leave a roll that takes its dice from the stat block as it is in any mode, even where it comes to one d20', () => {
    hold((definition) => {
      definition.dice = { ...definition.dice, advantage: true };
      const nerve = definition.creatures?.sections[0];
      if (nerve?.type === 'group' && nerve.fields[2].type === 'number') nerve.fields[2].roll = { dice: '{knack_tens}d20 + 3' };
    });
    // Knack 15 is 1 in tens.
    const onRoll = openPicker(creature({ ...FILLED, knack: 15 }));
    fireEvent.click(screen.getByRole('button', { name: 'Roll mode: Normal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Advantage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Nerve (1d20 + 3)' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d20 + 3', 'Nerve', 'Dock Crab');
  });

  // Knack 45 is 4 in tens.
  it.each([
    ['{knack_tens}d6>=5', 'Nerve (4d6>=5)', '4d6>=5'],
    ['1d20 + 6d6=2,4,6x2', 'Nerve (1d20 + 6d6=2,4,6x2)', '1d20 + 6d6=2,4,6x2'],
  ])('leave a roll of %s, which counts successes, as it is in any mode', (dice, button, expression) => {
    hold((definition) => {
      definition.dice = { ...definition.dice, advantage: true };
      const nerve = definition.creatures?.sections[0];
      if (nerve?.type === 'group' && nerve.fields[2].type === 'number') nerve.fields[2].roll = { dice };
    });
    const onRoll = openPicker(creature({ ...FILLED, knack: 45 }));
    fireEvent.click(screen.getByRole('button', { name: 'Roll mode: Normal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Advantage' }));
    fireEvent.click(screen.getByRole('button', { name: button }));
    expect(onRoll).toHaveBeenLastCalledWith(expression, 'Nerve', 'Dock Crab');
  });

  it('list a pool\'s zeroPool where the stat block leaves it no dice, and roll it under the roll\'s own name', () => {
    hold((definition) => {
      definition.dice = { ...definition.dice, advantage: true };
      const nerve = definition.creatures?.sections[0];
      if (nerve?.type === 'group' && nerve.fields[2].type === 'number') nerve.fields[2].roll = { dice: '{knack_tens}d6kh1', zeroPool: '2d6kl1' };
    });
    // Knack 5 is 0 in tens.
    const onRoll = openPicker(creature({ ...FILLED, knack: 5 }));
    fireEvent.click(screen.getByRole('button', { name: 'Roll mode: Normal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Advantage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Nerve (2d6kl1)' }));
    expect(onRoll).toHaveBeenLastCalledWith('2d6kl1', 'Nerve', 'Dock Crab');
  });

  it('leave a d100 roll as it is in any mode', () => {
    hold((definition) => { definition.dice = { ...definition.dice, advantage: true }; });
    const onRoll = openPicker(creature(FILLED));
    fireEvent.click(screen.getByRole('button', { name: 'Roll mode: Normal' }));
    fireEvent.click(screen.getByRole('button', { name: 'Disadvantage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Grit (1d100, target: 60)' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d100', 'Grit - target: 60', 'Dock Crab');
  });

  it('are not offered where the package does not allow advantage', () => {
    hold();
    const onRoll = openPicker(creature(FILLED));
    expect(screen.queryByText('Roll mode')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Nerve (1d20 + 4)' }));
    expect(onRoll).toHaveBeenLastCalledWith('1d20 + 4', 'Nerve', 'Dock Crab');
  });
});

describe('a 5E creature in a package campaign', () => {
  it('keeps its 5E rolls, from its scores', () => {
    hold();
    const fifth: NpcStatBlock = { ac: 13, speed: '30 ft.', abilities: { str: 10, dex: 14, con: 10, int: 10, wis: 10, cha: 10 }, gameSystem: 'FIFTH_EDITION' };
    openPicker(fifth);
    expect(screen.getByRole('button', { name: /^DEX/ }).textContent).toContain('+2');
    expect(screen.queryByText('Makings')).toBeNull();
  });
});

describe('an unlabelled creature in a package campaign', () => {
  it("rolls as a 5E one, with 5E's roll modes, whatever the package allows", () => {
    hold();
    const unlabelled: NpcStatBlock = { ac: 13, speed: '30 ft.', abilities: { str: 10, dex: 14, con: 10, int: 10, wis: 10, cha: 10 } };
    openPicker(unlabelled);
    expect(screen.getByRole('button', { name: /^DEX/ }).textContent).toContain('+2');
    expect(screen.getByText('Roll mode')).toBeTruthy();
    expect(screen.queryByText('Makings')).toBeNull();
  });
});

describe('a creature naming a package the page does not hold, in a package campaign', () => {
  it('offers nothing to roll from its stat block, and the custom roll', () => {
    hold();
    openPicker({ ...creature(FILLED), gameSystem: 'tide-flats' });
    expect(screen.getByText('Nothing on this stat block can be rolled.')).toBeTruthy();
    expect(screen.queryByText('Makings')).toBeNull();
    expect(screen.queryByText('Roll mode')).toBeNull();
  });
});
