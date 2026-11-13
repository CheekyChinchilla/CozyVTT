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
 * Each game system has its own (game-systems/creatureRolls.ts). This
 * previously applied 5E maths to every system, so a Horror d100 NPC was offered 1d20 + ability modifier rolls
 * for a game that has neither d20s nor ability modifiers. Systems without a
 * derived model now return no options and the caller falls back to the
 * free-form custom roll input, which is honest rather than confidently wrong.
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
import { systemEntry } from '@/game-systems/registry';
import { creatureRolls } from '@/game-systems/creatureRolls';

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

// ---------------------------------------------------------------------------
// Combat extraction — shared by the d20 systems
// ---------------------------------------------------------------------------

type ActionEntry = { name: string; description: string };

function buildCombatRolls(statBlock: NpcStatBlock): RollOption[] {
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
      const atkBonus = extractAttackBonus(description);
      if (atkBonus !== null) {
        combat.push({
          label:             `${name} (Attack ${formatModifier(atkBonus)})`,
          expression:        `1d20${formatModifier(atkBonus)}`,
          purpose:           `${name} Attack`,
          supportsAdvantage: true,
        });
      }

      // Damage rolls — every dice expression in the description, in order.
      const dice = extractDiceExpressions(description);
      if (dice.length === 0) continue;

      // If there's an attack, the first die is typically primary damage.
      // If there's no attack (e.g. a save-for-half AoE), all dice are damage.
      dice.forEach((expr, idx) => {
        if (!isValidDiceExpression(expr)) return;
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
 * @param gameSystem The campaign's game system. With none, or one CozyVTT
 *                   does not know, the rolls are 5E's, which is what the
 *                   stat block structure was designed around and what the
 *                   only seeded content uses.
 *
 * Horror d100 returns no options: it uses d100 skills, with no ability-modifier
 * or proficiency concept, so there is nothing correct to offer from this data.
 * Callers fall back to the custom roll input. Which system is given which
 * rolls is in game-systems/creatureRolls.ts.
 */
export function buildNpcRolls(
  statBlock: NpcStatBlock | null | undefined,
  gameSystem?: string | null
): CharacterRolls {
  if (!statBlock) return EMPTY_ROLLS;
  return creatureRolls(gameSystem, statBlock);
}
