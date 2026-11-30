/**
 * Reads a game system package from the bytes of its file, and answers with
 * the package or with every reason it is refused.
 *
 * The file is hostile whoever uploads it. It is held to its size, then to
 * being UTF-8, then to its nesting and a first count of its values, before
 * anything parses it, and its text is looked through for a key one object
 * writes twice; then to how many values it holds exactly and how
 * long its lists are; then to the keys and
 * text no package may hold; then to the format, a part at a time (shape.ts,
 * schema.ts); then to what one part says of another (check.ts); then to its
 * formulas, each read by the formula language and held to what it may name
 * (formulas.ts); then to its starting sheets holding only what a sheet of
 * the package stores (presets.ts). Each stage runs only on what
 * the stage before let through, and nothing in the file is run, fetched or
 * put into a reason beyond an id, but for a few characters around the first
 * mistake of a text that is not JSON. Once the format has passed it, what a
 * package leaves out that changes what it means is written into it
 * (defaults.ts), by the rules of a file or of a package already installed.
 *
 * A formula is still the text the file gave when this answers. Reading them
 * proves they can be read; what was read is not kept.
 */

import { isUtf8 } from 'buffer';
import {
  PACKAGE_MAX_AUTHORS, PACKAGE_MAX_BYTES, PACKAGE_MAX_COLUMNS, PACKAGE_MAX_CONDITIONS, PACKAGE_MAX_FIELDS, PACKAGE_MAX_FIXED_ROWS,
  PACKAGE_MAX_LOOKUP_ROWS, PACKAGE_MAX_OPTIONS, PACKAGE_MAX_PRESETS, PACKAGE_MAX_SECTIONS, PACKAGE_MAX_VALUES,
} from '../game-systems/sheetLimits';
import { JSON_DEPTH_MAX, jsonHoldsMoreValuesThan, jsonNestsDeeperThan } from '../../utils/jsonDepth';
import { jsonRepeatedKeys } from '../../utils/jsonRepeatedKeys';
import { canonicalWithChecksum, type JsonValue } from './canonical';
import { checkPackage } from './check';
import { checkFormulas } from './formulas';
import { PACKAGE_ISSUES_LISTED, packageIssue as issue, type PackageIssue } from './issues';
import { writePackageDefaults } from './defaults';
import { checkPresets } from './presets';
import { SHAPE_REASONS, holds, zodReason } from './reasons';
import { PACKAGE_FORMAT, SystemPackageSchema, type SystemPackage } from './schema';
import { shapeIssues, type ShapeIssue } from './shape';
import { parseJsonExactly } from '../../utils/jsonExact';
import { jsonSyntaxFault } from '../../utils/jsonSyntax';

export type { PackageIssue };
export { PACKAGE_ISSUES_LISTED };

export type PackageReadResult =
  | { ok: true; definition: SystemPackage; canonical: string; checksum: string }
  | { ok: false; issues: PackageIssue[] };

const FORBIDDEN_KEYS: readonly string[] = ['__proto__', 'constructor', 'prototype'];

const count = (value: number): string => value.toLocaleString('en-US');

const REASONS = {
  unreadable: 'The file could not be read.',
  tooLarge: `The file is larger than ${PACKAGE_MAX_BYTES / (1024 * 1024)} MB, the most a package can be.`,
  notUtf8: 'The file is not UTF-8 text.',
  tooDeep: `The file nests more than ${JSON_DEPTH_MAX} levels deep, far deeper than a package needs.`,
  notJson: 'The file is not readable JSON.',
  empty: 'The file is empty.',
  tooManyValues: `The file holds more than ${count(PACKAGE_MAX_VALUES)} values, more than a package can use.`,
  repeatedKey: 'This key is written more than once in its object.',
  notObject: 'A package is one JSON object.',
  forbiddenKey: 'A key cannot be named __proto__, constructor or prototype.',
  backslashKey: 'A key cannot hold a backslash.',
  controlCharacter: 'Text cannot hold control characters, apart from line breaks and tabs.',
  brokenUnicode: 'Text cannot hold half of a Unicode surrogate pair.',
  formatCharacter: 'Text cannot hold invisible format characters, such as marks that change the direction of text, or invisible line breaks.',
  notFinite: 'This number is too large to read.',
  format: `This version of CozyVTT reads package format ${PACKAGE_FORMAT}.`,
  formatNumber: `This must be the number ${PACKAGE_FORMAT}.`,
  ...SHAPE_REASONS,
} as const;

