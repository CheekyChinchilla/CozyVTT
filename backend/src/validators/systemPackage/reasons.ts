/**
 * The reasons for what Zod finds, in the package reader's own words. Zod's
 * message may quote the value it refused, so none of it is used: an issue
 * is put into one of these fixed sentences by its kind. A check that the
 * reader's own schemas raise in their own words (a custom issue) is passed
 * on as it is.
 */

import type { z } from 'zod';
import type { JsonValue } from './canonical';
import type { PackagePath } from './issues';
import { SCHEMA_REASONS } from './schema';

export const SHAPE_REASONS = {
  unknownKey: 'The format has no key of this name.',
  missing: 'This key is missing.',
  other: 'This is not what the format takes here.',
} as const;

const OWN_REASONS: ReadonlySet<string> = new Set(Object.values(SCHEMA_REASONS));

const count = (value: number): string => value.toLocaleString('en-US');

const isObject = (value: JsonValue): value is { [key: string]: JsonValue } =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** Whether the value has anything at `path`. Own keys only. */
export function holds(root: JsonValue, path: PackagePath): boolean {
  let value: JsonValue = root;
  for (const key of path) {
    if (Array.isArray(value)) {
      if (typeof key !== 'number' || key >= value.length) return false;
      value = value[key];
    } else if (isObject(value)) {
      if (typeof key !== 'string' || !Object.prototype.hasOwnProperty.call(value, key)) return false;
      value = value[key];
    } else {
      return false;
    }
  }
  return true;
}

const TYPE_NAMES: ReadonlyMap<string, string> = new Map([
  ['string', 'text'],
  ['number', 'a number'],
  ['int', 'a whole number'],
  ['boolean', 'true or false'],
  ['array', 'a list'],
  ['object', 'an object'],
  ['record', 'an object'],
  ['tuple', 'a list'],
]);

/** The reason for one of Zod's issues, in the reader's words. Nothing of Zod's message, which may quote the file, is used. */
export function zodReason(found: z.core.$ZodIssue): string {
  // A custom issue is one a check in the reader's schemas raised, in its own words.
  if (found.code === 'custom' || OWN_REASONS.has(found.message)) return found.message;
  switch (found.code) {
    case 'invalid_type': {
      const name = TYPE_NAMES.get(found.expected);
      return name ? `This must be ${name}.` : SHAPE_REASONS.other;
    }
    case 'too_big': {
      const most = count(Number(found.maximum));
      if (found.origin === 'string') return `This can be at most ${most} characters long.`;
      if (found.origin === 'array') return `This list can hold at most ${most} entries.`;
      return `This can be at most ${most}.`;
    }
    case 'too_small': {
      const least = Number(found.minimum);
      if (found.origin === 'string') return least === 1 ? 'This cannot be empty.' : `This must be at least ${count(least)} characters long.`;
      if (found.origin === 'array') return `This list needs at least ${count(least)} ${least === 1 ? 'entry' : 'entries'}.`;
      return `This can be no less than ${count(least)}.`;
    }
    case 'invalid_value':
      // The values are the schema's own.
      return `This must be one of: ${found.values.map(String).join(', ')}.`;
    default:
      return SHAPE_REASONS.other;
  }
}
