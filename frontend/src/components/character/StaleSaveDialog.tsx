/**
 * What happens when a character save is refused because the character changed
 * after the editor opened it, or a template's because someone else saved it.
 *
 * The editor stays open with everything typed. The newest version is fetched,
 * the user's own changes are carried onto it (utils/reapplyEdits), and this
 * dialog shows what was carried over. Where a field changed both in the editor
 * and in the newest version, it shows both values and the user picks one.
 * Nothing is saved until they press Save my changes; Keep editing leaves the
 * editor as it was, still unsaved.
 *
 * A newest version on another game system, as the removal of an installed
 * package converts its sheets to Flexible ones, is not carried onto: the
 * editor says so in a plain line and saves nothing.
 *
 * The editor that opens over a sheet, the full-page Character Editor and Edit
 * Template use `useStaleSaveReapply`, so they behave the same way.
 */

import { useCallback, useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button, Modal } from '@/components/ui';
import type { CharacterData } from '@/types';
import {
  reapplyEdits,
  withChoices,
  describePath,
  describeValue,
  type PathLabel,
  type Reapplied,
  type SheetKeys,
} from '@/utils/reapplyEdits';
import { isGameSystemChanged, isOutdatedSave } from '@/utils/staleCharacter';
import { refetchGameSystems } from '@/hooks/queries';
import { CHECKBOX } from '@/components/character-sheets/package/editorBoxes';
import { queryClient } from '@/lib/queryClient';

/** What was saved: a character, or a template's sheet. */
export type StaleSaveSubject = 'character' | 'template';

/** How the dialog says where the newer version came from. */
const CHANGED_ELSEWHERE: Record<StaleSaveSubject, string> = {
  character: 'It was changed somewhere else after you opened it, at the table or in another window.',
  template: 'Someone else saved it after you opened it, or you did in another window.',
};

interface StaleSaveDialogProps {
  result: Reapplied<CharacterData>;
  /** A new token picture goes with the save. */
  withNewPicture: boolean;
  subject?: StaleSaveSubject;
  /** The save was refused because the sheet's game system was updated, so the dialog names that as what changed. */
  systemUpdated?: boolean;
  /** What the sheet calls its places, where its keys are not words: an installed package's labels. */
  labels?: PathLabel;
  onSave: (keepMine: boolean[]) => void;
  onKeepEditing: () => void;
}

