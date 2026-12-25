/**
 * A library's create and edit form as a step of its own on a small screen.
 *
 * The Creature Library and Token Templates open their form under their list.
 * On a narrow or a low screen that left the list next to no room, so there
 * the form takes the list's place instead: the panel hides the list while
 * `asStep`, shows <BackToList> above the form, and calls `opened` and
 * `closed` as the form opens and closes. Focus then moves to the form's
 * heading as it opens. On a bigger screen the form opens under the list, and
 * focus moves to the heading only when the control that opened it goes, as an
 * Edit button does when its row folds.
 *
 * On every screen focus goes back to the control that opened the form as it
 * closes, whichever way it closes. An Edit button that went with its row is
 * found again by its `data-form-opener`, once the panel has opened the row
 * again; where its row is no longer listed, the list's own create button
 * (`createButtonRef`) takes focus.
 *
 * Narrow is the campaign page's width (COMPACT_LAYOUT_QUERY), and a phone on
 * its side always counts. Any other window is asked for its room: the list
 * needs LIST_ROOM and the form FORM_ROOM beside the panel's other parts,
 * which are measured as the form opens (`listRef`). They are measured once,
 * so a message or a fold that opens later moves nobody's form; the window's
 * height is followed.
 */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type RefObject } from 'react';
import { ArrowLeft } from 'lucide-react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { COMPACT_LAYOUT_QUERY, SHORT_SCREEN_QUERY } from '@/constants/layout';

/** The least a list keeps beside the form: two rows under a heading, in pixels, or this share of the window if that is more. */
const LIST_ROOM = 144;
const LIST_SHARE = 0.2;
/** The least height the form is of use in: its heading and two rows of its fields. */
const FORM_ROOM = 170;

/** The least height the list keeps beside the form in a window this tall. */
function listRoom(windowHeight: number): number {
  return Math.max(LIST_ROOM, Math.round(LIST_SHARE * windowHeight));
}

/** Whether a window has room for the list and the form beside `parts` pixels of the panel's other parts. */
function hasRoomForBoth(windowHeight: number, parts: number): boolean {
  return windowHeight - parts - listRoom(windowHeight) >= FORM_ROOM;
}

/** The height of everything in the panel but its list; null where nothing is laid out. */
function partsBeside(list: HTMLElement | null): number | null {
  const panel = list?.closest('[role="dialog"]');
  if (!list || !panel || panel.clientHeight === 0) return null;
  return panel.clientHeight - list.offsetHeight;
}

/** The control that opened the form, or the one drawn in its place since; null where neither is on the page. */
function openerNow(opener: HTMLElement | null, list: HTMLElement | null): HTMLElement | null {
  if (opener?.isConnected) return opener;
  const name = opener?.dataset.formOpener;
  if (!name || !list) return null;
  return Array.from(list.querySelectorAll<HTMLElement>('[data-form-opener]')).find((el) => el.dataset.formOpener === name) ?? null;
}

function onWindowResize(changed: () => void): () => void {
  window.addEventListener('resize', changed);
  return () => window.removeEventListener('resize', changed);
}

export interface LibraryFormStep {
  /** The form is open as a step of its own: hide the list and let the form fill the panel. */
  asStep: boolean;
  /** For the list's scrolling box, whose room decides whether a form opens under it. */
  listRef: RefObject<HTMLDivElement | null>;
  /** For the same box: the height it keeps while the form is open under it. */
  listStyle: CSSProperties | undefined;
  /** For the form's heading, which takes focus as the step opens. Give it tabIndex -1. */
  headingRef: RefObject<HTMLHeadingElement | null>;
  /** For the list's create button, which takes focus when the control that opened the form has gone. */
  createButtonRef: RefObject<HTMLButtonElement | null>;
  /** Call as the form opens, also in place of another, with the control that opened it. Answers whether the form is a step of its own. */
  opened: (opener: HTMLElement) => boolean;
  /** Call as the form closes: by Back, Cancel or a save. */
  closed: () => void;
}

/**
 * `formOpen` is whether the panel's form is open, at any size; `reserve`, the
 * height in pixels that the panel's other parts can still grow by with the
 * form under the list, as a closed fold there can.
 */
export function useLibraryFormStep(formOpen: boolean, reserve = 0): LibraryFormStep {
  const narrow = useMediaQuery(COMPACT_LAYOUT_QUERY);
  const short = useMediaQuery(SHORT_SCREEN_QUERY);
  const windowHeight = useSyncExternalStore(onWindowResize, () => window.innerHeight);
  // Measured as the form opens, the reserve included.
  const [parts, setParts] = useState<number | null>(null);
  const isStep = (measured: number | null) =>
    narrow || short || (measured !== null && !hasRoomForBoth(windowHeight, measured));
  const asStep = formOpen && isStep(parts);
  const listRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const createButtonRef = useRef<HTMLButtonElement | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  // Where focus goes once the form has opened or closed, asked for by
  // `opened` and `closed`; a screen crossing the size while the form is open
  // moves nothing.
  const focusNext = useRef<'heading' | 'heading unless the opener stays' | 'opener' | null>(null);
  // Counts the openings, as one in place of another leaves `formOpen` as it was.
  const [openings, setOpenings] = useState(0);

  useEffect(() => {
    const target = focusNext.current;
    focusNext.current = null;
    if (target === 'heading' || (target !== null && target !== 'opener' && !opener.current?.isConnected)) headingRef.current?.focus();
    if (target === 'opener') {
      // A save can close the form after focus has gone on to the search box.
      const panel = listRef.current?.closest('[role="dialog"]');
      if (!panel?.contains(document.activeElement)) (openerNow(opener.current, listRef.current) ?? createButtonRef.current)?.focus();
      opener.current = null;
    }
  }, [formOpen, openings]);

  const opened = (control: HTMLElement) => {
    opener.current = control;
    setOpenings((count) => count + 1);
    // Opened in place of another, the form is where that one was.
    let step = asStep;
    if (!formOpen) {
      const beside = partsBeside(listRef.current);
      const measured = beside === null ? null : beside + reserve;
      setParts(measured);
      step = isStep(measured);
    }
    focusNext.current = step ? 'heading' : 'heading unless the opener stays';
    return step;
  };

  const closed = useCallback(() => {
    focusNext.current = 'opener';
  }, []);

  const listStyle = formOpen && !asStep ? { minHeight: listRoom(windowHeight) } : undefined;

  return { asStep, listRef, listStyle, headingRef, createButtonRef, opened, closed };
}

/** The way back from a form's step to the list, above the form. */
export function BackToList({ onClick }: { onClick: () => void }) {
  return (
    <div className="px-4 py-2 border-b border-moss-green/10 shrink-0">
      <button
        type="button"
        onClick={onClick}
        className="touch-target inline-flex items-center gap-1.5 text-sm font-medium text-brand-ink hover:text-brand-ink/80 transition-colors"
      >
        <ArrowLeft className="w-4 h-4" aria-hidden="true" />
        Back to the list
      </button>
    </div>
  );
}
