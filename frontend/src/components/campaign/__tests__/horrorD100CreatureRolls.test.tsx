/**
 * Roll... on a Horror d100 creature offers the rolls its stat block holds,
 * written as a Horror d100 character's are: each characteristic at five
 * times its value, each skill at its value, all on 1d100 with the target in
 * the name, and the damage its attacks write as dice. There is no
 * roll mode. A token with no stat block says so; a stat block with nothing
 * to roll says that instead.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import NpcRollPicker from '../NpcRollPicker';
import { buildNpcRolls } from '@/utils/npcRolls';
import type { CharacterData, NpcStatBlock, Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';

const graveHound: NpcStatBlock = {
  ac: 2,
  hpMax: 11,
  speed: '12',
  abilities: { str: 12, dex: 14, con: 10, int: 4, wis: 9, cha: 5 },
  skills: { Spot: 45, Climb: 30 },
  gameSystem: 'HORROR_D100',
  actions: [
    { name: 'Bite', description: 'Bite 40%, 1D8 damage.' },
    { name: 'Howl', description: 'Everyone who hears it makes a Luck roll.' },
  ],
};

const token = (statBlock: NpcStatBlock | null): Token => ({
  id: 'hound', name: 'Grave Hound', characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, statBlock,
});

function openPicker(statBlock: NpcStatBlock | null, campaign: string | null = 'HORROR_D100') {
  const onRoll = vi.fn();
  render(<NpcRollPicker token={token(statBlock)} gameSystem={campaign} onRoll={onRoll} onClose={() => undefined} anchorX={0} anchorY={0} />);
  return onRoll;
}

/** The labels of the rolls under a heading of the picker. */
function rollsUnder(heading: string): string[] {
  const section = screen.getByText(heading).parentElement!;
  return within(section).getAllByRole('button').map((button) => button.textContent ?? '');
}

describe("a Horror d100 creature's Roll...", () => {
  it('lists each characteristic at five times its value and each skill at its value, on 1d100 with the target', () => {
    openPicker(graveHound);
    expect(screen.queryByText(/No stat block on this token/)).not.toBeInTheDocument();
    expect(rollsUnder('Characteristics')).toEqual([
      'Effort (STR×5, target: 60%)',
      'Agility (DEX×5, target: 70%)',
      'Stamina (CON×5, target: 50%)',
      'Idea (INT×5, target: 20%)',
      'Luck (POW×5, target: 45%)',
      'Charm (CHA×5, target: 25%)',
    ]);
    expect(rollsUnder('Skills')).toEqual(['Climb — target: 30%', 'Spot — target: 45%']);
  });

  it("lists its attacks' damage where the stat block writes it as dice, and no d20 attack roll", () => {
    openPicker(graveHound);
    expect(rollsUnder('Combat')).toEqual(['Bite (Damage 1D8)']);
  });

  it('offers a damage the dice roller takes whole as one roll, the dice of one with words in it, and numbers only what it offers', () => {
    openPicker({
      ...graveHound,
      actions: [
        { name: 'Claw', description: 'Claw 45%, 1D6 + 1D4 damage.' },
        { name: 'Gore', description: 'Gore 30%, 1d6+DB damage.' },
        { name: 'Trample', description: 'Trample 50%, 1d6, or 200d6 against a wall, or 1d8.' },
      ],
    });
    expect(rollsUnder('Combat')).toEqual([
      'Claw (Damage 1D6+1D4)',
      'Gore (Damage 1d6)',
      'Trample (Damage 1 1d6)',
      'Trample (Damage 2 1d8)',
    ]);
  });

  it('offers no roll mode', () => {
    openPicker(graveHound);
    expect(screen.queryByText('Roll mode')).not.toBeInTheDocument();
  });

  it('rolls 1d100 with the target in the name the dice log shows, under the creature', () => {
    const onRoll = openPicker(graveHound);
    fireEvent.click(screen.getByRole('button', { name: 'Spot — target: 45%' }));
    fireEvent.click(screen.getByRole('button', { name: 'Luck (POW×5, target: 45%)' }));
    expect(onRoll.mock.calls).toEqual([
      ['1d100', 'Spot — target: 45%', 'Grave Hound'],
      ['1d100', 'Luck (POW×5) — target: 45%', 'Grave Hound'],
    ]);
  });

  // A stat block is read as the system its label names, and as the
  // campaign's where it names none.
  it.each([
    ['labelled Horror d100, in a 5E campaign', graveHound, 'FIFTH_EDITION'],
    ['labelled Horror d100, in a campaign with no system', graveHound, null],
    ['unlabelled, in a Horror d100 campaign', { ...graveHound, gameSystem: undefined }, 'HORROR_D100'],
  ])('rolls a stat block %s as Horror d100', (_case, statBlock, campaign) => {
    openPicker(statBlock, campaign);
    expect(rollsUnder('Characteristics')[0]).toBe('Effort (STR×5, target: 60%)');
    expect(screen.queryByText('Roll mode')).not.toBeInTheDocument();
  });

  it('rolls a 5E creature in a Horror d100 campaign as 5E, with its roll mode', () => {
    openPicker({ ...graveHound, gameSystem: 'FIFTH_EDITION' });
    expect(rollsUnder('Abilities')[0]).toBe('STR +1');
    expect(screen.queryByText('Characteristics')).not.toBeInTheDocument();
    expect(screen.getByText('Roll mode')).toBeInTheDocument();
  });

  it('writes each roll as a Horror d100 character\'s roll picker writes the same roll', async () => {
    const { getCharacterRolls } = await import('@/utils/characterRolls');
    const character = getCharacterRolls('HORROR_D100', { characteristics: { STR: 12, POW: 9 }, skills: { spot: { value: 45 } } } as unknown as CharacterData);
    const creature = buildNpcRolls(graveHound, 'HORROR_D100');
    const text = (roll: { label: string; purpose: string; expression: string }) => [roll.label, roll.purpose, roll.expression];
    for (const name of ['Effort', 'Luck']) {
      expect(text(creature.abilities.find((roll) => roll.purpose.startsWith(name))!)).toEqual(text(character.abilities.find((roll) => roll.purpose.startsWith(name))!));
    }
    expect(text(creature.skills.find((roll) => roll.purpose.startsWith('Spot'))!)).toEqual(text(character.skills.find((roll) => roll.purpose.startsWith('Spot'))!));
  });

  it('says there is no stat block only where the token has none', () => {
    openPicker(null);
    expect(screen.getByText(/No stat block on this token\./)).toBeInTheDocument();
  });

  it('says so where the stat block holds nothing to roll', () => {
    openPicker({ ac: 0, speed: '', abilities: {} as NpcStatBlock['abilities'], gameSystem: 'HORROR_D100' });
    expect(screen.queryByText(/No stat block on this token/)).not.toBeInTheDocument();
    expect(screen.getByText(/Nothing on this stat block can be rolled\./)).toBeInTheDocument();
    expect(screen.getByPlaceholderText('e.g. 2d6+3')).toBeInTheDocument();
  });
});
