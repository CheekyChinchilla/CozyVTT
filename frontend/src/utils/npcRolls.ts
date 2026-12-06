// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

/**
 * npcRolls.ts
 * Builds the rollable options offered for an NPC token's stat block.
 *
 * NPC actions are stored as { name, description } pairs — dice formulas live
 * inside the description text — so attacks and damage are parsed out of that
 * prose. Abilities, saves and skills come from the structured fields.
 *
 * Each game system has its own (game-systems/creatureRolls.ts): 5E's work
 * bonuses out from the scores, Fantasy d20's roll the printed modifiers, and
 * Horror d100's roll 1d100 against the characteristics and skills the stat
 * block holds. A system with nothing to roll from a stat block returns no
 * options, and the picker offers its free-form custom roll input.
 */

import {
  type RollOption,
  type CharacterRolls,
  isValidDiceExpression,
} from './characterRolls';
import type { NpcStatBlock } from '@/types';
import {
  ABILITY_KEYS,
  ABILITY_LABELS,
  abilityModifier,
  findSkill,
  formatModifier,
  skillLabel,
} from './rules/fifthEdition';
import { HORROR_D100_CHARACTERISTIC_ROLLS, horrorD100CharacteristicRoll } from './rules/horrorD100';
import { systemEntry } from '@/game-systems/registry';
import { creatureRolls } from '@/game-systems/creatureRolls';
import { statBlockReading } from '@/game-systems/statBlockSystem';
import { scoreLabel } from '@/components/campaign/npc-stat-blocks/creatureModel';
import { horrorD100CharacteristicRollText, horrorD100SkillRollText, type RollText } from './horrorD100RollText';

// A creature's stat block carries a `hitDice` string for working out its hit
// points, not a pool it spends on a short rest, so there is nothing to offer.
const EMPTY_ROLLS: CharacterRolls = { abilities: [], skills: [], savingThrows: [], combat: [], hitDice: [] };

/** The rolls of a stat block in a system whose rolls it does not hold. */
export function noNpcRolls(): CharacterRolls {
  return EMPTY_ROLLS;
}

/** 5E ability modifier: floor((score - 10) / 2). */
export { abilityModifier as abilityMod };

/**
 * Extract the first attack bonus ("+N to hit" or "-N to hit") from an
 * action description. Returns null if none is found.
 */
export function extractAttackBonus(description: string): number | null {
  if (!description) return null;
  const m = description.match(/([+-]\s*\d+)\s+to\s+hit/i);
  if (!m) return null;
  const n = parseInt(m[1].replace(/\s+/g, ''), 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * Extract every dice expression of the form `XdY` or `XdY+Z` / `XdY-Z`
 * from a description, in source order. Skips bare numbers like "+10" that
 * aren't attached to a die roll.
 */
export function extractDiceExpressions(description: string): string[] {
  if (!description) return [];
  const matches = description.match(/\b\d+d\d+(?:\s*[+-]\s*\d+)?\b/gi);
  if (!matches) return [];
  return matches.map((m) => m.replace(/\s+/g, ''));
}

/**
 * Every damage expression in a description, each as far as its dice and
 * numbers run: "1D6 + 1D4" stays one expression, and of "1d6+DB" the dice
 * are kept, a damage bonus written in words being left for the GM to add.
 * The spaces are taken out.
 */
export function extractDamageExpressions(description: string): string[] {
  if (!description) return [];
  const matches = description.match(/\b\d+d\d+(?:\s*[+-]\s*(?:\d+d\d+|\d+)(?![a-z0-9]))*/gi);
  if (!matches) return [];
  return matches.map((m) => m.replace(/\s+/g, ''));
}

// ---------------------------------------------------------------------------
// Combat extraction, shared by the systems
// ---------------------------------------------------------------------------

type ActionEntry = { name: string; description: string };

/**
 * The rolls an action list offers: an attack roll for each "+N to hit"
 * (d20 systems alone, `attacks`) and each dice expression as damage.
 */
function buildCombatRolls(
  statBlock: NpcStatBlock,
  { attacks, damage }: { attacks: boolean; damage: (description: string) => string[] } = { attacks: true, damage: extractDiceExpressions }
): RollOption[] {
  const combat: RollOption[] = [];

  const sources: Array<{ list: ActionEntry[] | undefined; label: string }> = [
    { list: statBlock.actions,          label: 'Action' },
    { list: statBlock.bonusActions,     label: 'Bonus Action' },
    { list: statBlock.reactions,        label: 'Reaction' },
    { list: statBlock.legendaryActions, label: 'Legendary' },
  ];

  for (const { list, label } of sources) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      if (!entry?.name) continue;
      const name = entry.name.trim();
      const description = entry.description ?? '';

      // Attack roll
      const atkBonus = attacks ? extractAttackBonus(description) : null;
      if (atkBonus !== null) {
        combat.push({
          label:             `${name} (Attack ${formatModifier(atkBonus)})`,
          expression:        `1d20${formatModifier(atkBonus)}`,
          purpose:           `${name} Attack`,
          supportsAdvantage: true,
        });
      }

      // Damage rolls: every dice expression in the description the parser
      // rolls, in order, numbered among themselves.
      const dice = damage(description).filter(isValidDiceExpression);

      // If there's an attack, the first die is typically primary damage.
      // If there's no attack (e.g. a save-for-half AoE), all dice are damage.
      dice.forEach((expr, idx) => {
        const suffix = dice.length > 1 ? ` ${idx + 1}` : '';
        combat.push({
          label:             `${name} (${label === 'Action' ? 'Damage' : `${label} Damage`}${suffix} ${expr})`,
          expression:        expr,
          purpose:           `${name} Damage${suffix}`,
          supportsAdvantage: false,
        });
      });
    }
  }

  return combat;
}

