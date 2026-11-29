/**
 * Holds a package file to the format (schema.ts) a part at a time, and
 * stops at the most issues a refusal lists.
 *
 * Zod makes an issue for every value that is wrong, so a file of a million
 * wrong values handed to it whole costs hundreds of megabytes before
 * anything can stop it. Here each schema looks only at its own keys and at
 * how long its lists are; what a list holds is then checked one entry at a
 * time, the outer parts before the inner, until there are enough issues.
 * A file with none has the format's shape.
 */

import type { z } from 'zod';
import type { JsonValue } from './canonical';
import { PACKAGE_MAX_LOOKUPS } from '../game-systems/sheetLimits';
import { PACKAGE_PIECES } from './schema';

export interface ShapeIssue {
  /** Where in the file, from its top. */
  readonly path: PropertyKey[];
  readonly issue: z.core.$ZodIssue;
}

type JsonObject = { [key: string]: JsonValue };

const isObject = (value: JsonValue | undefined): value is JsonObject =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** The value under a key of the file's own; undefined when it is not an object or has no such key. */
function member(value: JsonValue | undefined, key: string): JsonValue | undefined {
  return isObject(value) && Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;
}

/** A list's entries; none when the value is no list. */
const entries = (value: JsonValue | undefined): JsonValue[] => (Array.isArray(value) ? value : []);

class Shape {
  readonly found: ShapeIssue[] = [];

  constructor(private readonly limit: number) {}

  get full(): boolean {
    return this.found.length >= this.limit;
  }

  /** Whether `value` passes `schema`; its issues are kept, up to the limit. */
  check(schema: z.ZodType, value: JsonValue, path: PropertyKey[]): boolean {
    if (this.full) return false;
    const result = schema.safeParse(value);
    if (result.success) return true;
    for (const issue of result.error.issues) {
      if (this.full) break;
      this.found.push({ path: [...path, ...issue.path], issue });
    }
    return false;
  }

  /** Each entry of a list against `schema`, and then whatever `inner` checks inside it. */
  each(schema: z.ZodType, list: JsonValue | undefined, path: PropertyKey[], inner?: (entry: JsonValue, at: PropertyKey[]) => void): void {
    entries(list).some((entry, index) => {
      const at = [...path, index];
      this.check(schema, entry, at);
      if (!this.full) inner?.(entry, at);
      return this.full;
    });
  }
}

/** What stops `root` having the format's shape: at most `limit` issues, the outer parts' first. */
export function shapeIssues(root: JsonValue, limit: number): ShapeIssue[] {
  const shape = new Shape(limit);
  shape.check(PACKAGE_PIECES.package, root, []);

  shape.each(PACKAGE_PIECES.section, member(member(root, 'sheet'), 'sections'), ['sheet', 'sections'], (section, at) => {
    const type = member(section, 'type');
    if (type === 'group') shape.each(PACKAGE_PIECES.field, member(section, 'fields'), [...at, 'fields']);
    if (type === 'table') {
      shape.each(PACKAGE_PIECES.column, member(section, 'columns'), [...at, 'columns']);
      shape.each(PACKAGE_PIECES.fixedRow, member(section, 'fixedRows'), [...at, 'fixedRows']);
    }
  });

  shape.each(PACKAGE_PIECES.condition, member(member(root, 'table'), 'conditions'), ['table', 'conditions']);

  const lookups = member(root, 'lookups');
  // More lookups than a package may have are refused by their number, above, and not read one by one.
  if (isObject(lookups) && Object.keys(lookups).length <= PACKAGE_MAX_LOOKUPS) {
    Object.keys(lookups).some((id) => {
      const at = ['lookups', id];
      if (shape.check(PACKAGE_PIECES.lookup, lookups[id], at)) shape.each(PACKAGE_PIECES.lookupRow, lookups[id], at);
      return shape.full;
    });
  }

  shape.each(PACKAGE_PIECES.preset, member(root, 'presets'), ['presets']);

  const creatures = member(root, 'creatures');
  if (creatures !== undefined) {
    shape.check(PACKAGE_PIECES.creatures, creatures, ['creatures']);
    shape.each(PACKAGE_PIECES.creatureSection, member(creatures, 'sections'), ['creatures', 'sections'], (section, at) => {
      const type = member(section, 'type');
      if (type === 'group') shape.each(PACKAGE_PIECES.creatureField, member(section, 'fields'), [...at, 'fields']);
      if (type === 'table') {
        shape.each(PACKAGE_PIECES.column, member(section, 'columns'), [...at, 'columns']);
        shape.each(PACKAGE_PIECES.fixedRow, member(section, 'fixedRows'), [...at, 'fixedRows']);
      }
    });
    shape.each(PACKAGE_PIECES.creatureText, member(creatures, 'texts'), ['creatures', 'texts']);
  }
  return shape.found;
}
