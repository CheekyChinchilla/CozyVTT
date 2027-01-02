/**
 * A creature's stat block saved from an editor that drew it with a version
 * of its game system package an administrator has updated since.
 *
 * A save of a stat block labelled with a package names the checksum of the
 * definition its editor drew it with (`systemChecksum`), the definition the
 * page held when the editor took the stat block as stored, and the
 * fingerprint of the stat block it took (`drawnFrom`). The server answers
 * 409 GAME_SYSTEM_CHANGED where that is no longer the package it holds, or
 * where the stat block was taken from a copy an update has since written
 * into and the save would lose what the update wrote, and writes nothing: the update may have written some of the
 * creature's values into its notes, which the editor's copy would write
 * back over. The editor then fetches the game systems and the stat block
 * as stored now, and shows the GM what they had changed, to copy back where
 * it still belongs (StatBlockReloaded).
 */

import type { NpcStatBlock, StatBlockDrawnOn } from '@/types';
import { statBlockFingerprint } from '@/utils/rules/statBlockFingerprint';
import { creatureHitPointMaximum, creatureValuesWithPlace } from '@/utils/rules/packageCreatures';
import { heldDefinition, listedSystem } from '@/game-systems/installedSystems';
import { describePath, reapplyEdits } from '@/utils/reapplyEdits';
import { isGameSystemChanged } from '@/utils/staleCharacter';
import { refetchGameSystems } from '@/hooks/queries';
import { queryClient } from '@/lib/queryClient';
import { cn } from '@/utils/cn';

/**
 * The checksum of the definition a stat block of a package is drawn with:
 * that of the definition the page holds for its label now, where it holds
 * one; undefined for any other stat block, which a save sends without it.
 */
export function statBlockDrawnWith(statBlock: NpcStatBlock | null | undefined): string | undefined {
  const label = statBlock?.gameSystem;
  return typeof label === 'string' ? heldDefinition(label)?.checksum : undefined;
}

/**
 * The checksum the list of game systems names a stat block's package by
 * now: that of the version a stat block read again after the list was
 * fetched was brought to, which the editor draws it with once it holds that
 * definition. Undefined for a stat block of no package.
 */
export function statBlockListedWith(statBlock: NpcStatBlock | null | undefined): string | undefined {
  const label = statBlock?.gameSystem;
  return typeof label === 'string' ? listedSystem(label)?.checksum ?? undefined : undefined;
}

/**
 * What a save of a stat block names it was drawn on: the checksum of the
 * package definition its editor drew it with, and the fingerprint of the
 * stat block as the editor took it (`opened`), so the server can tell an
 * edit of what it stores now from one of a copy an update has since
 * written into. Nothing for a stat block of no package the page holds, and
 * no fingerprint for a new one.
 */
export function drawnFields(opened: NpcStatBlock | null, drawnWith: string | undefined): StatBlockDrawnOn {
  if (drawnWith === undefined) return {};
  return opened === null ? { systemChecksum: drawnWith } : { systemChecksum: drawnWith, drawnFrom: statBlockFingerprint(opened) };
}

/** The label of a stat block held as anything: its `gameSystem` where it is a text. */
function labelOf(statBlock: unknown): string | undefined {
  if (typeof statBlock !== 'object' || statBlock === null) return undefined;
  const label: unknown = (statBlock as { gameSystem?: unknown }).gameSystem;
  return typeof label === 'string' ? label : undefined;
}

/** The checksum the list of game systems named each row's stat block's package by when the row was read (readListed), by the row as read. */
const listedWhenRead = new WeakMap<object, string | undefined>();

/**
 * Notes, for each creature or token template just read from the server, the
 * checksum the list of game systems names its stat block's package by now:
 * the definition the row is drawn with, which placing it names
 * (placedDrawnOn). Answers the rows.
 */
export function readListed<T extends { statBlock?: unknown }>(rows: T[]): T[] {
  for (const row of rows) {
    const label = labelOf(row.statBlock);
    listedWhenRead.set(row, label === undefined ? undefined : listedSystem(label)?.checksum ?? undefined);
  }
  return rows;
}

/**
 * What a token placed from a creature, a token template or a token already
 * on the map names its stat block was drawn on: the checksum of its
 * package's definition as the list of game systems named it when the row
 * was read (readListed), or, for a row not read so, as it names it now.
 * The server refuses the placing with 409 GAME_SYSTEM_CHANGED where that
 * is not the package's checksum any more, so a list read before an update
 * that missed its message is read again. Nothing for a stat block of no
 * package the list names.
 */
export function placedDrawnOn(row: { statBlock?: unknown }): StatBlockDrawnOn {
  const label = labelOf(row.statBlock);
  const checksum = listedWhenRead.has(row) ? listedWhenRead.get(row) : label === undefined ? undefined : listedSystem(label)?.checksum ?? undefined;
  return checksum === undefined ? {} : { systemChecksum: checksum };
}

/** What a library says when a stat block placed from its list was refused for an update of the game system, and it read the list again. */
export const LIST_REFRESHED = 'The game system was updated, so the list was refreshed. Place it again.';

/** What the map says when a token copied as the table held it was refused for an update of the game system, and it read the map again. */
export const MAP_REFRESHED = 'The game system was updated, so the map was read again. Duplicate the token again.';

/**
 * After the server refused a stat block placed or copied from what the page
 * read before an update of its game system (409 GAME_SYSTEM_CHANGED: it held
 * a value the new version has no place for), fetches the game systems and
 * waits for `readAgain` to read the list or the map again, whose stat
 * blocks the update has brought, and answers true; false for any other
 * refusal, which the host says as before.
 */
