/**
 * Rolling from a character sheet, as the 5E and Fantasy d20 sheets do.
 *
 * - A click or a tap on a d20 test (an ability check, a save, a skill, an
 *   attack) rolls it in the sheet's Roll mode; one on a damage roll or a hit
 *   die rolls it as written, since advantage is a rule for tests only.
 * - A right-click on a test, or a finger held on it for half a second, opens
 *   the roll menu (SheetRollPopup) there, whose choice is the roll's mode
 *   whatever Roll mode is set to.
 *
 * The press is told apart at the sheet's root, for every row that carries
 * `rollTarget`'s attributes, so a row in a list needs no handler of its own
 * for it. It is the panels' long-press (hooks/useLongPress.ts), so its
 * numbers, Android's own long-press and the click iOS sends as the finger
 * lifts are handled as they are on the map. Elsewhere on the sheet the
 * browser keeps its own long-press and right-click. The sheet holds no roll
 * state of its own; this holds the open menu.
 * - From the keyboard every roll is a control in the tab order (`rollControl`):
 *   Enter or Space clicks it, so a key rolls exactly as a click does, and
 *   Shift+F10 or the menu key on a test opens its roll menu under it. The
 *   menu gives the focus back to the control as it closes.
 */

import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { useLongPress } from '@/hooks/useLongPress';
import { applyRollMode, getModeLabels, type RollMode } from '@/utils/rollModes';
import { SheetRollPopup, type RollPoint } from './SheetRollPopup';

/**
 * Roll at the table; resolves whether the roll was made, when the host can
 * tell. `secret` is given, as true, for a roll that must go to the GM alone
 * wherever it is made: a roll of a part of a package's sheet for the GM.
 */
export type SheetRollHandler = (expression: string, purpose: string, secret?: boolean) => void | Promise<boolean>;

/** What marks an element as a d20 test the roll menu offers. */
const ROLL_TARGET = '[data-roll]';

/**
 * The attributes of a row that rolls a d20 test: its roll as a Normal one,
 * which the menu reads, and the title that says how to reach the menu. The
 * row adds `select-none [-webkit-touch-callout:none]` to its classes, so a
 * held finger selects no text and iOS shows no callout.
 */
export function rollTarget(expression: string, purpose: string, gameSystem: string | null) {
  const labels = getModeLabels(gameSystem);
  return {
    'data-roll': expression,
    'data-roll-purpose': purpose,
    title: `Click: roll  |  Right-click or press and hold: ${labels.advantage} / ${labels.disadvantage}`,
  };
}

/**
 * The mark of an element that rolls when pressed and is no d20 test (a
 * damage roll, a hit die, a Horror d100 skill), so the roll's feedback
 * pulses it as it does a test (hooks/useRollFeedback.ts).
 */
export const sheetRoll = { 'data-sheet-roll': '' } as const;

/**
 * The test whose roll menu an element opens: the nearest one around it. A
 * roll of its own inside that test (an attack's damage) opens none, since
 * the menu would roll the test.
 */
function menuTargetOf(element: Element): Element | null {
  const target = element.closest(ROLL_TARGET);
  if (!target) return null;
  const own = element.closest('[data-sheet-roll]');
  return own && own !== target && target.contains(own) ? null : target;
}

/** What `rollTarget` gives a row. */
export type RollTargetProps = ReturnType<typeof rollTarget>;

/**
 * The attributes of a value in a rolling row that does not roll, such as
 * damage the dice cannot read: a title of its own giving the dice parser's
 * reason, in place of the row's, and the mark the row's hover classes look
 * for (`hover:not-has-[[data-not-a-roll]:hover]:…`, and its dice icon's
 * `group-hover:not-group-has-[[data-not-a-roll]:hover]:…`), so the row does
 * not light up while the pointer is on the value. The value adds
 * `cursor-default` to its classes.
 */
export function notARoll(problem: string) {
  return { 'data-not-a-roll': '', title: problem };
}

/**
 * The classes that show which control that rolls has the keyboard's focus:
 * the ring the sheet's other controls show, in the theme's brand colour.
 */
export const ROLL_FOCUS_RING = 'focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-ink';

/**
 * Enter or Space on a control that rolls clicks it, so the key reaches the
 * same click handler a pointer does and rolls once. A key held down rolls
 * once, and Space does not scroll the page. A key pressed on something
 * inside the control is left to that.
 */
