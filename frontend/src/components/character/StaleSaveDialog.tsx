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
 * The editor that opens over a sheet, the full-page Character Editor and Edit
 * Template use `useStaleSaveReapply`, so they behave the same way.
 */

import { useCallback, useState } from 'react';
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
import { isStaleCharacterSave } from '@/utils/staleCharacter';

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
  /** What the sheet calls its places, where its keys are not words: an installed package's labels. */
  labels?: PathLabel;
  onSave: (keepMine: boolean[]) => void;
  onKeepEditing: () => void;
}

export function StaleSaveDialog({
  result,
  withNewPicture,
  subject = 'character',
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
          {CHANGED_ELSEWHERE[subject]} Nothing you typed has been saved yet. Your changes have been put onto the newest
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
                  <label className="flex items-start gap-2">
                    <input
                      type="radio"
                      name={`stale-save-${key}`}
                      checked={choices[i] === true}
                      onChange={() => setChoices((prev) => prev.map((c, j) => (j === i ? true : c)))}
                    />
                    <span>Yours: {describeValue(conflict.mine)}</span>
                  </label>
                  <label className="flex items-start gap-2">
                    <input
                      type="radio"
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

/** A stored character or template: its sheet, and the version it is. */
interface Versioned {
  data: unknown;
  updatedAt: string;
}

export interface StaleSaveRequest<T extends Versioned> {
  /** The sheet as the editor opened it: what the user's changes are measured from. */
  opened: CharacterData;
  /** What the refused save sent. */
  edited: CharacterData;
  /** A new token picture goes with the save. */
  withNewPicture: boolean;
  /** What is being saved, for the dialog's wording. A character when left out. */
  subject?: StaleSaveSubject;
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
  /** Saves `data` as made from the version stored at `updatedAt`. */
  save: (data: CharacterData, updatedAt: string) => Promise<T>;
}

interface Question {
  result: Reapplied<CharacterData>;
  withNewPicture: boolean;
  subject?: StaleSaveSubject;
  labels?: PathLabel;
  answer: (keepMine: boolean[] | null) => void;
}

/**
 * Handles a stale save for an editor host. `reapply` resolves with the stored
 * character or template once the user has confirmed and the save has gone
 * through, or with null when they chose to keep editing. A save refused as
 * stale again, because it changed once more meanwhile, starts over from the
 * version that was just shown. Any other failure is thrown, for the host to report.
 */
export function useStaleSaveReapply() {
  const [question, setQuestion] = useState<Question | null>(null);

  const reapply = useCallback(async <T extends Versioned>(request: StaleSaveRequest<T>): Promise<T | null> => {
    let opened = request.opened;
    let edited = request.edited;
    for (;;) {
      const latest = await request.fetchLatest();
      request.onLatest?.(latest);
      const result = reapplyEdits(opened, edited, latest.data as CharacterData, await request.sheetKeys?.(latest.data));
      const keepMine = await new Promise<boolean[] | null>((resolve) => {
        setQuestion({
          result,
          withNewPicture: request.withNewPicture,
          subject: request.subject,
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
        return await request.save(merged, latest.updatedAt);
      } catch (error) {
        if (!isStaleCharacterSave(error)) throw error;
        opened = latest.data as CharacterData;
        edited = merged;
      }
    }
  }, []);

  const dialog = question ? (
    <StaleSaveDialog
      result={question.result}
      withNewPicture={question.withNewPicture}
      subject={question.subject}
      labels={question.labels}
      onSave={(keepMine) => question.answer(keepMine)}
      onKeepEditing={() => question.answer(null)}
    />
  ) : null;

  return { reapply, dialog, asking: question !== null };
}
