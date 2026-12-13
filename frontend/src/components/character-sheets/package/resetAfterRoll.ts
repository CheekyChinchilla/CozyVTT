/**
 * Setting a character's numbers back after a roll that read them: the
 * number fields of an installed game system's sheet with
 * `"afterRoll": "reset"` (an "Extra dice" field set before a roll goes back
 * to its starting value for the next one). The shared rules say which such
 * fields each roll reads (PackageSheet's `resets`); this saves them, once
 * the table has made the roll.
 *
 * The character is saved as the editor saves it: the whole sheet, through
 * the one route that saves a character, guarded by the version it was read
 * at, so a save made meanwhile is never undone, and refused for anyone the
 * server would refuse any save of it. Only those fields change:
 *
 * - The character is read again first, and each field is set back only
 *   where it still holds the number the roll read. A field someone changed
 *   since keeps their number, and a field already back, by an earlier roll's
 *   reset, is not saved again. With none left there is no save.
 * - Every other key is sent as it was read (sheetSent, as the editor sends
 *   a sheet), and a save refused because the character changed in between
 *   is tried again from the newer version, a few times at most.
 * - A part for the GM alone is set back only by the GM: the server keeps a
 *   player's save from writing one.
 * - A save refused for any other reason is not tried again. Refused because
 *   the game system was updated or turned off meanwhile, the page fetches
 *   the game systems again (refetchGameSystemsAfterRefusal), so the next
 *   roll reads the version the server holds.
 * - An empty box stays empty: it holds no number the roll read.
 *
 * The resets of one character run one after another, so two rolls made in
 * quick succession make at most one save for a field: the second finds it
 * already back. Nothing here throws: it answers how it went.
 */

import { api } from '@/services/api';
import { refetchGameSystemsAfterRefusal } from '@/hooks/queries';
import { queryClient } from '@/lib/queryClient';
import type { Character } from '@/types';
import type { PackageSystemEntry } from '@/game-systems/entry';
import type { PackageField, PackageSection, SystemPackage } from '@/utils/rules/packageDefinition';
import type { PackageReset } from '@/utils/rules/packageSheet';
import { isStaleCharacterSave } from '@/utils/staleCharacter';
import { errorSummary } from '@/utils/errors';
import { numberText, ownKeys, partsShown } from './sheetValues';
import { sheetSent, withKey } from './sheetEdits';

/** A roll the table made, and what it may set back. */
export interface RollResets {
  /** The character the roll was made from, as the page held it then: its sheet holds the numbers the roll read. */
  readonly character: Pick<Character, 'id' | 'data'>;
  /** The entry of the character's game system, with its definition held. */
  readonly entry: Pick<PackageSystemEntry, 'id' | 'checksum'> & { readonly definition: SystemPackage };
  /** The fields the roll read that go back after a roll (PackageSheet's `resets`). */
  readonly resets: readonly PackageReset[];
  /** Whether the reader is the GM of the character's campaign, from the campaign role. */
  readonly readerIsGm: boolean;
}

/** How setting a roll's numbers back went. */
export type ResetOutcome =
  /** Nothing needed saving. */
  | { readonly kind: 'none' }
  /** Saved: the character as the server answered it, and what to say ("Extra dice set back to 0"). */
  | { readonly kind: 'saved'; readonly character: Character; readonly said: string }
  /** Not saved: what to say. Each field keeps its number. */
  | { readonly kind: 'failed'; readonly message: string };

const NONE: ResetOutcome = Object.freeze({ kind: 'none' });

/** How many times a save refused because the character changed in between is made again from the newer version. */
export const RESET_TRIES = 3;

/** The last reset of each character, which the next one waits for. */
const queues = new Map<string, Promise<unknown>>();

/** "Extra dice set back to 0", for each field, one after another. */
function saying(fields: readonly { label: string; value: number }[]): string {
  return fields.map(({ label, value }) => `${label} set back to ${numberText(value)}`).join('; ');
}

/** What a failed reset says: which numbers keep their value, and what to do. */
export function resetFailed(labels: readonly string[]): string {
  return `${labels.join(', ')} could not be set back. Change ${labels.length === 1 ? 'it' : 'them'} by hand before the next roll.`;
}

/** The first part of the sheet with the id `id`, which a formula and a placeholder read; undefined for none. */
function firstPart(definition: SystemPackage, id: string): PackageField | PackageSection | undefined {
  for (const section of definition.sheet.sections) {
    const found = section.type === 'group' ? section.fields.find((field) => field.id === id) : section.id === id ? section : undefined;
    if (found !== undefined) return found;
  }
  return undefined;
}

async function resetNow(request: RollResets): Promise<ResetOutcome> {
  const { character, entry, readerIsGm } = request;
  const { definition } = entry;
  const read = ownKeys(character.data);
  const fields = request.resets.flatMap(({ field, value }) => {
    // The first part of an id is the one a roll reads.
    const part = firstPart(definition, field);
    if (part?.type !== 'number' || (part.gmOnly === true && !readerIsGm)) return [];
    const was = read.get(field);
    return typeof was === 'number' && was !== value ? [{ field, value, label: part.label, was }] : [];
  });
  if (fields.length === 0) return NONE;
  const labels = fields.map(({ label }) => label);
  try {
    for (let tries = 1; ; tries += 1) {
      const { character: latest } = await api.getCharacter(character.id);
      // Moved to another system meanwhile: none of its fields are these.
      if (latest.gameSystem !== entry.id) return NONE;
      const stored = ownKeys(latest.data);
      const moving = fields.filter(({ field, was }) => stored.get(field) === was);
      if (moving.length === 0) return NONE;
      let data: Record<string, unknown> = sheetSent(definition, latest.data, partsShown(definition, stored, readerIsGm));
      for (const { field, value } of moving) data = withKey(data, field, value);
      try {
        const { character: saved } = await api.updateCharacter(character.id, {
          data, updatedAt: latest.updatedAt, gameSystem: latest.gameSystem, systemChecksum: entry.checksum,
        });
        return { kind: 'saved', character: saved, said: saying(moving) };
      } catch (error) {
        if (isStaleCharacterSave(error) && tries < RESET_TRIES) continue;
        // Refused for its game system, updated or turned off meanwhile: the
        // page fetches the systems again, as after any save refused on one.
        if (!isStaleCharacterSave(error)) void refetchGameSystemsAfterRefusal(queryClient, error, entry.id);
        throw error;
      }
    }
  } catch (error) {
    console.error('Error setting numbers back after a roll:', errorSummary(error));
    return { kind: 'failed', message: resetFailed(labels) };
  }
}

/**
 * Sets back the numbers a roll the table made read, after every earlier
 * reset of the same character; answers how it went, and never throws.
 */
export function resetAfterRoll(request: RollResets): Promise<ResetOutcome> {
  if (request.resets.length === 0) return Promise.resolve(NONE);
  const id = request.character.id;
  const run = (queues.get(id) ?? Promise.resolve()).then(() => resetNow(request));
  queues.set(id, run);
  void run.then(() => {
    if (queues.get(id) === run) queues.delete(id);
  });
  return run;
}

/** Those who hear how a reset made where no window stays open went: the roll picker closes as it rolls. */
const listeners = new Set<(outcome: ResetOutcome) => void>();

/** Tells whoever listens (RollResetNotices) how a reset went. */
export function reportReset(outcome: ResetOutcome): void {
  for (const listener of listeners) listener(outcome);
}

/** Listens for how each reported reset went; answers what stops listening. */
export function onResetReported(listener: (outcome: ResetOutcome) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