/**
 * What a file over the size limit is refused with. A route that stops
 * reading an upload at the limit answers with it, having no bytes to hand
 * the reader.
 */
export const packageTooLarge = (): PackageIssue => issue([], REASONS.tooLarge);

const refused = (issues: PackageIssue[]): PackageReadResult => ({ ok: false, issues: issues.slice(0, PACKAGE_ISSUES_LISTED) });

/** Every control character but the tab, the line feed and the carriage return: both control ranges and delete. */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARACTER = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;

/**
 * Unicode's format characters, which are not seen and change how the text
 * around them is shown or read: the marks, embeddings, overrides and
 * isolates that turn its direction, zero width spaces, the soft hyphen, tag
 * characters and the rest of the category. The zero width joiner and
 * non-joiner are left out: some scripts cannot be written without them,
 * and many emoji are several symbols joined. With them, the two separators
 * that break a line without being seen. A label holding any of these can
 * show as something other than it is.
 */
const FORMAT_CHARACTER = /[^\P{Cf}\u200c\u200d]|[\u2028\u2029]/u;

/** Half of a surrogate pair on its own, which is no character. */
const LONE_SURROGATE = /[\ud800-\udfff]/u;

function textProblem(text: string): string | null {
  if (CONTROL_CHARACTER.test(text)) return REASONS.controlCharacter;
  if (LONE_SURROGATE.test(text)) return REASONS.brokenUnicode;
  if (FORMAT_CHARACTER.test(text)) return REASONS.formatCharacter;
  return null;
}

const isObject = (value: JsonValue): value is { [key: string]: JsonValue } =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Why a key cannot be one of a package; null when it can. No key of the
 * format and no id holds a backslash, so a key that does is refused. The
 * text is read by parseJsonExactly (utils/jsonExact.ts), so a key is the
 * one the file wrote.
 */
function keyProblem(key: string): string | null {
  if (FORBIDDEN_KEYS.includes(key)) return REASONS.forbiddenKey;
  if (key.includes('\\')) return REASONS.backslashKey;
  return textProblem(key);
}

/**
 * What no package may hold, wherever it is: a key named for an object's
 * prototype or holding a backslash, text the database cannot store or a
 * screen should not be sent, and a number JSON.parse read as infinite (1e999). A zero written with a
 * minus sign is made a plain zero on the way, so the package holds the
 * number its canonical text does. The file is nested no
 * deeper than the limit by now, so this walks it as it nests. It stops at
 * the most issues a refusal lists.
 */
function findForbidden(value: JsonValue, path: PropertyKey[], found: PackageIssue[]): void {
  if (found.length >= PACKAGE_ISSUES_LISTED) return;
  if (typeof value === 'string') {
    const problem = textProblem(value);
    if (problem) found.push(issue(path, problem));
  } else if (typeof value === 'number') {
    if (!Number.isFinite(value)) found.push(issue(path, REASONS.notFinite));
  } else if (Array.isArray(value)) {
    // One path, lengthened and shortened as the walk goes, so a value costs nothing to pass.
    for (let index = 0; index < value.length; index++) {
      if (Object.is(value[index], -0)) value[index] = 0;
      path.push(index);
      findForbidden(value[index], path, found);
      path.pop();
    }
  } else if (isObject(value)) {
    for (const key of Object.keys(value)) {
      path.push(key);
      const problem = keyProblem(key);
      if (problem) found.push(issue(path, problem));
      if (Object.is(value[key], -0)) value[key] = 0;
      findForbidden(value[key], path, found);
      path.pop();
    }
  }
}