export function StaleSaveDialog({
  result,
  withNewPicture,
  subject = 'character',
  systemUpdated = false,
  labels,
  onSave,
  onKeepEditing,
}: StaleSaveDialogProps) {
  const { applied, conflicts, merged, gone } = result;
  // Nothing is picked for the user: each field changed in both places waits
  // for a choice before Save is offered.
  const [choices, setChoices] = useState<(boolean | null)[]>(() => conflicts.map(() => null));
  const allChosen = choices.every((choice) => choice !== null);
  const nothingToCarry = applied.length === 0 && conflicts.length === 0 && gone.length === 0 && !withNewPicture;

  return (
    <Modal
      open
      onClose={onKeepEditing}
      title={`This ${subject} has changed`}
      icon={RefreshCw}
      size="md"
      layer="overlay"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onKeepEditing}>
            Keep editing
          </Button>
          <Button
            type="button"
            onClick={() => onSave(choices.map((choice) => choice === true))}
            disabled={!allChosen}
          >
            Save my changes
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm text-ink-secondary">
        <p>
          {systemUpdated ? `The game system of this ${subject} was updated after you opened it.` : CHANGED_ELSEWHERE[subject]} Nothing you typed has been saved yet. Your changes have been put onto the newest
          version, and nothing is saved until you press <strong>Save my changes</strong>.
        </p>

        {nothingToCarry && <p>Everything you changed is already in the newest version.</p>}

        {(applied.length > 0 || withNewPicture) && (
          <section aria-labelledby="stale-save-applied">
            <h3 id="stale-save-applied" className="font-semibold text-ink mb-1">
              Your changes
            </h3>
            <ul className="max-h-48 overflow-y-auto space-y-1 rounded-cozy border border-ink/10 p-2">
              {applied.map((edit) => (
                <li key={edit.path.join('.')}>
                  <span className="font-medium text-ink">{describePath(edit.path, merged, labels)}:</span>{' '}
                  {describeValue(edit.mine)}
                </li>
              ))}
              {withNewPicture && (
                <li>
                  <span className="font-medium text-ink">Token picture:</span> the new one you chose
                </li>
              )}
            </ul>
          </section>
        )}

        {gone.length > 0 && (
          <section aria-labelledby="stale-save-gone" className="space-y-1">
            <h3 id="stale-save-gone" className="font-semibold text-ink">
              No longer on the sheet
            </h3>
            <p>
              The game system was updated and its new version has no place for these, so they are not saved. Copy any you
              want to keep.
            </p>
            <ul className="max-h-48 overflow-y-auto space-y-1 rounded-cozy border border-ink/10 p-2">
              {gone.map((edit) => (
                <li key={edit.path.join('.')} className="whitespace-pre-wrap break-words">
                  <span className="font-medium text-ink">{describePath(edit.path, merged, labels)}:</span>{' '}
                  {typeof edit.mine === 'string' ? edit.mine : describeValue(edit.mine)}
                </li>
              ))}
            </ul>
          </section>
        )}

        {conflicts.length > 0 && (
          <section aria-labelledby="stale-save-conflicts" className="space-y-2">
            <h3 id="stale-save-conflicts" className="font-semibold text-ink">
              Changed in both places
            </h3>
            <p>These were changed by you and in the newest version. Choose which to keep.</p>
            {conflicts.map((conflict, i) => {
              const key = conflict.path.join('.');
              return (
                <fieldset key={key} className="rounded-cozy border border-ink/10 p-2">
                  <legend className="px-1 font-medium text-ink">{describePath(conflict.path, merged, labels)}</legend>
                  <label className="flex items-center gap-2 py-1">
                    <input
                      type="radio"
                      className={CHECKBOX}
                      name={`stale-save-${key}`}
                      checked={choices[i] === true}
                      onChange={() => setChoices((prev) => prev.map((c, j) => (j === i ? true : c)))}
                    />
                    <span>Yours: {describeValue(conflict.mine)}</span>
                  </label>
                  <label className="flex items-center gap-2 py-1">
                    <input
                      type="radio"
                      className={CHECKBOX}
                      name={`stale-save-${key}`}
                      checked={choices[i] === false}
                      onChange={() => setChoices((prev) => prev.map((c, j) => (j === i ? false : c)))}
                    />
                    <span>Newest version: {describeValue(conflict.theirs)}</span>
                  </label>
                </fieldset>
              );
            })}
          </section>
        )}
      </div>
    </Modal>
  );
}

/** Said in place of carrying changes over when the newest version is on another game system. */
function SystemChangedDialog({ subject = 'character', onKeepEditing }: { subject?: StaleSaveSubject; onKeepEditing: () => void }) {
  return (
    <Modal
      open
      onClose={onKeepEditing}
      title="This sheet's game system has changed"
      icon={RefreshCw}
      size="md"
      layer="overlay"
      footer={
        <Button type="button" variant="secondary" onClick={onKeepEditing}>
          Keep editing
        </Button>
      }
    >
      <p className="text-sm text-ink-secondary">
        The game system of this {subject} was removed or changed after you opened it, so your changes cannot be carried
        onto its sheet. Nothing you typed has been saved. Copy anything you want to keep, then close the editor and open
        the {subject} again.
      </p>
    </Modal>
  );
}

/** A stored character or template: its sheet, the version it is, and the game system it is on. */
interface Versioned {
  data: unknown;
  updatedAt: string;
  gameSystem: string | null;
}