// ---------------------------------------------------------------------------
// 5E
// ---------------------------------------------------------------------------

// game-systems/creatureRolls.ts hands each system's stat blocks to one of these.

export function fifthEditionNpcRolls(statBlock: NpcStatBlock): CharacterRolls {
  const abilities:    RollOption[] = [];
  const skills:       RollOption[] = [];
  const savingThrows: RollOption[] = [];

  const proficientSaves = statBlock.proficiencies?.saves ?? {};
  const proficientSkills = statBlock.proficiencies?.skills ?? {};

  // Ability checks — always all six.
  for (const ability of ABILITY_KEYS) {
    const mod = abilityModifier(statBlock.abilities?.[ability] ?? 10);
    abilities.push({
      label:             `${ability.toUpperCase()} ${formatModifier(mod)}`,
      expression:        `1d20${formatModifier(mod)}`,
      purpose:           `${ABILITY_LABELS[ability]} Check`,
      supportsAdvantage: true,
    });
  }

  // Saving throws — all six, using the stored total where the creature is
  // proficient and the bare ability modifier otherwise, so the GM always has
  // every save available.
  const storedSaves = statBlock.savingThrows ?? {};
  for (const ability of ABILITY_KEYS) {
    const stored = storedSaves[ability];
    const hasBonus = typeof stored === 'number';
    const bonus = hasBonus ? stored : abilityModifier(statBlock.abilities?.[ability] ?? 10);
    const level = proficientSaves[ability];
    const marker = level === 'expertise' ? ' ◆' : hasBonus ? ' ●' : '';

    savingThrows.push({
      label:             `${ABILITY_LABELS[ability]} Save ${formatModifier(bonus)}${marker}`,
      expression:        `1d20${formatModifier(bonus)}`,
      purpose:           `${ABILITY_LABELS[ability]} Saving Throw`,
      supportsAdvantage: true,
    });
  }

  // Skills the stat block records a bonus for, the way a printed stat block
  // lists only the skills a creature is actually trained in. Everything else is
  // covered by the ability checks above.
  for (const [rawKey, bonus] of Object.entries(statBlock.skills ?? {})) {
    if (typeof bonus !== 'number') continue;
    const definition = findSkill(rawKey);
    const display = skillLabel(rawKey);
    const level = proficientSkills[rawKey];
    const marker = level === 'expertise' ? ' ◆' : '';
    const abilitySuffix = definition ? ` (${definition.ability.toUpperCase()})` : '';

    skills.push({
      label:             `${display} ${formatModifier(bonus)}${abilitySuffix}${marker}`,
      expression:        `1d20${formatModifier(bonus)}`,
      purpose:           `${display} Check`,
      supportsAdvantage: true,
    });
  }

  return { abilities, skills, savingThrows, combat: buildCombatRolls(statBlock), hitDice: [] };
}

// ---------------------------------------------------------------------------
// Fantasy d20
// ---------------------------------------------------------------------------

/**
 * Fantasy d20 creature stat blocks print final modifiers rather than the
 * components behind them: the game's creature guidance builds creatures from
 * benchmarks by level, not from level, proficiency rank and attribute. So
 * nothing is derived here: whatever the stat block records is what gets rolled.
 *
 * Saves are Fortitude/Reflex/Will rather than six ability saves, and only
 * trained-or-better skills appear, both of which the stat block already
 * represents as plain keyed records. The stat block takes any save key, so
 * the labels are a Map: "constructor" found Object in a plain object.
 */
const FANTASY_D20_SAVE_LABELS: ReadonlyMap<string, string> = new Map([
  ['fortitude', 'Fortitude'],
  ['reflex', 'Reflex'],
  ['will', 'Will'],
]);