/** The format's issues as the reader's: an unknown key gets an issue of its own, and a key that is not there is called missing. */
function schemaIssues(shape: readonly ShapeIssue[], root: JsonValue): PackageIssue[] {
  const found: PackageIssue[] = [];
  for (const { path, issue: zodIssue } of shape) {
    if (found.length >= PACKAGE_ISSUES_LISTED) break;
    if (zodIssue.code === 'unrecognized_keys') {
      for (const key of zodIssue.keys.slice(0, PACKAGE_ISSUES_LISTED)) found.push(issue([...path, key], REASONS.unknownKey));
    } else if (!holds(root, path)) {
      found.push(issue(path, REASONS.missing));
    } else {
      found.push(issue(path, zodReason(zodIssue)));
    }
  }
  return found;
}

/**
 * The longest list the format has. A file with a longer one anywhere is
 * refused before the format is looked at.
 */
export const PACKAGE_LONGEST_LIST = Math.max(
  PACKAGE_MAX_AUTHORS, PACKAGE_MAX_COLUMNS, PACKAGE_MAX_CONDITIONS, PACKAGE_MAX_FIELDS, PACKAGE_MAX_FIXED_ROWS,
  PACKAGE_MAX_LOOKUP_ROWS, PACKAGE_MAX_OPTIONS, PACKAGE_MAX_PRESETS, PACKAGE_MAX_SECTIONS,
);

/**
 * The most keys an object of the format has: a starting sheet holds a value
 * for each field and each section at most.
 */
export const PACKAGE_WIDEST_OBJECT = PACKAGE_MAX_FIELDS + PACKAGE_MAX_SECTIONS;

const tooLong = `No list in a package holds more than ${count(PACKAGE_LONGEST_LIST)} entries.`;
const tooWide = `No object in a package holds more than ${count(PACKAGE_WIDEST_OBJECT)} keys.`;

/**
 * The first list longer than the format's longest, or object wider than its
 * widest. The file nests no deeper than its limit, so this walks it as it
 * nests, and it goes into nothing that is itself too large.
 */
function oversized(value: JsonValue, path: PropertyKey[]): PackageIssue | null {
  if (Array.isArray(value)) {
    if (value.length > PACKAGE_LONGEST_LIST) return issue(path, tooLong);
    for (let index = 0; index < value.length; index++) {
      const item = value[index];
      const found = item !== null && typeof item === 'object' ? oversized(item, [...path, index]) : null;
      if (found) return found;
    }
  } else if (isObject(value)) {
    const keys = Object.keys(value);
    if (keys.length > PACKAGE_WIDEST_OBJECT) return issue(path, tooWide);
    for (const key of keys) {
      const item = value[key];
      const found = item !== null && typeof item === 'object' ? oversized(item, [...path, key]) : null;
      if (found) return found;
    }
  }
  return null;
}

/**
 * Whether the file holds more than a package can use: more values in all
 * than the limit, a list longer than any the format has, or an object
 * wider than any. Every later
 * stage costs time and memory by the value, so this one counts them first,
 * with a list of its own and nothing kept for each.
 */
function sizeIssue(root: JsonValue): PackageIssue | null {
  let values = 1;
  let large = false;
  const pending: JsonValue[] = [root];
  /** Counts a value, and keeps it to look inside when it holds more; false once there are too many. */
  const take = (value: JsonValue): boolean => {
    if (++values > PACKAGE_MAX_VALUES) return false;
    if (value !== null && typeof value === 'object') pending.push(value);
    return true;
  };
  while (pending.length > 0) {
    const value = pending.pop() as JsonValue;
    if (Array.isArray(value)) {
      if (value.length > PACKAGE_LONGEST_LIST) large = true;
      for (const item of value) if (!take(item)) return issue([], REASONS.tooManyValues);
    } else if (isObject(value)) {
      let keys = 0;
      for (const key in value) {
        keys++;
        if (!take(value[key])) return issue([], REASONS.tooManyValues);
      }
      if (keys > PACKAGE_WIDEST_OBJECT) large = true;
    }
  }
  return large ? oversized(root, []) : null;
}

