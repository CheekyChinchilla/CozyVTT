/**
 * A stored roll's breakdown, read for drawing.
 *
 * A breakdown is a JSON column, so its TypeScript type is a promise the
 * database does not keep: a row from an older version, restored from
 * another instance or written by hand can hold anything. Every field the
 * dice log draws is read here, once, and checked; a field that is not what
 * it should be is read as missing, and a group that is not an object at all
 * keeps its place with nothing in it.
 */

import { SUCCESS_COMPARISONS, type CountedFace } from '@/utils/dice-parser';

/** How a group that counts successes counts each die. */
export type CountingTerm =
  | { compare: '>=' | '<='; threshold: number }
  | { compare: '='; faces: CountedFace[] };

/** How one die of a group is drawn: kept or dropped by a keep, or counted by a count. */
export type DieMark = 'kept' | 'dropped' | 'counted' | 'counted twice' | 'not counted';

/** One group of a stored roll, every field checked. */
export type ShownGroup =
  | { type: 'modifier'; value: number | undefined }
  | {
      type: 'dice';
      notation: string | undefined;
      sides: number | undefined;
      /** Every die, in the order rolled; undefined where the row has no list of numbers. */
      results: number[] | undefined;
      kept: number[] | undefined;
      total: number | undefined;
      /** How each of `results` is drawn, by position. */
      marks: DieMark[];
      /** How the group counts successes, or null for a group that adds its dice up. */
      counting: CountingTerm | null;
    }
  /** A group that cannot be read: it keeps its place, so the formula still lines up. */
  | { type: 'unknown' };

export interface ShownBreakdown {
  formula: string | undefined;
  groups: ShownGroup[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** A list of numbers, or undefined if the value is anything else, a list holding anything but numbers included. */
function numbers(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: number[] = [];
  for (const item of value) {
    const read = finite(item);
    if (read === undefined) return undefined;
    out.push(read);
  }
  return out;
}

/** A stored roll's breakdown, every field the dice log draws checked. */
export function readBreakdown(breakdown: unknown): ShownBreakdown {
  if (!isRecord(breakdown)) return { formula: undefined, groups: [] };
  const formula = typeof breakdown.formula === 'string' ? breakdown.formula : undefined;
  const groups = Array.isArray(breakdown.rolls) ? breakdown.rolls.map(readGroup) : [];
  return { formula, groups };
}

function readGroup(group: unknown): ShownGroup {
  if (!isRecord(group)) return { type: 'unknown' };
  if (group.type === 'modifier') return { type: 'modifier', value: finite(group.value) };
  if (group.type !== 'dice') return { type: 'unknown' };
  const results = numbers(group.results);
  const kept = numbers(group.kept);
  const counting = countingTerm(group);
  return {
    type: 'dice',
    notation: typeof group.notation === 'string' ? group.notation : undefined,
    sides: finite(group.sides),
    results,
    kept,
    total: finite(group.total),
    // Which dice counted is worked out from the dice and the rule, by
    // position: a stored `kept` is not trusted for it.
    marks: counting ? (results ?? []).map((face) => COUNTED[successesOf(counting, face)]) : keptMarks(results ?? [], kept),
    counting,
  };
}

const COUNTED = ['not counted', 'counted', 'counted twice'] as const;

/**
 * How a stored group counts successes, or null for one that does not count,
 * or whose rule cannot be read, which is drawn as an ordinary group. Each
 * field is checked: the comparison is one of SUCCESS_COMPARISONS, the
 * number compared with is a whole number, and each listed face is a whole
 * number counting 1 or 2.
 */
export function countingTerm(group: unknown): CountingTerm | null {
  if (!isRecord(group)) return null;
  const compare = SUCCESS_COMPARISONS.find((known) => known === group.compare);
  if (compare === undefined) return null;
  if (compare === '=') {
    const faces = countedFaces(group.faces);
    return faces ? { compare, faces } : null;
  }
  const { threshold } = group;
  return typeof threshold === 'number' && Number.isInteger(threshold) ? { compare, threshold } : null;
}

function countedFaces(value: unknown): CountedFace[] | null {
  if (!Array.isArray(value)) return null;
  const faces: CountedFace[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) return null;
    const { face, counts } = entry;
    if (typeof face !== 'number' || !Number.isInteger(face)) return null;
    if (counts !== 1 && counts !== 2) return null;
    faces.push({ face, counts });
  }
  return faces;
}

/**
 * How many successes a die showing `face` is under `term`: the dice
 * parser's rule, which `storedRoll.test.ts` holds this to roll for roll.
 */
export function successesOf(term: CountingTerm, face: number): 0 | 1 | 2 {
  if (term.compare === '=') return term.faces.find((counted) => counted.face === face)?.counts ?? 0;
  if (term.compare === '>=') return face >= term.threshold ? 1 : 0;
  return face <= term.threshold ? 1 : 0;
}

/**
 * Which of a group's dice it kept, by position. Counted, not looked up by
 * value: with equal values, as [14, 14] keeping one, looking each up marked
 * every one kept and struck none through.
 */
function keptMarks(results: number[], kept: number[] | undefined): DieMark[] {
  if (!kept) return results.map(() => 'kept');
  const left = new Map<number, number>();
  for (const value of kept) left.set(value, (left.get(value) ?? 0) + 1);
  return results.map((value) => {
    const remaining = left.get(value) ?? 0;
    if (remaining === 0) return 'dropped';
    left.set(value, remaining - 1);
    return 'kept';
  });
}
