/**
 * The order of a creature's Roll list: the attacks and actions first, as a
 * GM in a fight reaches for them, then the saves, the skills and the rest,
 * in every system. The rolls themselves are the same as ever.
 */

import { describe, it, expect } from 'vitest';
import { GameSystem } from '@/types/gameSystem';
import type { NpcStatBlock } from '@/types';
import { statBlockReading } from '../statBlockSystem';
import { creatureRolls, creatureRollSections, creatureRollEntry } from '../creatureRolls';

const statBlock = (savingThrows: Record<string, number>, skill: string): NpcStatBlock => ({
  ac: 13,
  hpMax: 11,
  speed: '30 ft.',
  abilities: { str: 12, dex: 14, con: 10, int: 10, wis: 10, cha: 8 },
  savingThrows,
  skills: { [skill]: 4 },
  challengeRating: '1/4',
  actions: [{ name: 'Rusty Blade', description: 'Melee Weapon Attack: +4 to hit, reach 5 ft. Hit: 5 (1d6 + 2) slashing damage.' }],
});

const CASES: Array<[GameSystem, NpcStatBlock]> = [
  [GameSystem.FIFTH_EDITION, statBlock({ dex: 4 }, 'stealth')],
  [GameSystem.FANTASY_D20, statBlock({ reflex: 6 }, 'stealth')],
  [GameSystem.HORROR_D100, statBlock({}, 'stealth')],
];

describe.each(CASES)('a %s creature', (system, block) => {
  const reading = statBlockReading(system, block);
  const sections = creatureRollSections(reading, creatureRolls(reading, block));

  it('lists its combat rolls first', () => {
    expect(sections[0].title).toBe('Combat');
    expect(sections[0].rolls.length).toBeGreaterThan(0);
  });

  it('lists saves and skills before the abilities, where it has them', () => {
    const titles = sections.map((section) => section.title);
    const abilities = titles.indexOf(creatureRollEntry(reading).abilitiesTitle);
    const skills = titles.indexOf('Skills');
    expect(skills).toBeGreaterThan(0);
    if (abilities !== -1) expect(skills).toBeLessThan(abilities);
    const saves = titles.indexOf('Saving Throws');
    if (saves !== -1) {
      expect(saves).toBeLessThan(skills);
      expect(saves).toBeGreaterThan(0);
    }
  });

  it('offers the same rolls as before, each once, with no empty heading', () => {
    const labels = (rolls: Array<{ label: string }>) => rolls.map((roll) => roll.label);
    const all = creatureRolls(reading, block);
    const expected = [...all.abilities, ...all.skills, ...all.savingThrows, ...all.combat, ...all.hitDice, ...(all.groups ?? []).flatMap((g) => g.rolls)];
    expect(labels(sections.flatMap((section) => section.rolls)).sort()).toEqual(labels(expected).sort());
    expect(sections.every((section) => section.rolls.length > 0)).toBe(true);
  });
});
