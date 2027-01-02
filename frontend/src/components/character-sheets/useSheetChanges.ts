/**
 * Whether a sheet's editor holds changes that have not been saved.
 *
 * The sheet as it stands is compared with the one it opened as, or was last
 * saved as, so a change counts however it is made: typed, pressed with the
 * pointer or with the keyboard, or worked out from another box. Typed and put
 * back, it is no change. An editor that corrects stored numbers does it as it
 * makes its form, so the sheet it opens as holds them already.
 *
 * The header colour and a newly chosen token picture are kept outside the
 * form, and are changes too.
 */

import { useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';

export interface HeldSheet {
  form: object;
  /** The header colour, as it would be saved. */
  colour: string;
  /** A token picture chosen and not uploaded yet. */
  picture: File | null;
}

interface SheetChanges extends HeldSheet {
  setPicture: Dispatch<SetStateAction<File | null>>;
  onDirtyChange?: (dirty: boolean) => void;
  onDone?: () => void;
}

const written = ({ form, colour, picture }: HeldSheet): string =>
  JSON.stringify({ form, colour, picture: picture && `${picture.name}:${picture.size}:${picture.lastModified}` });

/**
 * Tells the host, through `onDirtyChange`, whenever the sheet gains or loses
 * unsaved changes. Call the function answered as a save starts, and the one
 * that gives once it has gone through: a sheet not changed meanwhile is done
 * (`onDone`), and one changed while the save was in flight stays unsaved.
 *
 * Told as the change is drawn. From an ordinary effect the host heard in a
 * later task, and a sheet closed from outside in between lost its first change.
 */
export function useSheetChanges({ form, colour, picture, setPicture, onDirtyChange, onDone }: SheetChanges): () => () => void {
  const now = written({ form, colour, picture });
  const [opened] = useState(now);
  const clean = useRef(opened);
  // Always the current sheet, for reading once a save has finished.
  const latest = useRef(now);
  latest.current = now;
  const dirty = useRef(false);

  useLayoutEffect(() => {
    const changed = now !== clean.current;
    if (changed === dirty.current) return;
    dirty.current = changed;
    onDirtyChange?.(changed);
  }, [now, onDirtyChange]);

  return () => () => {
    const changedMeanwhile = latest.current !== now;
    // A picture that went up with this save is on the character now, so the
    // next save must not upload it again. One chosen while saving stays.
    if (picture) setPicture((current) => (current === picture ? null : current));
    clean.current = written({ form, colour, picture: null });
    dirty.current = changedMeanwhile;
    onDirtyChange?.(changedMeanwhile);
    if (!changedMeanwhile) onDone?.();
  };
}
