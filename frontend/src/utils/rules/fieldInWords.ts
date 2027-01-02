/**
 * A field the server refused, in the words of the person who filled it in.
 *
 * The server names a field by its place in what was sent
 * (`statBlock.traits.0.description`) and says what is wrong with it. Its own
 * answers and the page, for the fields of a sheet, make the same sentence
 * from the two. This file is the same in both projects.
 */

import { findSkill } from './fifthEdition';

/** Parts of a stored path a player never sees: the ability or skill under them is named alone. */
const UNSAID_PARTS = new Set(['abilities', 'stats', 'attributes', 'skills']);

/** Words written in capitals. */
const ACRONYMS = new Set(['ac', 'cha', 'con', 'dc', 'dex', 'hp', 'id', 'int', 'str', 'url', 'wis', 'xp']);

/** The most of one part that is repeated: a name the sender made up may be any length. */
const LONGEST_PART = 60;

/** One part of a stored path in words; a skill by the label the sheet shows for it. */
function partInWords(part: string, parent: string | undefined): string {
  if (/^\d+$/.test(part)) return String(Number(part) + 1);
  const skill = parent === 'skills' ? findSkill(part) : null;
  if (skill) return skill.label;
  const shown = part.length > LONGEST_PART ? `${part.slice(0, LONGEST_PART)}…` : part;
  return shown
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(' ')
    .map((word) => (ACRONYMS.has(word) ? word.toUpperCase() : word))
    .join(' ');
}

const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * A field's stored path in a player's words: `stats.strength.modifier` reads
 * "Strength modifier", `hitDice.0.remaining` "Hit dice 1 remaining",
 * `spellcasting.spellAttackBonus.bonus` "Spellcasting spell attack bonus".
 */
export function fieldInWords(path: string): string {
  const parts = path.split('.').filter((part) => part !== '');
  const words = parts
    .map((part, i) => (UNSAID_PARTS.has(part) ? '' : partInWords(part, parts[i - 1])))
    .join(' ')
    .split(' ')
    .filter((word, i, all) => word !== '' && word.toLowerCase() !== all[i - 1]?.toLowerCase())
    .join(' ');
  return capital(words);
}

/** A reason that says something of its field, and so reads on from the field's name. */
const SAYS_OF_THE_FIELD = /^(?:Can|Cannot|Must|Is|Has|Needs)\b/i;

/** Whether `reason` reads on from the name of its field ("Must be a number"), and is no sentence by itself. */
export const saysOfTheField = (reason: string): boolean => SAYS_OF_THE_FIELD.test(reason);

/**
 * The sentence for a refused field: "Token notes can be at most 5,000
 * characters". A reason that is a sentence of its own follows the field's
 * name after a colon, or stands alone where it names the field itself; so
 * does one about no field in particular.
 */
export function fieldSentence(path: string, reason: string): string {
  const field = fieldInWords(path);
  if (!field || reason.toLowerCase().startsWith(field.toLowerCase())) return capital(reason);
  return saysOfTheField(reason) ? `${field} ${reason.charAt(0).toLowerCase()}${reason.slice(1)}` : `${field}: ${reason}`;
}
