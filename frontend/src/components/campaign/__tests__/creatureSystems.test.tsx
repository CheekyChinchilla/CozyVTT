/**
 * What the creature screens do in each game system, in a campaign with
 * none, in one whose system CozyVTT does not know, and where a screen is
 * handed no system at all: the rolls a stat block offers, whether a roll
 * mode is offered with them, how the stat block is shown, and what the
 * token editor writes into it.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import NpcRollPicker from '../NpcRollPicker';
import StatBlockEditor from '../npc-stat-blocks/StatBlockEditor';
import StatBlockViewer from '../npc-stat-blocks/StatBlockViewer';
import { creatureModel, scoreLabel, withGameSystem } from '../npc-stat-blocks/creatureModel';
import { buildNpcRolls, systemSupportsNpcRolls } from '@/utils/npcRolls';
import { ABILITY_KEYS } from '@/utils/rules/fifthEdition';
import type { GameSystem, NpcStatBlock, Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';

const marshSprite: NpcStatBlock = {
  ac: 15,
  hpMax: 7,
  speed: '30 ft.',
  abilities: { str: 8, dex: 14, con: 10, int: 10, wis: 8, cha: 8 },
  savingThrows: { fortitude: 5 },
  skills: { stealth: 6 },
  challengeRating: '1/4',
  actions: [{ name: 'Reed Dart', description: 'Ranged Weapon Attack: +3 to hit. Hit: 4 (1d6 + 1) piercing damage.' }],
};

const token: Token = {
  id: 'sprite', name: 'Marsh Sprite', characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null,
  statBlock: marshSprite,
};

const UNKNOWN = 'SOMETHING_ELSE';

/** The picker as a screen mounts it; with no argument, handed no game system at all. */
function openPicker(...gameSystem: [] | [string | null | undefined]) {
  const onRoll = vi.fn();
  const given = gameSystem.length === 0 ? {} : { gameSystem: gameSystem[0] };
  render(<NpcRollPicker token={token} {...given} onRoll={onRoll} onClose={() => undefined} anchorX={0} anchorY={0} />);
  return onRoll;
}

const offered = (name: string) => screen.queryByRole('button', { name }) !== null;
const rollModeShown = () => screen.queryByText('Roll mode') !== null;

/** The names the open Roll mode list gives the three modes. */
function rollModeNames(): string[] {
  fireEvent.click(screen.getByRole('button', { name: 'Normal' }));
  return screen.getAllByRole('button').map((button) => button.textContent ?? '')
    .filter((name) => ['Normal', 'Advantage', 'Disadvantage', 'Fortune', 'Misfortune'].includes(name));
}

/** The attack as it is rolled once the second mode of the list is chosen. */
function rollAttackInSecondMode(onRoll: ReturnType<typeof vi.fn>, mode: string): unknown[] {
  fireEvent.click(screen.getByRole('button', { name: mode }));
  fireEvent.click(screen.getByRole('button', { name: 'Reed Dart (Attack +3)' }));
  return (onRoll.mock.calls[0] as unknown[]).slice(0, 2);
}

