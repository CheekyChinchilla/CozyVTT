/**
 * The question a library's form asks before what was typed in it is lost.
 *
 * The Creature Library's and Token Templates' forms can be left in many ways:
 * Cancel, the form's X, Back to the list, closing the panel, Edit on another
 * row, the button for a new one. The panel sends each through `leave`, which
 * goes at once from a form left as it opened and otherwise asks first, as the
 * character sheet's editor and a document do. Leaving the page asks too
 * (useLeaveQuestion). The form says whether it holds
 * anything unsaved through `useReportUnsaved`; a save closes it without
 * asking.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import { useUnsavedWorkGuard } from '@/hooks/useUnsavedWorkGuard';
import { useCompactLayout } from '@/contexts/LayoutContext';
import { useLeaveQuestion } from '@/hooks/useLeaveQuestion';

export interface UnsavedForm {
  /** For the form's `useReportUnsaved`. */
  onUnsavedChange: (unsaved: boolean) => void;
  /** Does `then`, which closes or replaces the form, once nothing unsaved is lost by it or the user has said to discard it. */
  leave: (then: () => void) => void;
  /** The question. Render it beside the panel, always. */
  question: ReactNode;
}

/** `thing` is what the form makes, as its message names it: "creature". */
export function useUnsavedForm(thing: string): UnsavedForm {
  // The ref is read by the way out pressed, before a render brings the state.
  const unsaved = useRef(false);
  const [holdsWork, setHoldsWork] = useState(false);
  // On the compact layout the browser's Back closes the panel, which asks as it does.
  const page = useLeaveQuestion(holdsWork, { holdBack: !useCompactLayout() });
  // What was asked for, while the question is up.
  const [leaving, setLeaving] = useState<(() => void) | null>(null);

  const onUnsavedChange = useCallback((now: boolean) => {
    unsaved.current = now;
    setHoldsWork(now);
    // A save under way may close the form with the question up.
    if (!now) setLeaving(null);
  }, []);

  const leave = (then: () => void) => {
    if (unsaved.current) setLeaving(() => then);
    else then();
  };

  const question = (
    <ConfirmDialog
      isOpen={leaving !== null || page.asking}
      title="Discard your changes?"
      message={`What you changed in this ${thing} has not been saved. If you leave it now, it is lost.`}
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      variant="danger"
      onConfirm={() => {
        setLeaving(null);
        if (page.asking) {
          page.answer(true);
          return;
        }
        // Answered: the panel's own way out does not ask again as it slides away.
        unsaved.current = false;
        setHoldsWork(false);
        leaving?.();
      }}
      onCancel={() => {
        setLeaving(null);
        page.answer(false);
      }}
    />
  );

  return { onUnsavedChange, leave, question };
}

/**
 * Tells the panel whether the form holds anything unsaved: a value in
 * `fields` that differs from the one it opened with, or `changedElsewhere`,
 * for work kept another way. While it does, the page stays where it is for
 * whoever is signed out; answers whether they are (useUnsavedWorkGuard).
 */
export function useReportUnsaved(fields: readonly unknown[], changedElsewhere: boolean, onUnsavedChange: (unsaved: boolean) => void): boolean {
  const now = JSON.stringify(fields);
  const [opened] = useState(now);
  const unsaved = changedElsewhere || now !== opened;
  // As the change is drawn: the panel then holds the page in the same task.
  useLayoutEffect(() => {
    onUnsavedChange(unsaved);
    return () => onUnsavedChange(false);
  }, [unsaved, onUnsavedChange]);
  return useUnsavedWorkGuard(unsaved, { ofCampaign: true });
}

/**
 * For a form's save: `close` closes the form if it is still the one that is
 * open. A save can finish after its form was left for another, which keeps
 * what is typed in it.
 */
export function useCloseWhenSaved(close: () => void): () => void {
  const open = useRef(false);
  useEffect(() => {
    open.current = true;
    return () => { open.current = false; };
  }, []);
  return () => {
    if (open.current) close();
  };
}

/** Whether two values hold the same data. */
export function sameData(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
