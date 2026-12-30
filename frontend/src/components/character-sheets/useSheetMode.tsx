/**
 * Reading or editing, for a sheet on a page: every game system's page sheet
 * switches between its read-only view and its editor through this.
 *
 * Cancel asks before it drops changes, as the editor window does, and goes
 * back to the view at once with none. Whichever way the editor closes, the
 * button that had the keyboard goes with it, so the keyboard is put on Edit.
 */

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import DiscardSheetChanges from '@/components/character/DiscardSheetChanges';
import { isFocusOnNothing } from '@/utils/focusLost';
import type { CharacterSheetProps, SheetSave } from './types';

export interface SheetMode {
  editing: boolean;
  /** Opens the editor. */
  edit: () => void;
  /** The button that calls `edit`, for the view. */
  editRef: RefObject<HTMLButtonElement | null>;
  /** For the editor. It leaves by `onDone` once nothing in it is unsaved, so what was typed during a save is kept. */
  editor: { onSave: SheetSave; onCancel: () => void; onDone: () => void; onDirtyChange: (dirty: boolean) => void };
  /** The question. Render it beside the view and the editor, always. */
  question: ReactNode;
}

export function useSheetMode({ mode, onSave, onDirtyChange, onEditStart, onEditEnd }: CharacterSheetProps): SheetMode {
  const [editing, setEditing] = useState(mode === 'edit');
  const [asking, setAsking] = useState(false);
  const unsaved = useRef(false);
  const editRef = useRef<HTMLButtonElement>(null);

  // Each time the editor opens, its form is made from the character passed now.
  const started = useEffectEvent(() => onEditStart?.());
  const ended = useEffectEvent(() => onEditEnd?.());
  useLayoutEffect(() => {
    if (!editing) return undefined;
    started();
    return () => ended();
  }, [editing]);

  const wasEditing = useRef(editing);
  useEffect(() => {
    const closed = wasEditing.current && !editing;
    wasEditing.current = editing;
    if (!closed) return;
    // Nowhere, or in a question that is fading out; anywhere else, the user put it there.
    const [active, button] = [document.activeElement, editRef.current];
    const dialog = active?.closest('[role="dialog"]');
    if (isFocusOnNothing() || (dialog && !dialog.contains(button))) button?.focus();
  }, [editing]);

  const tellHost = useRef(onDirtyChange);
  useLayoutEffect(() => { tellHost.current = onDirtyChange; });
  const reportDirty = useCallback((dirty: boolean) => {
    unsaved.current = dirty;
    // A save under way may finish with the question up.
    if (!dirty) setAsking(false);
    tellHost.current?.(dirty);
  }, []);

  const close = () => {
    // Nothing is left that a host could warn about.
    reportDirty(false);
    setEditing(false);
  };

  return {
    editing,
    edit: () => setEditing(true),
    editRef,
    editor: {
      onSave: async (...sheet) => { await onSave?.(...sheet); },
      onCancel: () => { if (unsaved.current) setAsking(true); else close(); },
      onDone: () => setEditing(false),
      onDirtyChange: reportDirty,
    },
    question: <DiscardSheetChanges isOpen={asking} onDiscard={close} onKeep={() => setAsking(false)} />,
  };
}