/**
 * Why a text JSON.parse refused is no package: where its first mistake is,
 * by line and column, with the few characters of the line around it, so a
 * person writing the file by hand can find it. The text is no larger and
 * nests no deeper than a package may by now, and is read once more to find
 * the place (utils/jsonSyntax.ts).
 */
function notJsonReason(text: string): string {
  if (text.trim() === '') return REASONS.empty;
  const fault = jsonSyntaxFault(text);
  if (fault === null) return REASONS.notJson;
  const where = `line ${count(fault.line)} at column ${count(fault.column)}`;
  if (fault.offset >= text.length) return `The file is not readable JSON: it ends on ${where} before it is complete.`;
  return `The file is not readable JSON. The first mistake is on ${where}${fault.excerpt === '' ? '.' : `: ${fault.excerpt}`}`;
}

function read(bytes: Buffer): PackageReadResult {
  if (!Buffer.isBuffer(bytes)) return refused([issue([], REASONS.unreadable)]);
  if (bytes.length > PACKAGE_MAX_BYTES) return refused([issue([], REASONS.tooLarge)]);
  if (!isUtf8(bytes)) return refused([issue([], REASONS.notUtf8)]);

  // A byte order mark is not part of the JSON.
  const text = bytes.toString('utf8').replace(/^\ufeff/, '');
  if (jsonNestsDeeperThan(text, JSON_DEPTH_MAX)) return refused([issue([], REASONS.tooDeep)]);
  // That many commas separate more values than a package may hold. Counted
  // on the text, so a file of nothing but small values is never parsed; the
  // exact count is made once it is (sizeIssue).
  if (jsonHoldsMoreValuesThan(text, PACKAGE_MAX_VALUES)) return refused([issue([], REASONS.tooManyValues)]);

  // Looked for in the text, which is all that shows them: JSON.parse keeps
  // the last of a key's values and drops the rest, so two files that differ
  // in a dropped one would be one package with one checksum. The text is no
  // deeper than the limit by now. An object wider than the format's widest
  // is not looked at past that many keys; its width refuses it below
  // (sizeIssue). What is found is believed once the text is known to be JSON.
  const repeated = jsonRepeatedKeys(text, { maxDepth: JSON_DEPTH_MAX, maxKeys: PACKAGE_WIDEST_OBJECT, listed: PACKAGE_ISSUES_LISTED });

  let root: JsonValue;
  try {
    root = parseJsonExactly(text);
  } catch {
    return refused([issue([], notJsonReason(text))]);
  }
  if (repeated.length > 0) return refused(repeated.map((path) => issue(path, REASONS.repeatedKey)));
  return readParsed(root);
}

/**
 * Whether a parsed value nests more than `max` deep, or holds something
 * JSON has no way to write. Walked with a list of its own, so a value of
 * any depth is measured and never recursed into.
 */
