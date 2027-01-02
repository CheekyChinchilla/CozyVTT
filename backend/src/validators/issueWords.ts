/**
 * What the server says of a value that does not fit a schema, where the
 * schema has no words of its own for it. Loading this module sets the words
 * for every schema: each reads on from its field's name ("Can be at most
 * 5,000 characters"), and utils/rules/fieldInWords.ts makes the sentence.
 */

import { z } from 'zod';

const count = (value: number | bigint | Date): string =>
  value instanceof Date ? value.toISOString() : value.toLocaleString('en-US', { maximumFractionDigits: 20 });

const many = (value: number | bigint, one: string, more: string): string => `${count(value)} ${Number(value) === 1 ? one : more}`;

const LISTS: ReadonlySet<string> = new Set(['array', 'set', 'map']);

const verb = (origin: string): string => (LISTS.has(origin) ? 'hold' : 'be');

/** How long a thing is, in the unit its kind is measured by; null for a number, which is only so large. */
function length(origin: string, value: number | bigint): string | null {
  if (origin === 'string') return many(value, 'character', 'characters');
  if (LISTS.has(origin)) return many(value, 'entry', 'entries');
  if (origin === 'file') return many(value, 'byte', 'bytes');
  return null;
}

/** A kind of value, as a person would name it. */
const KINDS: ReadonlyMap<string, string> = new Map([
  ['string', 'text'],
  ['number', 'a number'],
  ['int', 'a whole number'],
  ['bigint', 'a whole number'],
  ['boolean', 'true or false'],
  ['array', 'a list'],
  ['tuple', 'a list'],
  ['object', 'an object'],
  ['record', 'an object'],
  ['date', 'a date'],
  ['null', 'null'],
]);

const FORMATS: ReadonlyMap<string, string> = new Map([
  ['uuid', 'a UUID'],
  ['guid', 'a UUID'],
  ['url', 'a web address'],
  ['email', 'an email address'],
  ['datetime', 'a date and time'],
  ['date', 'a date'],
]);

/** The most names or choices a reason lists, and the most of each. */
const NAMES_LISTED = 12;
const LONGEST_NAME = 60;

const listed = (names: readonly unknown[]): string => {
  const shown = names.slice(0, NAMES_LISTED).map((name) => String(name).slice(0, LONGEST_NAME)).join(', ');
  return names.length > NAMES_LISTED ? `${shown} and ${names.length - NAMES_LISTED} more` : shown;
};

/** What is wrong with a value, to be read on from its field's name. */
function reasonFor(issue: z.core.$ZodRawIssue): string {
  switch (issue.code) {
    case 'invalid_type': {
      if (issue.input === undefined) return 'Must be given';
      const kind = KINDS.get(issue.expected);
      return kind ? `Must be ${kind}` : 'Is not the kind of value it can be';
    }
    case 'too_big': {
      const most = length(issue.origin, issue.maximum);
      if (issue.exact) return `Must ${verb(issue.origin)} exactly ${most ?? count(issue.maximum)}`;
      if (most) return `Can ${verb(issue.origin)} at most ${most}`;
      return issue.inclusive === false ? `Must be less than ${count(issue.maximum)}` : `Can be at most ${count(issue.maximum)}`;
    }
    case 'too_small': {
      const least = length(issue.origin, issue.minimum);
      if (issue.exact) return `Must ${verb(issue.origin)} exactly ${least ?? count(issue.minimum)}`;
      if (least && Number(issue.minimum) === 1) return 'Cannot be empty';
      if (least) return `Must ${verb(issue.origin)} at least ${least}`;
      return issue.inclusive === false ? `Must be more than ${count(issue.minimum)}` : `Must be at least ${count(issue.minimum)}`;
    }
    case 'invalid_format': {
      const format = FORMATS.get(issue.format);
      return format ? `Must be ${format}` : 'Is not written the way it has to be';
    }
    case 'not_multiple_of':
      return `Must be a multiple of ${count(issue.divisor)}`;
    case 'invalid_value':
      return issue.values.length === 1 ? `Must be ${listed(issue.values)}` : `Must be one of: ${listed(issue.values)}`;
    case 'unrecognized_keys':
      return `Has something in it that has no place there: ${listed(issue.keys)}`;
    case 'invalid_key':
      return 'Has a name in it that it cannot have';
    case 'invalid_element':
      return 'Has an entry it cannot have';
    case 'invalid_union':
      return Array.isArray(issue.options) && issue.options.length > 0 ? `Must be one of: ${listed(issue.options)}` : 'Is not one of the things it can be';
    default:
      return 'Is not valid';
  }
}

z.config({ localeError: reasonFor });
