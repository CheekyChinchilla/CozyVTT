// ============================================
// What the console says of a part of the map that could not be drawn: once
// while the same error repeats frame after frame, and again after the part
// has been drawn in between.
// ============================================

import { errorSummary } from '@/utils/errors';

export interface DrawFailures {
  /** The part was drawn: the next failure is news. */
  drawn(part: string): void;
  /** The part could not be drawn. */
  failed(part: string, error: unknown): void;
}

export function createDrawFailures(): DrawFailures {
  const said = new Map<string, string>();
  return {
    drawn: (part) => { said.delete(part); },
    failed(part, error) {
      const summary = errorSummary(error);
      if (said.get(part) === summary) return;
      said.set(part, summary);
      console.error(`The map's ${part} could not be drawn:`, summary);
    },
  };
}
