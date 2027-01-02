/**
 * What the server still has in memory of the maps it has read, and of the
 * rays it has cast over them.
 *
 * Work that waits is to wait with ids and a few flags in hand: whatever is as
 * large as the map is read again once it is its turn. A test has many pieces
 * of work wait and asks what is held meanwhile. Nothing is kept for being
 * watched: a spy would keep each answer it noted, so what is noted here is
 * held weakly.
 *
 * Both are put in place before the modules that use them load:
 *
 *   jest.mock('../../config/prismaClient', () => jest.requireActual('../../__tests__/helpers/heldInMemory').watchedClients());
 *   jest.mock('../../utils/raycasting', () => jest.requireActual('../../__tests__/helpers/heldInMemory').watchedCasts());
 */

import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import type * as prismaClient from '../../config/prismaClient';
import type * as raycasting from '../../utils/raycasting';

/** The columns of a map's row that grow with the map, by whose name each is noted. */
const LARGE_COLUMNS = ['tokens', 'wallSegments', 'lights', 'fogData'] as const;
/** A column with fewer entries than this is not noted: a row of a few tokens may be held. */
const LARGE_FROM = 200;

interface Noted { what: string; made: WeakRef<object> }
let noted: Noted[] = [];
/** The casts begun, by whether each is still under way. */
let casts: Array<{ cast: WeakRef<object>; isOver: boolean }> = [];

const entriesOf = (column: object): number => {
  if (Array.isArray(column)) return column.length;
  const revealed = (column as { revealed?: unknown }).revealed;
  return Array.isArray(revealed) ? revealed.length : 0;
};

function noteRows(answer: unknown): void {
  if (typeof answer !== 'object' || answer === null) return;
  for (const row of Array.isArray(answer) ? answer as unknown[] : [answer]) {
    if (typeof row !== 'object' || row === null) continue;
    for (const what of LARGE_COLUMNS) {
      const column = (row as Record<string, unknown>)[what];
      if (typeof column === 'object' && column !== null && entriesOf(column) >= LARGE_FROM) noted.push({ what, made: new WeakRef(column) });
    }
  }
}

/** config/prismaClient.ts, with every map its clients read noted. */
export function watchedClients(): object {
  const real = jest.requireActual<typeof prismaClient>('../../config/prismaClient');
  const createPrismaClient = (...args: Parameters<typeof real.createPrismaClient>) => real.createPrismaClient(...args).$extends({
    query: {
      map: {
        async $allOperations({ args: asked, query }) {
          const answer: unknown = await query(asked);
          noteRows(answer);
          return answer;
        },
      },
    },
  });
  return { ...real, createPrismaClient };
}

/** utils/raycasting.ts, with every cast begun noted: one that is part done holds its grid of the walls. */
export function watchedCasts(): typeof raycasting {
  const real = jest.requireActual<typeof raycasting>('../../utils/raycasting');
  return {
    ...real,
    *visibilityInSteps(...asked: Parameters<typeof real.visibilityInSteps>) {
      const made = real.visibilityInSteps(...asked);
      const known = { cast: new WeakRef(made), isOver: false };
      casts.push(known);
      const cast = yield* made;
      known.isOver = true;
      return cast;
    },
  };
}

/** Collect all that nothing holds. */
export async function collected(): Promise<void> {
  setFlagsFromString('--expose-gc');
  // What has just been let go of may be held by the step it was let go in.
  for (let i = 0; i < 3; i += 1) {
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    runInNewContext('gc()');
  }
}

/** What is in memory now, once all that nothing holds has been collected. */
export interface Held {
  /** How many large columns of maps, by their names: a row read whole counts for each it has. */
  columns: Record<string, number>;
  /** How many casts that are part done. */
  casts: number;
  /** The whole heap, in megabytes. */
  heapMb: number;
}

export async function heldNow(): Promise<Held> {
  await collected();
  const columns: Record<string, number> = {};
  for (const { what, made } of noted) if (made.deref() !== undefined) columns[what] = (columns[what] ?? 0) + 1;
  return {
    columns,
    casts: casts.filter(({ cast, isOver }) => !isOver && cast.deref() !== undefined).length,
    heapMb: process.memoryUsage().heapUsed / 1024 / 1024,
  };
}

/** Forget what was noted, so that what a test asks about is what it did. */
export function noteAfresh(): void {
  noted = [];
  casts = [];
}