export function fantasyD20NpcRolls(statBlock: NpcStatBlock): CharacterRolls {
  const abilities:    RollOption[] = [];
  const skills:       RollOption[] = [];
  const savingThrows: RollOption[] = [];

  // Fantasy d20 stat blocks list attribute modifiers directly. Where a creature was
  // entered with 5e-style scores instead, fall back to deriving the modifier so
  // the option is still offered rather than silently dropped.
  for (const ability of ABILITY_KEYS) {
    const stored = statBlock.attributeModifiers?.[ability];
    const mod =
      typeof stored === 'number'
        ? stored
        : abilityModifier(statBlock.abilities?.[ability] ?? 10);

    abilities.push({
      label:             `${ability.toUpperCase()} ${formatModifier(mod)}`,
      expression:        `1d20${formatModifier(mod)}`,
      purpose:           `${ABILITY_LABELS[ability]} Check`,
      supportsAdvantage: true, // Fortune / Misfortune
    });
  }

  for (const [key, bonus] of Object.entries(statBlock.savingThrows ?? {})) {
    if (typeof bonus !== 'number') continue;
    const label = FANTASY_D20_SAVE_LABELS.get(key.toLowerCase()) ?? key;
    savingThrows.push({
      label:             `${label} ${formatModifier(bonus)}`,
      expression:        `1d20${formatModifier(bonus)}`,
      purpose:           `${label} Save`,
      supportsAdvantage: true,
    });
  }

  for (const [key, bonus] of Object.entries(statBlock.skills ?? {})) {
    if (typeof bonus !== 'number') continue;
    const label = key.charAt(0).toUpperCase() + key.slice(1);
    skills.push({
      label:             `${label} ${formatModifier(bonus)}`,
      expression:        `1d20${formatModifier(bonus)}`,
      purpose:           `${label} Check`,
      supportsAdvantage: true,
    });
  }

  return { abilities, skills, savingThrows, combat: buildCombatRolls(statBlock), hitDice: [] };
}

// ---------------------------------------------------------------------------
// Horror d100
// ---------------------------------------------------------------------------

/** A Horror d100 roll: 1d100, written as a Horror d100 character's roll is (horrorD100RollText.ts). */
function percentileRoll(text: RollText): RollOption {
  return { label: text.label, purpose: text.purpose, expression: '1d100', supportsAdvantage: false };
}

/**
 * A Horror d100 creature's rolls, as a Horror d100 character's sheet rolls
 * them: each characteristic the stat block holds at five times its value,
 * under the characteristic roll's name (Effort for STR, Luck for POW, and
 * so on; `scoreLabel` names the characteristic each of the stat block's
 * slots holds in `gameSystem`), and each skill at the value typed, in the
 * order the token editor lists them. Each roll reads as the same roll on a
 * character's sheet. Its actions give the damage they write as dice; a
 * stat block's attack chance is not a "+N to hit", so no attack roll. A
 * creature follows the same rules as a character in the open d100 rules.
 */
export function horrorD100NpcRolls(statBlock: NpcStatBlock, gameSystem: string): CharacterRolls {
  const abilities: RollOption[] = [];
  const skills: RollOption[] = [];
  const rollNames: Readonly<Record<string, string>> = HORROR_D100_CHARACTERISTIC_ROLLS;

  const scores: Partial<Record<string, unknown>> = { ...statBlock.abilities };
  for (const slot of ABILITY_KEYS) {
    const value = scores[slot];
    const characteristic = scoreLabel(gameSystem, slot);
    const name = Object.prototype.hasOwnProperty.call(rollNames, characteristic) ? rollNames[characteristic] : undefined;
    if (typeof value !== 'number' || !Number.isFinite(value) || name === undefined) continue;
    abilities.push(percentileRoll(horrorD100CharacteristicRollText(name, characteristic, horrorD100CharacteristicRoll(value))));
  }

  // Named as the stat block shows them, first letter raised.
  const typed = Object.entries(statBlock.skills ?? {}).sort(([a], [b]) => a.localeCompare(b));
  for (const [key, value] of typed) {
    const name = key.trim();
    if (typeof value !== 'number' || !Number.isFinite(value) || name === '') continue;
    skills.push(percentileRoll(horrorD100SkillRollText(name.charAt(0).toUpperCase() + name.slice(1), value)));
  }

  return { abilities, skills, savingThrows: [], combat: buildCombatRolls(statBlock, { attacks: false, damage: extractDamageExpressions }), hitDice: [] };
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Game systems for which NPC stat blocks have a modelled roll structure. */
export function systemSupportsNpcRolls(gameSystem: string | null | undefined): boolean {
  return systemEntry(gameSystem).creatureRollsModelled;
}

/**
 * Build the rollable options for an NPC stat block.
 *
 * @param statBlock  The token's stat block, if it has one.
 * @param gameSystem The campaign's game system. The stat block is read as
 *                   game-systems/statBlockSystem.ts says (statBlockReading),
 *                   as 5E's where nothing names a system, which is what the
 *                   stat block structure was designed around and what the
 *                   only seeded content uses.
 *
 * Which system is given which rolls is in game-systems/creatureRolls.ts.
 */
export function buildNpcRolls(
  statBlock: NpcStatBlock | null | undefined,
  gameSystem?: string | null
): CharacterRolls {
  if (!statBlock) return EMPTY_ROLLS;
  return creatureRolls(statBlockReading(gameSystem, statBlock), statBlock);
}
