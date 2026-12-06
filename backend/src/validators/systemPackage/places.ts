/**
 * Where a refused file's issue is, as a person reads it: each section and
 * part named by its title and id, `Makings (makings) \u203a Grit (grit) \u203a
 * default`, beside the path a script reads, `sheet.sections.1.fields.0.default`.
 *
 * The path is written by issues.ts; this reads it back a step at a time
 * against the file the administrator sent, and only once the file has been
 * refused for something past the JSON parse, so the text is JSON no larger
 * and nesting no deeper than a package may. A title is shown only where it
 * is a text a label may be, with nothing in it a person cannot see; an id
 * only where it is written as an id is. Anything else is named by its
 * position, counted from 1. The place is never logged.
 */

import { parseJsonExactly } from '../../utils/jsonExact';
import { holdsUnseen } from '../../utils/unseenText';
import { PACKAGE_LABEL_MAX } from '../game-systems/sheetLimits';
import type { PackageIssue } from './issues';

/** An issue with the place a person reads it by; empty for the file as a whole. */
export interface PlacedPackageIssue extends PackageIssue {
  place: string;
}

/** Between the steps of a place. */
const BETWEEN = ' \u203a ';

/** The most characters of a place, before the mark that it was cut. */
const PLACE_MAX = 500;

/** Lists of parts a place names each entry of without the list's key: the sheet's and a creature's sections, and what they hold. */
const NAMED_QUIETLY: ReadonlySet<string> = new Set(['sections', 'fields', 'columns', 'fixedRows', 'options']);

/** Lists a place names each entry of after the list's key. */
const NAMED_AFTER_KEY: ReadonlySet<string> = new Set(['presets', 'conditions', 'texts']);

/** An id as the format writes one: a part's, a preset's or a creature list's. */
const ID = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

const isObject = (value: Json | undefined): value is { [key: string]: Json } =>
  value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value);

const own = (value: Json | undefined, key: string): Json | undefined =>
  isObject(value) && Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;

/** A title a person can be shown: a text a label may be, not blank, with nothing in it they cannot see. */
function shownTitle(value: Json | undefined): string | null {
  if (typeof value !== 'string' || value.trim() === '' || value.length > PACKAGE_LABEL_MAX * 2) return null;
  if ([...value].length > PACKAGE_LABEL_MAX || holdsUnseen(value)) return null;
  return value;
}

const shownId = (value: Json | undefined): string | null => (typeof value === 'string' && ID.test(value) ? value : null);

/** What an entry of the list `key` is called: its title and its id, either, or null for neither. */
function nameOf(key: string, item: Json | undefined): string | null {
  let title: string | null;
  let id: string | null;
  switch (key) {
    case 'presets':
      title = shownTitle(own(item, 'label'));
      id = shownId(own(item, 'name'));
      break;
    case 'conditions':
      title = shownTitle(own(item, 'name'));
      id = null;
      break;
    case 'texts':
      title = shownTitle(own(item, 'title'));
      id = shownId(own(item, 'list'));
      break;
    case 'fixedRows': {
      const labels = own(item, 'labels');
      const first = isObject(labels) ? Object.values(labels)[0] : undefined;
      title = shownTitle(first);
      id = shownId(own(item, 'id'));
      break;
    }
    default:
      title = shownTitle(own(item, 'title')) ?? shownTitle(own(item, 'label'));
      id = shownId(own(item, 'id'));
  }
  if (title !== null && id !== null) return `${title} (${id})`;
  return title ?? id;
}

/** The steps of a path as issues.ts writes it: keys and positions with dots between them, a key of the file's own in quotes. */
const stepsOf = (path: string): string[] => path.match(/"[^"]*"|[^.]+/g) ?? [];

const POSITION = /^\d+$/;

/** The place of `path` in the file `root`; `root` undefined names every step as it is written. */
function placeOf(path: string, root: Json | undefined): string {
  const steps = stepsOf(path);
  const parts: string[] = [];
  let value: Json | undefined = root;
  for (let at = 0; at < steps.length; at++) {
    const step = steps[at];
    const next = steps[at + 1];
    // A key of the file's own, or a step the file does not have: the rest is named as it is written.
    if (value === undefined || step.startsWith('"')) {
      parts.push(POSITION.test(step) ? `entry ${Number(step) + 1}` : step);
      value = undefined;
      continue;
    }
    if (at === 0 && step === 'sheet' && next === 'sections') {
      value = own(value, step);
      continue;
    }
    const list = own(value, step);
    if ((NAMED_QUIETLY.has(step) || NAMED_AFTER_KEY.has(step)) && next !== undefined && POSITION.test(next) && Array.isArray(list)) {
      const item: Json | undefined = list[Number(next)];
      if (NAMED_AFTER_KEY.has(step)) parts.push(step);
      parts.push(nameOf(step, item) ?? `${step} ${Number(next) + 1}`);
      value = item;
      at++;
      continue;
    }
    if (POSITION.test(step) && Array.isArray(value)) {
      parts.push(`entry ${Number(step) + 1}`);
      value = value[Number(step)];
      continue;
    }
    parts.push(step);
    value = own(value, step);
  }
  const text = parts.join(BETWEEN);
  return text.length > PLACE_MAX ? `${text.slice(0, PLACE_MAX)}...` : text;
}

/**
 * The issues of a refused file, each with its place. `bytes` is the file the
 * reader refused; it is read again only where an issue is somewhere inside
 * it, and a file that cannot be read gives places named step by step.
 */
export function placedIssues(issues: readonly PackageIssue[], bytes: Buffer): PlacedPackageIssue[] {
  let root: Json | undefined;
  if (issues.some((issue) => issue.path !== '')) {
    try {
      root = parseJsonExactly(bytes.toString('utf8').replace(/^\ufeff/, '')) as Json;
    } catch {
      root = undefined;
    }
  }
  return issues.map((issue) => ({ path: issue.path, place: issue.path === '' ? '' : placeOf(issue.path, root), reason: issue.reason }));
}