export async function readAgainAfterUpdate(err: unknown, gameSystem: unknown, readAgain: () => unknown): Promise<boolean> {
  if (!isGameSystemChanged(err)) return false;
  void refetchGameSystems(queryClient, typeof gameSystem === 'string' ? gameSystem : null);
  await readAgain();
  return true;
}

/** What the Creature Library's form says when a new creature it drew on a version an update has replaced was redrawn on the new one. */
export const STAT_BLOCK_REDRAWN = 'The game system was updated, so this new creature was redrawn on its new version, keeping what you typed where the new version has a place for it. Check it and create it again.';

/**
 * A new creature's stat block redrawn on a new version of its package: the
 * new version's blank stat block (`fresh`) with the GM's changes from the
 * blank they started from (`opened`) to what they typed (`edited`) made on
 * it, only where the new version has a place for them
 * (creatureValuesWithPlace), and its most hit points worked out again; with
 * a line for each change that had none, to copy where it belongs.
 */
export function redrawnStatBlock(opened: NpcStatBlock | null, edited: NpcStatBlock | null, fresh: NpcStatBlock): { statBlock: NpcStatBlock; lines: string[] } {
  const { merged } = reapplyEdits<NpcStatBlock>(opened ?? fresh, edited ?? opened ?? fresh, fresh);
  const held = heldDefinition(fresh.gameSystem);
  if (held === undefined) return { statBlock: merged, lines: [] };
  const values = typeof merged.values === 'object' && merged.values !== null && !Array.isArray(merged.values)
    ? creatureValuesWithPlace(held.definition, merged.values as Record<string, unknown>).kept
    : {};
  const { hpMax: _hpMax, ...rest } = merged;
  const hpMax = creatureHitPointMaximum(held.definition, held.creatureSheet, values);
  const statBlock: NpcStatBlock = { ...rest, values, ...(hpMax === null ? {} : { hpMax }) };
  return { statBlock, lines: unsavedStatBlockLines(statBlock, edited, false) };
}

/** What an editor says when its save was drawn on a version an update has replaced. */
export const STAT_BLOCK_RELOADED = 'The game system was updated, so this creature was reloaded and your change to its stat block was not saved.';

/** A value whole, as text to copy: a text as it is, anything else as it is written in JSON. */
function wholeText(value: unknown): string {
  if (value === undefined) return '(removed)';
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

/** The labels the package `label` names gives its creature's parts, columns and tables, by id: those of the definition the page holds. */
function partLabels(label: unknown): ReadonlyMap<string, string> {
  const labels = new Map<string, string>();
  for (const section of heldDefinition(label)?.definition.creatures?.sections ?? []) {
    if (section.type === 'group') for (const field of section.fields) labels.set(field.id, field.label);
    else {
      labels.set(section.id, section.title);
      for (const column of section.columns) labels.set(column.id, column.label);
    }
  }
  return labels;
}

/**
 * The GM's changes from `opened` (the stat block as the editor took it) to
 * `edited` (what they were saving), a line each, the place in words and the
 * value whole; none where nothing changed. A value is named by the label
 * its package gives its part ("Grit: 70", "Knacks › Climb › Value: 75").
 * The most hit points are left out: the editor works them out from the
 * values. With `added` false, a place `edited` leaves empty is left out
 * too.
 */
export function unsavedStatBlockLines(opened: NpcStatBlock | null, edited: NpcStatBlock | null, added = true): string[] {
  const { applied } = reapplyEdits<unknown>(opened ?? {}, edited ?? {}, opened ?? {});
  const labels = partLabels(edited?.gameSystem ?? opened?.gameSystem);
  return applied
    .filter(({ path, mine }) => path[0] !== 'hpMax' && (added || mine !== undefined))
    .map(({ path, mine }) => {
      const place = path[0] === 'values' && path.length > 1
        ? describePath(path.slice(1), edited?.values, (at) => {
          const last = at[at.length - 1];
          return typeof last === 'string' ? labels.get(last) ?? null : null;
        })
        : describePath(path, edited);
      return `${place}: ${wholeText(mine)}`;
    });
}

/**
 * The line saying the creature was reloaded (or, `redrawn`, a new one
 * redrawn), and what the GM had typed, to copy back, until they dismiss it.
 * Every text is shown as text.
 *
 * `lines` is null while there is nothing to say: the place stays in the
 * page, out of sight, so that a screen reader reads what comes into it.
 */
export function StatBlockReloaded({ lines, onDismiss, redrawn = false, className }: { lines: readonly string[] | null; onDismiss: () => void; redrawn?: boolean; className?: string }) {
  return (
    <div role="status" className={lines === null ? 'empty:no-room' : cn('rounded-lg border border-warning/30 bg-warning/10 p-3 text-xs text-warning-ink space-y-1 wrap-anywhere', className)}>
      {lines !== null && (
        <>
          <div className="flex items-start gap-2">
            <p className="flex-1">{redrawn ? STAT_BLOCK_REDRAWN : STAT_BLOCK_RELOADED}</p>
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss the list of unsaved changes"
              className="notice-target shrink-0 rounded-sm px-1.5 text-warning-ink hover:bg-warning/20 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-ink"
            >
              Dismiss
            </button>
          </div>
          {lines.length > 0 && (
            <>
              <p>{redrawn ? 'What you typed that the new version has no place for, to copy where it belongs:' : 'What you had changed, to copy back where it still belongs:'}</p>
              <ul aria-label="Your unsaved changes" className="list-disc pl-5 space-y-0.5 select-text whitespace-pre-wrap">
                {lines.map((line, at) => <li key={at}>{line}</li>)}
              </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}