export interface StaleSaveRequest<T extends Versioned> {
  /** The server's answer to the refused save. */
  refused: unknown;
  /** The sheet as the editor opened it: what the user's changes are measured from. */
  opened: CharacterData;
  /** What the refused save sent. */
  edited: CharacterData;
  /** A new token picture goes with the save. */
  withNewPicture: boolean;
  /** What is being saved, for the dialog's wording. A character when left out. */
  subject?: StaleSaveSubject;
  /** The game system the editor's sheet was drawn on: a newest version on another is not carried onto. */
  gameSystem: string | null;
  /**
   * What the sheet calls its places, for a sheet whose keys are not words a
   * player reads: an installed package's (packagePathLabels). Each change is
   * named from its key without it.
   */
  labels?: PathLabel;
  /**
   * What the sheet's game system says of its keys, where it says anything:
   * an installed package's (packageStaleSaveKeys), asked each time with
   * the newest version fetched.
   */
  sheetKeys?: (latest: unknown) => Promise<SheetKeys | undefined>;
  fetchLatest: () => Promise<T>;
  /** Told about each newer version fetched, so the host can show it elsewhere. */
  onLatest?: (latest: T) => void;
  /**
   * Saves `data` as made from the version stored at `updatedAt`, naming the
   * version of the game system its keys were judged by where the system
   * said (SheetKeys' `version`, an installed package's checksum).
   */
  save: (data: CharacterData, updatedAt: string, systemVersion: string | undefined) => Promise<T>;
}

type Question =
  | {
      kind: 'carryOver';
      result: Reapplied<CharacterData>;
      withNewPicture: boolean;
      subject?: StaleSaveSubject;
      systemUpdated: boolean;
      labels?: PathLabel;
      answer: (keepMine: boolean[] | null) => void;
    }
  | { kind: 'systemChanged'; subject?: StaleSaveSubject; answer: () => void };

/**
 * Handles a stale save for an editor host, or one refused because the
 * sheet's game system changed since it was drawn. `reapply` resolves with
 * the stored character or template once the user has confirmed and the
 * save has gone through, or with null when they chose to keep editing or
 * the newest version is on another game system. A save refused as stale
 * again, because it changed once more meanwhile, starts over from the
 * version that was just shown. Any other failure is thrown, for the host to report.
 */
export function useStaleSaveReapply() {
  const [question, setQuestion] = useState<Question | null>(null);

  const reapply = useCallback(async <T extends Versioned>(request: StaleSaveRequest<T>): Promise<T | null> => {
    let opened = request.opened;
    let edited = request.edited;
    // A save drawn on a version of the game system an administrator has
    // replaced: the page reads the list and the definition again, so the
    // sheet is drawn on the new version and its next save names it. A page
    // in a campaign is told by gameSystem.changed; any other page by this.
    let systemUpdated = isGameSystemChanged(request.refused);
    if (systemUpdated) void refetchGameSystems(queryClient, request.gameSystem);
    for (;;) {
      const latest = await request.fetchLatest();
      if (latest.gameSystem !== request.gameSystem) {
        await new Promise<void>((resolve) => {
          setQuestion({
            kind: 'systemChanged',
            subject: request.subject,
            answer: () => {
              setQuestion(null);
              resolve();
            },
          });
        });
        return null;
      }
      request.onLatest?.(latest);
      const keys = await request.sheetKeys?.(latest.data);
      const result = reapplyEdits(opened, edited, latest.data as CharacterData, keys);
      const keepMine = await new Promise<boolean[] | null>((resolve) => {
        setQuestion({
          kind: 'carryOver',
          result,
          withNewPicture: request.withNewPicture,
          subject: request.subject,
          systemUpdated,
          labels: request.labels,
          answer: (choice) => {
            setQuestion(null);
            resolve(choice);
          },
        });
      });
      if (!keepMine) return null;

      const merged = withChoices(result, keepMine);
      try {
        return await request.save(merged, latest.updatedAt, keys?.version);
      } catch (error) {
        if (!isOutdatedSave(error)) throw error;
        systemUpdated = isGameSystemChanged(error);
        if (systemUpdated) void refetchGameSystems(queryClient, request.gameSystem);
        opened = latest.data as CharacterData;
        edited = merged;
      }
    }
  }, []);

  let dialog: ReactNode = null;
  if (question?.kind === 'carryOver') {
    dialog = (
      <StaleSaveDialog
        result={question.result}
        withNewPicture={question.withNewPicture}
        subject={question.subject}
        systemUpdated={question.systemUpdated}
        labels={question.labels}
        onSave={(keepMine) => question.answer(keepMine)}
        onKeepEditing={() => question.answer(null)}
      />
    );
  } else if (question?.kind === 'systemChanged') {
    dialog = <SystemChangedDialog subject={question.subject} onKeepEditing={question.answer} />;
  }

  return { reapply, dialog, asking: question !== null };
}
