// ============================================
// useFocusTrap — Accessibility hook for modals
// ============================================
//
// Traps keyboard focus inside a container when `isOpen` is true.
// Restores focus to the previously focused element on close.
// Handles Escape key to close the modal.
//
// With one dialog open over another, only the top one acts on a key. Every
// open trap listens on the document, so each used to act: Escape closed them
// all, and on Tab the lower one pulled focus to its own first control, which
// the top one then pulled back to its first, so its other controls could not
// be reached. A field that should take focus as a dialog opens carries
// `data-autofocus`, which the trap focuses. React's `autoFocus` moves focus
// before the trap records where it came from, so focus could not return to
// the opener, and the trap then moved it to the first control anyway.
//
// Focus goes back to the control that opened the dialog. A control that is
// turned off while its work runs (Remove, counting what a game system holds;
// Save, while it saves) loses focus when it is turned off, so nothing holds
// focus as the dialog opens; the page remembers the last control that had
// focus, and the dialog returns there when nothing held it. A control still
// turned off as the dialog closes (Save stays off while the stale-save dialog
// it opened waits for an answer) takes focus once it is turned on again, if
// nothing else has taken it meanwhile.
//
// On the campaign page's compact layout the browser's Back closes the dialog
// on top as Escape does (components/campaign/compact/sheetHistory.ts), so an
// open trap there holds a place on the history; the desktop's is untouched.

import { useEffect, useRef } from 'react';
import { useCompactLayout } from '@/contexts/LayoutContext';
import { dialogOpened, nextOpening } from '@/components/campaign/compact/sheetHistory';
import { follows } from '@/utils/focusBeside';
import { isFocusOnNothing, isWaitingAt } from '@/utils/focusLost';

const FOCUSABLE_SELECTORS = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[contenteditable="true"]',
  '[tabindex]',
].join(', ');

/**
 * Whether `element` can take the focus. One that is not on the screen does
 * not, and says nothing of it: a file input behind a button of its own was a
 * dialog's first control, so the focus stayed on the page behind and Tab
 * could not get in.
 */
function takesFocus(element: HTMLElement): boolean {
  if (element.matches(':disabled, input[type="hidden"]') || element.closest('[inert]') || getComputedStyle(element).visibility === 'hidden') return false;
  for (let at: HTMLElement | null = element; at; at = at.parentElement) {
    if (getComputedStyle(at).display === 'none') return false;
    // Shut, a <details> shows its summary alone.
    if (at.parentElement?.matches('details:not([open])') && at.tagName !== 'SUMMARY') return false;
  }
  return true;
}

/** Whether Tab stops at `element`: not at a tab, nor at a radio button, that is not the one chosen, though it may be the last in a dialog. */
function isTabStop(element: HTMLElement): boolean {
  if (element.tabIndex < 0 || !takesFocus(element)) return false;
  if (!(element instanceof HTMLInputElement) || element.type !== 'radio' || element.name === '' || element.checked) return true;
  const { name, form } = element;
  return ![...document.querySelectorAll<HTMLInputElement>('input[type="radio"]:checked')].some((one) => one.name === name && one.form === form);
}

/** The first of a container's controls that Tab stops at, or the last. */
function tabStop(container: HTMLElement, end: 'first' | 'last'): HTMLElement | undefined {
  const found = [...container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTORS)];
  return (end === 'first' ? found : found.reverse()).find(isTabStop);
}

/**
 * Whether Tab leaves `active` as it leaves `stop`: they are one control, or
 * two radio buttons of a question with no answer yet, which Tab passes
 * together.
 */
function sameStop(active: Element | null, stop: HTMLElement): boolean {
  if (active === stop) return true;
  const radio = (el: Element | null): el is HTMLInputElement => el instanceof HTMLInputElement && el.type === 'radio' && el.name !== '';
  return radio(active) && radio(stop) && active.name === stop.name && active.form === stop.form;
}

/** The last element that took focus, which a dialog opened with nothing focused returns to. */
let lastFocused: HTMLElement | null = null;
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (event) => {
    if (event.target instanceof HTMLElement && !isWaitingAt(event.target)) lastFocused = event.target;
  });
}

/** How long a control still turned off as its dialog closes is waited for. */
const RETURN_WAIT_MS = 30_000;

/**
 * Puts focus back on the control a dialog came from. One still turned off is
 * focused when it is turned on again, unless the user has put focus
 * somewhere meanwhile or it has left the page.
 */
function returnFocus(target: HTMLElement | null): void {
  if (target === null || !target.isConnected) return;
  if (!target.matches(':disabled')) {
    target.focus();
    return;
  }
  const stop = (event?: Event) => {
    if (event && isWaitingAt(event.target)) return;
    observer.disconnect();
    document.removeEventListener('focusin', stop);
    window.clearTimeout(timer);
  };
  const observer = new MutationObserver(() => {
    if (!target.isConnected) {
      stop();
      return;
    }
    if (target.matches(':disabled')) return;
    stop();
    if (isFocusOnNothing()) target.focus();
  });
  observer.observe(target, { attributes: true, attributeFilter: ['disabled'] });
  document.addEventListener('focusin', stop);
  const timer = window.setTimeout(stop, RETURN_WAIT_MS);
}