function nestsDeeperThanOrIsNotJson(root: unknown, max: number): 'deep' | 'notJson' | null {
  const pending: { value: unknown; depth: number }[] = [{ value: root, depth: 0 }];
  let seen = 0;
  while (pending.length > 0) {
    const { value, depth } = pending.pop() as { value: unknown; depth: number };
    // A value that holds itself never ends; a package holds far fewer values than this.
    if (++seen > PACKAGE_MAX_VALUES * 2) return 'deep';
    if (value === null || typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') continue;
    if (typeof value !== 'object') return 'notJson';
    if (depth >= max) return 'deep';
    if (Array.isArray(value)) {
      for (const item of value as unknown[]) pending.push({ value: item, depth: depth + 1 });
    } else {
      const prototype: unknown = Object.getPrototypeOf(value);
      if (prototype !== Object.prototype && prototype !== null) return 'notJson';
      for (const key of Object.keys(value)) pending.push({ value: (value as Record<string, unknown>)[key], depth: depth + 1 });
    }
  }
  return null;
}

/** Every stage that reads the package itself, on what JSON.parse gave, nested no deeper than the limit. */
function readParsed(root: JsonValue, stored = false): PackageReadResult {
  if (!isObject(root)) return refused([issue([], REASONS.notObject)]);

  const size = sizeIssue(root);
  if (size) return refused([size]);

  const forbidden: PackageIssue[] = [];
  findForbidden(root, [], forbidden);
  if (forbidden.length > 0) return refused(forbidden);

  // Another format may share nothing with this one, so a file that names one
  // is told only that.
  if (Object.prototype.hasOwnProperty.call(root, 'cozyVttPackage') && root.cozyVttPackage !== PACKAGE_FORMAT) {
    return refused([issue(['cozyVttPackage'], typeof root.cozyVttPackage === 'number' ? REASONS.format : REASONS.formatNumber)]);
  }

  const shape = shapeIssues(root, PACKAGE_ISSUES_LISTED);
  if (shape.length > 0) return refused(schemaIssues(shape, root));

  // The file has the format's shape, so the whole schema passes it and
  // makes no issue; it is asked for the package as its type.
  const parsed = SystemPackageSchema.safeParse(root);
  if (!parsed.success) {
    return refused(schemaIssues(parsed.error.issues.slice(0, PACKAGE_ISSUES_LISTED).map((found) => ({ path: found.path, issue: found })), root));
  }
  // What the package leaves out is written in, by the rules it is read under, before anything holds it to them.
  writePackageDefaults(parsed.data, stored ? 'stored' : 'file');

  const issues = checkPackage(parsed.data);
  if (issues.length > 0) return refused(issues);

  const formulas = checkFormulas(parsed.data, { stored });
  if (!formulas.ok) return refused(formulas.issues);

  const presets = checkPresets(parsed.data);
  if (presets.length > 0) return refused(presets);

  // The schema is strict and changes nothing, so the definition's values
  // are the file's own with its defaults written in (defaults.ts), and its
  // canonical text is theirs. The checksum is remembered for the
  // definition: its registry entry asks for it next.
  return { ok: true, definition: parsed.data, ...canonicalWithChecksum(parsed.data) };
}

function readStored(definition: unknown): PackageReadResult {
  const unfit = nestsDeeperThanOrIsNotJson(definition, JSON_DEPTH_MAX);
  if (unfit === 'deep') return refused([issue([], REASONS.tooDeep)]);
  if (unfit === 'notJson') return refused([issue([], REASONS.unreadable)]);
  // A rule added after a package was installed applies to imports and
  // updates only: a stored package is read by the rules it was installed
  // under, so its sheets are never closed by a check written later.
  return readParsed(definition as JsonValue, true);
}

/**
 * A package already parsed, as a stored row holds one, read by every stage
 * but those about a file's bytes and text: its size, its encoding, the
 * nesting and first count made on the text, and the look for a key written
 * twice, which no parsed value holds. The value is held to the same
 * nesting and the same count of values instead, so what a file's package
 * passes, its stored copy passes, however long its text is written out
 * again (`1e8` in a file is `100000000` in the copy). Answers as
 * readSystemPackage does, and never throws. A zero with a minus sign in the
 * value is made a plain zero in place.
 */
export function readStoredPackage(definition: unknown): PackageReadResult {
  try {
    return readStored(definition);
  } catch {
    return refused([issue([], REASONS.unreadable)]);
  }
}

/**
 * A package file read: the package with its canonical text and checksum, or
 * the issues that refuse it, at most PACKAGE_ISSUES_LISTED of them. It never
 * throws, whatever the bytes are.
 */
export function readSystemPackage(bytes: Buffer): PackageReadResult {
  try {
    return read(bytes);
  } catch {
    return refused([issue([], REASONS.unreadable)]);
  }
}
