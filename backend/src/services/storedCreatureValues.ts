/**
 * Every creature on a package, brought to a new version of it: each
 * creature template, token template and token on any map whose stat block
 * is labelled with the package keeps the values the new version takes and
 * has the rest written into its notes and further traits
 * (creatureForVersion in game-systems/creatureValues.ts), under the labels
 * of the version it was stored under.
 *
 * An update or a restore runs it inside its transaction, after the sheets
 * (services/retiredSheetValues.ts), holding the package's row
 * (services/installedGameSystems.ts), so it writes, and its walk is paced
 * by the same deadline. The walk is the one a removal takes
 * (services/statBlockWalk.ts). A preview runs it reading only, to count.
 * A stat block the new version would not take as brought undoes the whole
 * change (CreatureNotBrought), as a sheet does.
 *
 * A creature template whose row names the package but whose stat block is
 * labelled with no package holds no values of it, and is counted and left
 * as it is.
 */

import type { Prisma } from '@prisma/client';
import { creatureForVersion } from '../game-systems/creatureValues';
import type { SystemPackage } from '../utils/rules/packageDefinition';
import type { Pace } from './walkPace';
import { walkStatBlocks, type StatBlockKind, type StatBlocksCarrying } from './statBlockWalk';

type Db = Prisma.TransactionClient;

/** How many of one kind of creature have values moved into their notes, and how many of those could not hold them all. */
export interface CreatureValueMoves {
  /** Creatures with values the new version has no place for, written into their notes and traits. */
  moved: number;
  /** Of those, the ones whose notes and traits could not hold all of it, the rest cut. */
  cut: number;
}

/** What a new version of a package does to the values its creatures keep. */
export interface CreatureValueCounts {
  creatures: CreatureValueMoves;
  tokenTemplates: CreatureValueMoves;
  tokens: CreatureValueMoves;
}

/** The counts of a change that moves no creature's values. */
export const NO_CREATURE_VALUES_MOVED = (): CreatureValueCounts => ({
  creatures: { moved: 0, cut: 0 }, tokenTemplates: { moved: 0, cut: 0 }, tokens: { moved: 0, cut: 0 },
});

/** How many creatures carry the package (services/statBlockWalk.ts). */
export type CreaturesCarrying = StatBlocksCarrying;

/** The change from one version to the next, as each creature is brought to it. */
export interface CreatureChange {
  /** The version the creatures were stored under; null where its stored definition cannot be read, and every value the new one does not take is written under its stored key. */
  before: SystemPackage | null;
  /** That version's number, as its row has it. */
  beforeVersion: string;
  after: SystemPackage;
  /** When the change is made, as an ISO 8601 date and time. */
  at: string;
}

/** A stat block the new version would not take as brought: a fault of the server's, which undoes the change. */
export class CreatureNotBrought extends Error {
  constructor(readonly kind: StatBlockKind) {
    super(`A ${kind} labelled with the game system could not be brought to its new version`);
  }
}

const COUNTED: Record<StatBlockKind, keyof CreatureValueCounts> = { creature: 'creatures', tokenTemplate: 'tokenTemplates', token: 'tokens' };

/**
 * Brings every creature on `system` to `change.after`, writing each stat
 * block that changes when `write` is true, and answers how many carry the
 * package, how many had values moved and cut, and the campaigns of what was
 * written. `pace` is called before each row and each map, and stops the
 * walk at its deadline.
 */
export async function moveStoredCreatureValues(
  db: Db, system: string, change: CreatureChange, write: boolean, pace: Pace,
): Promise<{ carrying: CreaturesCarrying; moved: CreatureValueCounts; campaigns: ReadonlySet<string> }> {
  const { carrying, brought, campaigns } = await walkStatBlocks(db, system, {
    write,
    pace,
    bring: (kind, statBlock) => {
      const result = creatureForVersion(statBlock, change.after, change.before, { beforeVersion: change.beforeVersion, at: change.at });
      if (result.kind === 'unchanged') return null;
      if (result.kind === 'failed') throw new CreatureNotBrought(kind);
      return { statBlock: result.statBlock, cut: result.cut, bare: result.bare };
    },
  });
  const moved = NO_CREATURE_VALUES_MOVED();
  for (const kind of Object.keys(COUNTED) as StatBlockKind[]) moved[COUNTED[kind]] = { ...brought[kind] };
  return { carrying, moved, campaigns };
}