/** An open trap, known by its identity. */
type OpenTrap = object;

/** The open traps, oldest first; only the last acts on a key. */
const openTraps: OpenTrap[] = [];

/**
 * Whether any dialog's focus trap is open. The map's keys stand aside while
 * one is: the trap takes only Tab and Escape, so arrows and the rest would
 * otherwise reach the map behind the dialog.
 */
export function isAnyTrapOpen(): boolean {
  return openTraps.length > 0;
}

export interface FocusTrapOptions {
  /**
   * Leave the focus where it is as the trap begins when it is already inside
   * the container: a panel that becomes a dialog while open, such as a sheet
   * made full height, keeps the control in use.
   */
  keepFocusInside?: boolean;
  /**
   * Whether the browser's Back closes the dialog on the compact layout,
   * through the close Escape calls. True unless set false, as a sheet that
   * answers Back itself does (compact/BottomSheet.tsx).
   */
  closesOnBack?: boolean;
}

/**
 * Traps keyboard focus inside a dialog container.
 *
 * @param isOpen  Whether the modal is currently open
 * @param onClose Called when the user presses Escape
 * @returns A ref to attach to the modal's root element
 */
export function useFocusTrap(isOpen: boolean, onClose?: () => void, options: FocusTrapOptions = {}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  // Keep a stable ref to the latest onClose callback.
  // This prevents the effect from re-running every time the parent re-renders
  // (which would steal focus from inputs on every keystroke).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const keepFocusInsideRef = useRef(options.keepFocusInside === true);
  keepFocusInsideRef.current = options.keepFocusInside === true;
  const closesOnBack = useCompactLayout() && options.closesOnBack !== false;

  // When the trap opened, among the dialogs and sheets (sheetHistory's
  // nextOpening), so its hold on the history keeps its place.
  const openedRef = useRef(0);

  useEffect(() => {
    if (!isOpen) return;

    const trap: OpenTrap = {};
    openTraps.push(trap);
    openedRef.current = nextOpening();

    // Remember the element that had focus before the modal opened; where
    // nothing has, the last one that did, if it is still on the page and is
    // not in the dialog.
    const active = document.activeElement as HTMLElement | null;
    const nothingFocused = isFocusOnNothing();
    const last = lastFocused;
    previousFocusRef.current = nothingFocused && last !== null && last.isConnected && !containerRef.current?.contains(last) ? last : active;

    // Focus the marked field, or else the first focusable element, after the
    // DOM has settled. Where the focus has moved into the dialog since it
    // opened, the user put it there before the frame came (a slow device, a
    // large sheet), and it stays: moving it would send what they type next
    // somewhere else.
    const focusedAtOpen = document.activeElement;
    const frame = requestAnimationFrame(() => {
      const container = containerRef.current;
      if (!container) return;
      const focused = document.activeElement;
      if (container.contains(focused) && (keepFocusInsideRef.current || focused !== focusedAtOpen)) return;

      const marked = [...container.querySelectorAll<HTMLElement>('[data-autofocus]')].find(takesFocus);
      const first = marked ?? tabStop(container, 'first');
      if (first) {
        first.focus();
      } else {
        // If nothing is focusable, make the container itself focusable
        container.setAttribute('tabindex', '-1');
        container.focus();
      }
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (openTraps[openTraps.length - 1] !== trap) return;

      // Escape closes the modal, and nothing behind it sees the key
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (onCloseRef.current) {
          e.preventDefault();
          onCloseRef.current();
        }
        return;
      }

      if (e.key !== 'Tab') return;

      const container = containerRef.current;
      if (!container) return;

      const first = tabStop(container, 'first');
      const last = tabStop(container, 'last');
      const active = document.activeElement;
      // With nothing to go to, the focus stays on the dialog.
      if (!first || !last) {
        e.preventDefault();
        return;
      }

      // A heading that has the focus may be before the first of them, or past the last.
      if (e.shiftKey) {
        // Shift+Tab: wrap from first → last
        if (active === null || sameStop(active, first) || follows(first, active) || !container.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else {
        // Tab: wrap from last → first
        if (active === null || sameStop(active, last) || !container.contains(active) || (follows(active, last) && !last.contains(active))) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', handleKeyDown);
      openTraps.splice(openTraps.indexOf(trap), 1);
      // Restore focus to the element that was focused before the modal opened
      returnFocus(previousFocusRef.current);
    };
  // onCloseRef is stable (created by useRef) — no need to include it.
   
  }, [isOpen]);

  // Its own effect, so a layout that changes while the dialog is open takes
  // or gives back the history's entry without the trap starting over. After
  // the trap's, which takes the dialog's place as it opens.
  useEffect(() => {
    if (!isOpen || !closesOnBack) return;
    const entry = dialogOpened(() => onCloseRef.current?.(), openedRef.current);
    return () => entry.release();
  }, [isOpen, closesOnBack]);

  return containerRef;
}
