/**
 * The starting sheets of a game system package, held to the schema a sheet
 * of the package is saved by (game-systems/packageSchema.ts): a preset
 * holds only what a sheet stores, so nothing in one is refused or dropped
 * the first time a character made from it is saved.
 *
 * A preset is checked a key at a time, and a list or a table a row at a
 * time, so one full of wrong values is given up on at the most issues a
 * refusal lists. This runs last, once the package's formulas have been
 * read.
 */

import type { z } from 'zod';
import { sheetSchemaOf, type SheetPiece } from '../../game-systems/packageSchema';
import type { JsonValue } from './canonical';
import { Issues, type PackageIssue } from './issues';
import { holds, zodReason, SHAPE_REASONS } from './reasons';
import { packageParts } from './parts';
import type { SystemPackage } from './schema';

const count = (value: number): string => value.toLocaleString('en-US');

const REASONS = {
  noPart: 'The sheet has no part with this id.',
  computed: 'A computed field is worked out, so a starting sheet holds no value for it.',
  player: 'A starting sheet names no player: the name is that of whoever makes the character.',
  gmOnly: 'A starting sheet cannot set a part that is for the GM only.',
  lost: 'A sheet does not store this, so it would be lost when the sheet is saved.',
  noRow: 'The table has no row with this id.',
  list: 'This must be a list.',
  object: 'This must be an object.',
} as const;

/** The key of a sheet that holds its owner's name, which the server writes. */
const PLAYER_NAME = 'playerName';

const isObject = (value: unknown): value is { [key: string]: unknown } =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** What a schema that passed `given` did not keep: each key of an object that is not in what came out. */
function findLost(given: unknown, kept: unknown, path: PropertyKey[], issues: Issues): void {
  if (issues.full) return;
  if (Array.isArray(given) && Array.isArray(kept)) {
    given.forEach((entry, index) => findLost(entry, kept[index], [...path, index], issues));
  } else if (isObject(given) && isObject(kept)) {
    const keptByKey = new Map(Object.entries(kept));
    for (const [key, value] of Object.entries(given)) {
      if (keptByKey.has(key)) findLost(value, keptByKey.get(key), [...path, key], issues);
      else issues.add([...path, key], REASONS.lost);
    }
  }
}

/** Holds `value` to `schema`: its issues in the reader's words, or what the schema would drop of it. */
function check(schema: z.ZodType, value: unknown, path: PropertyKey[], issues: Issues): void {
  if (issues.full) return;
  const result = schema.safeParse(value);
  if (result.success) {
    findLost(value, result.data, path, issues);
    return;
  }
  for (const found of result.error.issues) {
    // A key the schema asks for and the preset does not have.
    const reason = holds(value as JsonValue, found.path) ? zodReason(found) : SHAPE_REASONS.missing;
    issues.add([...path, ...found.path], reason);
  }
}

function checkPiece(piece: SheetPiece, value: unknown, path: PropertyKey[], issues: Issues): void {
  if (piece.kind === 'value') {
    check(piece.schema, value, path, issues);
  } else if (piece.kind === 'rows') {
    if (!Array.isArray(value)) issues.add(path, REASONS.list);
    else if (value.length > piece.most) issues.add(path, `This list can hold at most ${count(piece.most)} entries.`);
    else value.some((row, index) => {
      check(piece.row, row, [...path, index], issues);
      return issues.full;
    });
  } else if (!isObject(value)) {
    issues.add(path, REASONS.object);
  } else {
    Object.entries(value).some(([id, row]) => {
      if (piece.rows.has(id)) check(piece.row, row, [...path, id], issues);
      else issues.add([...path, id], REASONS.noRow);
      return issues.full;
    });
  }
}

/** What stops each preset being a sheet of the package, at most as many issues as a refusal lists. */
export function checkPresets(definition: SystemPackage): PackageIssue[] {
  const presets = definition.presets ?? [];
  if (presets.length === 0) return [];
  const { pieces } = sheetSchemaOf(definition);
  const computed = new Set<string>();
  for (const section of definition.sheet.sections) {
    if (section.type !== 'group') continue;
    for (const field of section.fields) if (field.type === 'computed') computed.add(field.id);
  }

  // A starting sheet is served to everyone who may read the package, so it cannot hold what is kept from all but the GM.
  const gmOnly = new Set<string>();
  for (const { part } of packageParts(definition)) if (part.gmOnly === true && part.type !== 'computed') gmOnly.add(part.id);

  const issues = new Issues();
  presets.some((preset, index) => {
    Object.entries(preset.data).some(([key, value]) => {
      const path = ['presets', index, 'data', key];
      const piece = pieces.get(key);
      if (key === PLAYER_NAME) issues.add(path, REASONS.player);
      else if (gmOnly.has(key)) issues.add(path, REASONS.gmOnly);
      else if (piece !== undefined) checkPiece(piece, value, path, issues);
      else issues.add(path, computed.has(key) ? REASONS.computed : REASONS.noPart);
      return issues.full;
    });
    return issues.full;
  });
  return issues.found;
}