function clickOnKey(event: KeyboardEvent<HTMLElement>) {
  if (event.target !== event.currentTarget) return;
  if (event.key !== 'Enter' && event.key !== ' ') return;
  if (event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  if (event.repeat) return;
  event.currentTarget.click();
}

/**
 * For a `<button>` that rolls: the browser clicks a button again on every
 * repeat of a held Enter, which would roll each time. The repeats are
 * refused, so a held key rolls once, as it does on a `rollControl`.
 */
export function oneRollForAHeldKey(event: KeyboardEvent<HTMLElement>) {
  if (event.repeat && event.key === 'Enter') event.preventDefault();
}

/**
 * The attributes that make an element of a sheet that rolls a control the
 * keyboard can use, where it cannot be a `<button>` (it holds block content
 * a button may not, or a table's cell): it is in the tab order, named
 * `name` (what it rolls, "Roll Stealth Check, +5"), and rolls on Enter or
 * Space. The key clicks it, so the click handler that rolls may be its own
 * or an ancestor's: a card whose attack and damage roll apart puts this on
 * its attack and its damage, each the click reaches the card from, and no
 * control that rolls is put inside another. The element adds
 * ROLL_FOCUS_RING to its classes.
 */
export function rollControl(name: string) {
  return { role: 'button', tabIndex: 0, 'aria-label': name, onKeyDown: clickOnKey } as const;
}

interface OpenMenu { at: RollPoint; expression: string; purpose: string }

/** For the sheet's root element. */
export interface SheetRollRootProps {
  onPointerDown?: (event: PointerEvent<Element>) => void;
  onPointerMove?: (event: PointerEvent<Element>) => void;
  onPointerUp?: (event: PointerEvent<Element>) => void;
  onPointerCancel?: (event: PointerEvent<Element>) => void;
  onContextMenu?: (event: MouseEvent<Element>) => void;
  onKeyDown?: (event: KeyboardEvent<Element>) => void;
}

/** The keys that open an element's menu: the menu key, and Shift+F10 where a keyboard has none. */
const isMenuKey = (event: KeyboardEvent<Element>) => event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10');

export interface SheetRolls {
  /** Rolls as written: a damage roll, a hit die. Closes the menu. A secret roll goes to the GM alone. */
  roll: (expression: string, purpose: string, secret?: boolean) => void | Promise<boolean>;
  /** Rolls a d20 test, given as a Normal roll, in the sheet's Roll mode. Closes the menu. */
  rollTest: (expression: string, purpose: string, secret?: boolean) => void | Promise<boolean>;
  /** Spread on the sheet's root: the right-click and the press and hold, for every test in it. None where the sheet cannot roll. */
  rootProps: SheetRollRootProps;
  /** The open menu, for the sheet to render; null while none is. */
  menu: ReactNode;
}

export function useSheetRolls(
  onRoll: SheetRollHandler | undefined,
  gameSystem: string | null,
  rollMode: RollMode = 'normal'
): SheetRolls {
  const [open, setOpen] = useState<OpenMenu | null>(null);
  // The test the open menu is for, which a menu key's own contextmenu,
  // following the key, finds already open.
  const openOn = useRef<Element | null>(null);

  const close = () => {
    openOn.current = null;
    setOpen(null);
  };

  const roll = (expression: string, purpose: string, secret?: boolean) => {
    close();
    return secret === true ? onRoll?.(expression, purpose, true) : onRoll?.(expression, purpose);
  };

  const rollTest = (expression: string, purpose: string, secret?: boolean) => {
    const inMode = applyRollMode(expression, purpose, rollMode, gameSystem);
    return roll(inMode.expression, inMode.purpose, secret);
  };

  const openFor = (target: Element, at: RollPoint) => {
    if (!(target instanceof HTMLElement)) return;
    const { roll: expression, rollPurpose: purpose } = target.dataset;
    if (expression === undefined || purpose === undefined) return;
    openOn.current = target;
    setOpen({ at, expression, purpose });
  };

  const press = useLongPress((at, on) => openFor(on, at), { within: ROLL_TARGET });

  // A sheet that can no longer roll drops its menu, and with it the test
  // the menu was open for.
  useEffect(() => {
    if (!onRoll) openOn.current = null;
  }, [onRoll]);

  const rootProps: SheetRollRootProps = onRoll ? {
    onPointerDown: (event) => {
      if (event.target instanceof Element && menuTargetOf(event.target) === null) return;
      press.onPointerDown(event);
    },
    onPointerMove: press.onPointerMove,
    onPointerUp: press.onPointerUp,
    onPointerCancel: press.onPointerCancel,
    onContextMenu: (event) => {
      const target = event.target instanceof Element ? menuTargetOf(event.target) : null;
      if (!target) return;
      // Android's own long-press of a finger the press is timing: it opens
      // the menu once, whichever of the two comes first.
      if (press.takeContextMenu(event)) return;
      event.preventDefault();
      if (openOn.current === target) return;
      openFor(target, { clientX: event.clientX, clientY: event.clientY });
    },
    // The menu key on the focused control of a test opens its menu under
    // the control, where the key gives no point of its own.
    onKeyDown: (event) => {
      if (!isMenuKey(event) || !(event.target instanceof Element)) return;
      const target = menuTargetOf(event.target);
      if (!target) return;
      event.preventDefault();
      const box = event.target.getBoundingClientRect();
      openFor(target, { clientX: box.left, clientY: box.bottom });
    },
  } : {};

  const menu = open && onRoll ? (
    <SheetRollPopup
      at={open.at}
      expression={open.expression}
      purpose={open.purpose}
      gameSystem={gameSystem}
      onRoll={(expression, purpose) => { void roll(expression, purpose); }}
      onClose={close}
    />
  ) : null;

  return { roll, rollTest, rootProps, menu };
}
