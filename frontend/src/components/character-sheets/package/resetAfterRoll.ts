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
 *
 * Such a number is also changed where the roll is made, on the sheet and in
 * the Roll... menu, with no editor opened (changeRollNumber). A change is
 * saved the same way and in the same queue as the resets, so a change made
 * just before a roll is saved first and the roll's reset finds the number
 * the roll read. Only the field asked for is written, on the character as
 * it is read then, and the latest number wanted is the one saved: changes
 * made one straight after another make one save. Where that save fails,
 * the changes it would have taken save nothing either.
 */

import { api } from '@/services/api';
import { refetchGameSystemsAfterRefusal } from '@/hooks/queries';
import { queryClient } from '@/lib/queryClient';
import type { Character } from '@/types';
import type { PackageSystemEntry } from '@/game-systems/entry';
import type { PackageField, PackageNumberField, PackageSection, SystemPackage } from '@/utils/rules/packageDefinition';
import { packageNumberBounds, type PackageReset } from '@/utils/rules/packageSheet';
import { isStaleCharacterSave } from '@/utils/staleCharacter';
import { errorSummary } from '@/utils/errors';
import { numberText, ownKeys, partsShown } from './sheetValues';
import { sheetSent, withKey } from './sheetEdits';
import { nearestNumber } from './PackageNumberInput';

/** A roll the table made, and what it may set back. */
export interface RollResets {
  /** The character the roll was made from, with its sheet as the roll read it: the numbers shown then, a change not yet saved included. */
  readonly character: Pick<Character, 'id'> & { readonly data: unknown };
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

/** Runs `job` after every earlier job of the character `id`: its resets and its changes. */
function queued(id: string, job: () => Promise<ResetOutcome>): Promise<ResetOutcome> {
  const run = (queues.get(id) ?? Promise.resolve()).then(job);
  queues.set(id, run);
  void run.then(() => {
    if (queues.get(id) === run) queues.delete(id);
  });
  return run;
}

/**
 * Sets back the numbers a roll the table made read, after every earlier
 * reset of the same character; answers how it went, and never throws.
 */
export function resetAfterRoll(request: RollResets): Promise<ResetOutcome> {
  if (request.resets.length === 0) return Promise.resolve(NONE);
  return queued(request.character.id, () => resetNow(request));
}

/** A change of a number that goes back after a roll, made where the roll is made. */
export interface NumberChange {
  /** The character whose number it is. */
  readonly character: Pick<Character, 'id'>;
  /** The entry of the character's game system, with its definition held. */
  readonly entry: RollResets['entry'];
  /** The field's id. */
  readonly field: string;
  /** The number wanted, or null for an empty box, which holds none. */
  readonly value: number | null;
  /** Whether the reader is the GM of the character's campaign, from the campaign role. */
  readonly readerIsGm: boolean;
}

/**
 * The field with the id `id` where it is a number that goes back after a
 * roll and this reader may change it: one for the GM alone only for the
 * GM. Null for anything else, which is never changed here.
 */
export function rollNumberField(definition: SystemPackage, id: string, readerIsGm: boolean): PackageNumberField | null {
  const part = firstPart(definition, id);
  return part?.type === 'number' && part.afterRoll === 'reset' && (part.gmOnly !== true || readerIsGm) ? part : null;
}

/**
 * What a change of `field` to `value` stores, as the editor's box holds a
 * number: the nearest the field takes, within its bounds and whole where it
 * must be; null for an empty box, which stores none; undefined where no
 * number near it fits.
 */
export function rollNumberStored(field: PackageNumberField, value: number | null): number | null | undefined {
  if (value === null) return null;
  if (!Number.isFinite(value)) return undefined;
  return nearestNumber(value, packageNumberBounds(field)) ?? undefined;
}

/** What the sheet calls the part with the id `id`: a field's label or a section's title; the id where it has none. */
function partLabel(definition: SystemPackage, id: string): string {
  const part = firstPart(definition, id);
  if (part === undefined) return id;
  return 'label' in part ? part.label : part.title;
}

/** What a failed change says. */
export function numberChangeFailed(label: string): string {
  return `${label} could not be changed. Please try again.`;
}

/** What a saved change says ("Extra dice set to 2"). */
export function numberChangeSaid(label: string, value: number | null): string {
  return value === null ? `${label} emptied` : `${label} set to ${numberText(value)}`;
}

/** The latest number wanted for a field of a character that no save has taken yet, by the two. */
const wanted = new Map<string, number | null>();
const wantedKey = (character: string, field: string) => JSON.stringify([character, field]);

async function changeNow(request: NumberChange): Promise<ResetOutcome> {
  const { character, entry, field, readerIsGm } = request;
  const { definition } = entry;
  const key = wantedKey(character.id, field);
  // An earlier change's save took this number with its own.
  if (!wanted.has(key)) return NONE;
  const part = rollNumberField(definition, field, readerIsGm);
  if (part === null) {
    wanted.delete(key);
    return { kind: 'failed', message: numberChangeFailed(partLabel(definition, field)) };
  }
  const failed: ResetOutcome = { kind: 'failed', message: numberChangeFailed(part.label) };
  let value: number | null | undefined;
  try {
    for (let tries = 1; ; tries += 1) {
      const { character: latest } = await api.getCharacter(character.id);
      // The latest number wanted, one asked for while the character was read included.
      if (wanted.has(key)) {
        value = wanted.get(key) ?? null;
        wanted.delete(key);
      }
      if (value === undefined) return NONE;
      if (latest.gameSystem !== entry.id) return failed;
      const stored = ownKeys(latest.data);
      const now = stored.get(field);
      if (value === null ? now === undefined || now === null : now === value) return NONE;
      const data = withKey(sheetSent(definition, latest.data, partsShown(definition, stored, readerIsGm)), field, value ?? undefined);
      try {
        const { character: saved } = await api.updateCharacter(character.id, {
          data, updatedAt: latest.updatedAt, gameSystem: latest.gameSystem, systemChecksum: entry.checksum,
        });
        return { kind: 'saved', character: saved, said: numberChangeSaid(part.label, value) };
      } catch (error) {
        if (isStaleCharacterSave(error) && tries < RESET_TRIES) continue;
        if (!isStaleCharacterSave(error)) void refetchGameSystemsAfterRefusal(queryClient, error, entry.id);
        throw error;
      }
    }
  } catch (error) {
    // Failed before it took the number wanted: the later changes of the burst find nothing to save.
    if (value === undefined) wanted.delete(key);
    console.error('Error changing a number that goes back after a roll:', errorSummary(error));
    return failed;
  }
}

/**
 * Saves a number that goes back after a roll as `value`, held to the field
 * (rollNumberStored), after every earlier reset and change of the same
 * character; answers how it went, and never throws. A field that is no such
 * number, or one for the GM alone asked by anyone else, is never written.
 * Changes asked one straight after another are saved once, at the latest:
 * the first to run saves it, and the others find nothing left to save.
 */
export function changeRollNumber(request: NumberChange): Promise<ResetOutcome> {
  const part = rollNumberField(request.entry.definition, request.field, request.readerIsGm);
  const value = part === null ? undefined : rollNumberStored(part, request.value);
  if (part === null || value === undefined) return Promise.resolve({ kind: 'failed', message: numberChangeFailed(partLabel(request.entry.definition, request.field)) });
  wanted.set(wantedKey(request.character.id, request.field), value);
  return queued(request.character.id, () => changeNow(request));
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

