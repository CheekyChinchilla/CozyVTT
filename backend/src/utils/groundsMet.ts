/**
 * Whether the ground a light reaches shares any with what somebody looks out
 * on, as it was answered before (litGround.ts), for as long as the sight is
 * kept (spirit-layer.ts): a move of one token asks it again of every light and
 * every other token. The answers of the sights asked about longest ago are let
 * go where all of them take too much.
 */

import { keptInBytes } from './keptInBytes';
import type { Outline } from './outline';

export const GROUNDS_MET_KEPT = { atMostBytes: 4_000_000 };
const kept = keptInBytes(GROUNDS_MET_KEPT);
/** What they take now, in bytes. */
export const groundsMetKept = (): number => kept.bytes();

/** What the answers of one sight take with none in them, and each answer: V8 has room for up to twice as many. */
const SIGHT = 500;
const ANSWER = 90;
/** The answers of one sight, past which it begins again: a light that is gone leaves its own behind in the count. */
const ANSWERS_AT_MOST = 1_000;

interface Answers { of: WeakMap<Outline, boolean>; count: number; forget: () => void }
const answers = new Map<Outline, Answers>();

export interface Met {
  /** Whether it shares any with what this light reaches, or undefined where that has not been asked. */
  known(reach: Outline): boolean | undefined;
  note(reach: Outline, isShared: boolean): void;
}

/** What was answered of a sight. Of one that is not kept itself, the answers last as long as what this gives. */
export function metBy(sight: Outline, isKept: boolean): Met {
  const those = answers.get(sight) ?? { of: new WeakMap<Outline, boolean>(), count: 0, forget: () => {} };
  const keep = () => {
    those.forget();
    answers.delete(sight);
    answers.set(sight, those);
    those.forget = kept.keep(SIGHT + those.count * ANSWER, () => { answers.delete(sight); });
  };
  if (isKept) keep();
  return {
    known: (reach) => those.of.get(reach),
    note(reach, isShared) {
      if (those.count >= ANSWERS_AT_MOST) Object.assign(those, { of: new WeakMap<Outline, boolean>(), count: 0 });
      if (!those.of.has(reach)) those.count += 1;
      those.of.set(reach, isShared);
      // Let go of meanwhile, it is not taken in again: another may have its place.
      if (answers.get(sight) === those) keep();
    },
  };
}

/** The sight is kept no longer. */
export function letMetGo(sight: Outline): void {
  answers.get(sight)?.forget();
  answers.delete(sight);
}