describe('a creature\'s Roll... picker', () => {
  // The map and the turn order hand the picker 5E for a campaign with no
  // system and for one whose system CozyVTT does not know.
  it.each([
    ['given 5E, as the map and the turn order give it in a campaign with no system', ['FIFTH_EDITION']],
    ['given undefined', [undefined]],
    ['given no game system at all', []],
  ] as const)('%s, offers the 5E rolls and Advantage', (_case, given) => {
    const onRoll = openPicker(...given);
    expect(offered('DEX +2')).toBe(true);
    expect(offered('Dexterity Save +2')).toBe(true);
    expect(offered('Stealth +6 (DEX)')).toBe(true);
    expect(offered('Fortitude +5')).toBe(false);
    expect(rollModeShown()).toBe(true);
    expect(rollModeNames()).toEqual(['Normal', 'Normal', 'Advantage', 'Disadvantage']);
    expect(rollAttackInSecondMode(onRoll, 'Advantage')).toEqual(['2d20kh1+3', 'Reed Dart Attack (Advantage)']);
  });

  it.each([
    ['null', null],
    ['a system CozyVTT does not know', UNKNOWN],
    ['an empty system', ''],
  ])('given %s itself, offers the 5E rolls and no roll mode', (_case, given) => {
    const onRoll = openPicker(given);
    expect(offered('DEX +2')).toBe(true);
    expect(offered('Dexterity Save +2')).toBe(true);
    expect(offered('Stealth +6 (DEX)')).toBe(true);
    expect(offered('Fortitude +5')).toBe(false);
    expect(rollModeShown()).toBe(false);
    expect(offered('Normal')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Reed Dart (Attack +3)' }));
    expect((onRoll.mock.calls[0] as unknown[]).slice(0, 2)).toEqual(['1d20+3', 'Reed Dart Attack']);
  });

  it('given Fantasy d20, offers its rolls with Fortune and Misfortune', () => {
    const onRoll = openPicker('FANTASY_D20');
    expect(offered('DEX +2')).toBe(true);
    expect(offered('Fortitude +5')).toBe(true);
    expect(offered('Stealth +6')).toBe(true);
    expect(offered('Dexterity Save +2')).toBe(false);
    expect(offered('Stealth +6 (DEX)')).toBe(false);
    expect(rollModeShown()).toBe(true);
    expect(rollModeNames()).toEqual(['Normal', 'Normal', 'Fortune', 'Misfortune']);
    expect(rollAttackInSecondMode(onRoll, 'Fortune')).toEqual(['2d20kh1+3', 'Reed Dart Attack (Fortune)']);
  });

  it('given Horror d100, offers a custom roll alone', () => {
    openPicker('HORROR_D100');
    expect(offered('DEX +2')).toBe(false);
    expect(offered('Reed Dart (Attack +3)')).toBe(false);
    expect(rollModeShown()).toBe(false);
    expect(screen.getByText(/No stat block on this token\./)).toBeInTheDocument();
    expect(screen.getByPlaceholderText('e.g. 2d6+3')).toBeInTheDocument();
  });
});

describe('the rolls of a stat block', () => {
  const fifthEdition = {
    abilities: ['STR -1', 'DEX +2', 'CON +0', 'INT +0', 'WIS -1', 'CHA -1'],
    savingThrows: ['Strength Save -1', 'Dexterity Save +2', 'Constitution Save +0', 'Intelligence Save +0', 'Wisdom Save -1', 'Charisma Save -1'],
    skills: ['Stealth +6 (DEX)'],
    combat: ['Reed Dart (Attack +3)', 'Reed Dart (Damage 1d6+1)'],
    hitDice: [],
  };
  const labels = (system: [] | [string | null | undefined]) => {
    const rolls = buildNpcRolls(marshSprite, ...system);
    return {
      abilities: rolls.abilities.map((roll) => roll.label),
      savingThrows: rolls.savingThrows.map((roll) => roll.label),
      skills: rolls.skills.map((roll) => roll.label),
      combat: rolls.combat.map((roll) => roll.label),
      hitDice: rolls.hitDice.map((roll) => roll.label),
    };
  };

  it.each([
    ['5E', ['FIFTH_EDITION']],
    ['no system', [null]],
    ['undefined', [undefined]],
    ['no second argument', []],
    ['a system CozyVTT does not know', [UNKNOWN]],
    ['an empty system', ['']],
  ] as const)('are 5E\'s for %s', (_case, system) => {
    expect(labels([...system])).toEqual(fifthEdition);
  });

  it('are the printed numbers for Fantasy d20', () => {
    expect(labels(['FANTASY_D20'])).toEqual({
      abilities: fifthEdition.abilities,
      savingThrows: ['Fortitude +5'],
      skills: ['Stealth +6'],
      combat: fifthEdition.combat,
      hitDice: [],
    });
  });

  it('are none for Horror d100', () => {
    expect(labels(['HORROR_D100'])).toEqual({ abilities: [], savingThrows: [], skills: [], combat: [], hitDice: [] });
  });

  it('are none without a stat block, whatever the system', () => {
    for (const system of ['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100', UNKNOWN, null, undefined]) {
      expect(buildNpcRolls(null, system)).toEqual({ abilities: [], savingThrows: [], skills: [], combat: [], hitDice: [] });
      expect(buildNpcRolls(undefined, system)).toEqual({ abilities: [], savingThrows: [], skills: [], combat: [], hitDice: [] });
    }
  });

  it('have a structure of their own in 5E and Fantasy d20 alone', () => {
    expect(['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100', UNKNOWN, '', null, undefined].map(systemSupportsNpcRolls))
      .toEqual([true, true, false, false, false, false, false]);
  });
});

describe('how a system writes a creature\'s numbers', () => {
  it('is worked out in 5E, printed against a level in Fantasy d20, as typed in Horror d100, and 5E\'s otherwise', () => {
    expect(['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100', UNKNOWN, '', null, undefined].map(creatureModel))
      .toEqual(['derived', 'fantasyD20', 'printed', 'derived', 'derived', 'derived', 'derived']);
  });

  it('names the six scores, POW for Wisdom\'s in Horror d100 alone', () => {
    const names = (system: string | null | undefined) => ABILITY_KEYS.map((ability) => scoreLabel(system, ability));
    expect(names('HORROR_D100')).toEqual(['STR', 'DEX', 'CON', 'INT', 'POW', 'CHA']);
    for (const system of ['FIFTH_EDITION', 'FANTASY_D20', UNKNOWN, '', null, undefined]) {
      expect(names(system)).toEqual(['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA']);
    }
  });

  it('names a stat block for a system it knows, and leaves it as it is otherwise', () => {
    const named = { ...marshSprite, gameSystem: 'FANTASY_D20' as GameSystem };
    for (const system of ['FIFTH_EDITION', 'FANTASY_D20', 'HORROR_D100']) {
      expect(withGameSystem(marshSprite, system)).toEqual({ ...marshSprite, gameSystem: system });
      expect(withGameSystem(named, system)).toEqual({ ...marshSprite, gameSystem: system });
    }
    for (const system of [UNKNOWN, '', null, undefined]) {
      expect(withGameSystem(marshSprite, system)).toBe(marshSprite);
      expect(withGameSystem(named, system)).toBe(named);
    }
  });
});

describe('the token editor\'s stat block', () => {
  /** What the editor hands back when STR is typed as 9, and the bounds of its STR box. */
  function editStrength(...gameSystem: [] | [string | null | undefined]) {
    const onChange = vi.fn();
    const given = gameSystem.length === 0 ? {} : { gameSystem: gameSystem[0] };
    render(<StatBlockEditor statBlock={marshSprite} onChange={onChange} {...given} />);
    const str = screen.getByRole('spinbutton', { name: 'STR' });
    const bounds = [str.getAttribute('min'), str.getAttribute('max')];
    fireEvent.change(str, { target: { value: '9' } });
    fireEvent.blur(str);
    const edited: unknown = onChange.mock.lastCall?.[0];
    return { edited, bounds };
  }

  it.each([
    ['handed no game system at all', []],
    ['handed undefined', [undefined]],
    ['handed 5E', ['FIFTH_EDITION']],
  ] as const)('%s, names the stat block for 5E', (_case, given) => {
    const { edited, bounds } = editStrength(...given);
    expect(edited).toMatchObject({ gameSystem: 'FIFTH_EDITION', abilities: { ...marshSprite.abilities, str: 9 } });
    expect(bounds).toEqual(['0', '30']);
  });

  it.each([
    ['null', null],
    ['a system CozyVTT does not know', UNKNOWN],
    ['an empty system', ''],
  ])('handed %s, edits as 5E does and names the stat block for no system', (_case, given) => {
    const { edited, bounds } = editStrength(given);
    expect(edited).toMatchObject({ abilities: { ...marshSprite.abilities, str: 9 } });
    expect(edited).not.toHaveProperty('gameSystem');
    expect(bounds).toEqual(['0', '30']);
  });

  it('works the saves out again from a changed score in 5E and with no system, and in no other', () => {
    const proficient: NpcStatBlock = { ...marshSprite, savingThrows: { str: 1 }, proficiencies: { saves: { str: 'proficient' } } };
    const savesAfter = (...gameSystem: [] | [string | null]) => {
      const onChange = vi.fn();
      const given = gameSystem.length === 0 ? {} : { gameSystem: gameSystem[0] };
      const { unmount } = render(<StatBlockEditor statBlock={proficient} onChange={onChange} {...given} />);
      const str = screen.getByRole('spinbutton', { name: 'STR' });
      fireEvent.change(str, { target: { value: '18' } });
      fireEvent.blur(str);
      const edited = onChange.mock.lastCall?.[0] as NpcStatBlock;
      unmount();
      return edited.savingThrows;
    };
    expect(savesAfter()).toEqual({ str: 6 });
    expect(savesAfter(null)).toEqual({ str: 6 });
    expect(savesAfter(UNKNOWN)).toEqual({ str: 6 });
    expect(savesAfter('FIFTH_EDITION')).toEqual({ str: 6 });
    expect(savesAfter('HORROR_D100')).toEqual({ str: 1 });
  });
});

describe('a stat block as it is shown', () => {
  const shown = (gameSystem: string | null) => {
    const { container, unmount } = render(
      <StatBlockViewer statBlock={marshSprite} tokenName="Marsh Sprite" gameSystem={gameSystem as GameSystem | null} />,
    );
    const text = container.textContent ?? '';
    unmount();
    return text;
  };

  it('is 5E\'s in 5E', () => {
    expect(shown('FIFTH_EDITION')).toContain('Armor Class 15');
    expect(shown('FIFTH_EDITION')).toContain('Challenge 1/4');
  });

  it('is Fantasy d20\'s in Fantasy d20', () => {
    expect(shown('FANTASY_D20')).toContain('CR 1/4AC 15');
    expect(shown('FANTASY_D20')).toContain('Fort +5');
    expect(shown('FANTASY_D20')).not.toContain('Armor Class');
  });

  it('is Horror d100\'s in Horror d100, its characteristics by their names and no rating', () => {
    expect(shown('HORROR_D100')).toMatch(/STR8DEX14CON10INT10POW8CHA8/);
    expect(shown('HORROR_D100')).toContain('Armor 15');
    expect(shown('HORROR_D100')).toContain('Move 30 ft.');
    expect(shown('HORROR_D100')).not.toContain('1/4');
  });

  it.each([
    ['no system', null],
    ['a system CozyVTT does not know', UNKNOWN],
    ['an empty system', ''],
  ])('is the plain one with %s', (_case, gameSystem) => {
    const text = shown(gameSystem);
    expect(text).toContain('AC 15');
    expect(text).toContain('CR 1/4');
    expect(text).not.toContain('Armor Class');
    expect(text).not.toContain('POW');
    expect(text).not.toContain('Fort +5');
    expect(text).toBe(shown(null));
  });
});
