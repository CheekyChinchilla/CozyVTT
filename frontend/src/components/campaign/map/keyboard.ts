// ============================================
// The map's keys: when a token key press belongs to the map, what each key
// asks for, and MAP_SHORTCUTS, the list the ? window shows. Its keys are
// written out, as the guides' tables are read against them (documentedFacts
// in the backend); Mapmaker's tool keys are held to paintToolKeys.ts by the
// keyboard test.
//
// The map listens on the window, so it hears every key on the page. The keys
// it has always had (Tab, Escape, the wall and undo keys) keep their own
// guard in MapCanvas, `isTypingInto` alone, so they still work after a tool
// button is clicked. The token keys added beside them ask `keyBelongsToMap`
// first: they are the map's only while its focus stop, or its own menu, has
// the keyboard, so an arrow pressed after a click on the chat log scrolls the
// log. Keys are matched by what they type (`key`), never by
// where they sit (`code`), so `[` is `[` on every layout that can type it.
// ============================================

import { isTypingInto } from './typingTarget';
import { isAnyTrapOpen } from '@/hooks/useFocusTrap';
import { isArrowKey, type ArrowKey, type StepDirection } from './selection';

/**
 * Focused elements that take keys of their own: an arrow on a radio button,
 * a slider or a tab of the session rail moves that control, and Enter
 * presses a button or follows a link.
 */
const OWN_KEYS = [
  'button', 'a[href]', 'select', 'input', 'textarea', 'summary',
  '[role="button"]', '[role="link"]', '[role="tab"]', '[role="slider"]', '[role="menuitem"]',
  '[role="option"]', '[role="radio"]', '[role="checkbox"]', '[role="switch"]', '[role="spinbutton"]',
].join(', ');

const takesKeys = (el: EventTarget | null): boolean => el instanceof Element && el.matches(OWN_KEYS);

/**
 * Whether a token key press is the map's: only while `map`, its focus stop,
 * has the keyboard, or focus is inside `menu`, the map's own token menu; and
 * then not once something else on the page has used the key, not while
 * typing, not on a control that takes keys itself, and not while a dialog
 * is open.
 */
export function keyBelongsToMap(e: KeyboardEvent, map: Element | null, menu: Element | null = null): boolean {
  if (e.defaultPrevented) return false;
  const focused = document.activeElement;
  const onMap = map !== null && focused === map;
  const inMenu = menu !== null && focused !== null && menu.contains(focused);
  if (!onMap && !inMenu) return false;
  if (isTypingInto(e.target) || isTypingInto(focused)) return false;
  if (takesKeys(e.target) || takesKeys(focused)) return false;
  return !isAnyTrapOpen();
}

/** How many squares Shift and an arrow key move a token. */
export const SHIFT_SQUARES = 5;

/** A held arrow key moves a token at most once in this many milliseconds. */
export const ARROW_REPEAT_MS = 120;

/** What a key asks the map to do: with the selected token, with a door, or show the shortcuts. */
export type MapKeyAction =
  | { kind: 'move'; key: ArrowKey; squares: number }
  | { kind: 'turn'; step: 1 | -1 }
  | { kind: 'step'; direction: StepDirection }
  | { kind: 'menu' }
  | { kind: 'door' }
  | { kind: 'shortcuts' };

/** The parts of a key press the map reads. */
export type KeyPress = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'getModifierState'>;

/**
 * Whether the modifiers held leave a punctuation key to the map. Cmd is the
 * browser's (Cmd+[ is Back on a Mac). Ctrl is too, except as half of AltGr,
 * which Windows reports as Ctrl and Alt and which German and French layouts
 * type `[` and `]` with. Alt alone is a Mac's Option, which types them there.
 */
function punctuationFree(e: KeyPress): boolean {
  if (e.metaKey) return false;
  return !e.ctrlKey || e.getModifierState('AltGraph');
}

const TURNS: ReadonlyMap<string, 1 | -1> = new Map([['[', -1], [']', 1]]);
const STEPS: ReadonlyMap<string, StepDirection> = new Map([[',', -1], ['<', -1], ['.', 1], ['>', 1]]);
/** Shift+/ on a US keyboard, Shift+, on a French one: the key is ? either way. */
const SHORTCUTS_KEY = '?';
/** Opens a door's menu; a capital as Caps Lock types it. */
const DOOR_KEYS: ReadonlySet<string> = new Set(['d', 'D']);

/**
 * The action a key asks for, or null when the key is not one of the map's.
 * An arrow takes Shift for five squares and leaves Ctrl, Alt and Cmd to the
 * browser (Alt+Left is Back; Cmd+Left goes to the start of a line).
 */
export function mapKeyAction(e: KeyPress): MapKeyAction | null {
  if (isArrowKey(e.key)) {
    if (e.ctrlKey || e.metaKey || e.altKey) return null;
    return { kind: 'move', key: e.key, squares: e.shiftKey ? SHIFT_SQUARES : 1 };
  }
  if (e.key === 'Enter') {
    return e.ctrlKey || e.metaKey || e.altKey || e.shiftKey ? null : { kind: 'menu' };
  }
  if (DOOR_KEYS.has(e.key)) {
    return e.ctrlKey || e.metaKey || e.altKey || e.shiftKey ? null : { kind: 'door' };
  }
  const step = TURNS.get(e.key);
  if (step !== undefined) return punctuationFree(e) ? { kind: 'turn', step } : null;
  const direction = STEPS.get(e.key);
  if (direction !== undefined) return punctuationFree(e) ? { kind: 'step', direction } : null;
  if (e.key === SHORTCUTS_KEY) return punctuationFree(e) ? { kind: 'shortcuts' } : null;
  return null;
}

export interface RepeatPacer {
  /** Whether a press at `now` acts: a fresh press always, a repeat only once the interval has passed. */
  allow(repeat: boolean, now: number): boolean;
}

/**
 * Paces the key repeat of a held key. Every fresh press acts at once; the
 * browser's repeats, about 30 a second, act at most once per `intervalMs`.
 */
export function createRepeatPacer(intervalMs: number): RepeatPacer {
  let last = -Infinity;
  return {
    allow(repeat, now) {
      if (repeat && now - last < intervalMs) return false;
      last = now;
      return true;
    },
  };
}

/**
 * Who a shortcut does anything for: everyone; the GM alone; or whoever has a
 * token to act on, which is the GM on any token the map shows them and a
 * player on their own.
 */
export type ShortcutAudience = 'everyone' | 'actors' | 'gm';

export interface MapShortcut {
  /** Each key or chord, spelled as the guides spell it; any one of them does it. */
  keys: readonly string[];
  does: string;
  who: ShortcutAudience;
}

/**
 * Every key the map takes, for the ? window. The arrows are here twice, for
 * a token and for walls. The guides' Keyboard Shortcuts tables list the same
 * keys, spelled the same way: the player guide everything that is not the
 * GM's, the GM guide the GM's. A backend check reads this list as text, one
 * shortcut per line, and fails when a table disagrees.
 */
export const MAP_SHORTCUTS: readonly MapShortcut[] = [
  { keys: [',', '.', '<', '>'], does: 'Select the previous or next token you can act on', who: 'actors' },
  { keys: ['Arrow keys'], does: 'Move the selected token one square or hex, or as far on a map with no grid', who: 'actors' },
  { keys: ['Shift + arrow keys'], does: 'Move the selected token five squares or hexes, or as far on a map with no grid', who: 'actors' },
  { keys: ['[', ']'], does: 'Turn the selected token 45 degrees anticlockwise or clockwise', who: 'actors' },
  { keys: ['Enter'], does: "Open the selected token's menu", who: 'everyone' },
  { keys: ['D'], does: 'Open the menu of the door nearest the selected token, then the next nearest', who: 'actors' },
  { keys: ['Esc'], does: 'Let go of one thing: the menu, the armed Ping, a held token, the tool, then the selection', who: 'everyone' },
  { keys: ['Tab'], does: 'Ping the map where the pointer is', who: 'everyone' },
  { keys: ['Double tap'], does: 'Ping the map, on a touch screen, where there is no token or door and no tool is up', who: 'everyone' },
  { keys: ['Alt + click'], does: 'Place a spell area off the grid, with the AoE tool', who: 'everyone' },
  { keys: ['?'], does: 'Show these shortcuts', who: 'everyone' },
  { keys: ['Arrow keys'], does: 'Nudge the selected walls one pixel', who: 'gm' },
  { keys: ['Shift + arrow keys'], does: 'Nudge the selected walls one square, or as far on any other map', who: 'gm' },
  { keys: ['Ctrl + A'], does: 'Select every wall, in Select mode', who: 'gm' },
  { keys: ['Shift + click'], does: 'Add a wall to the selection, or take it out', who: 'gm' },
  { keys: ['Delete', 'Backspace'], does: 'Delete the selected walls', who: 'gm' },
  { keys: ['Double-click'], does: 'Finish a wall line', who: 'gm' },
  { keys: ['Ctrl + Z'], does: 'Undo the last wall change', who: 'gm' },
  { keys: ['Ctrl + Y', 'Ctrl + Shift + Z'], does: 'Redo a wall change', who: 'gm' },
  { keys: ['S'], does: 'Select part of the picture, while Mapmaker is on', who: 'gm' },
  { keys: ['B'], does: 'Paint with the brush, while Mapmaker is on', who: 'gm' },
  { keys: ['E'], does: 'Erase to the map\'s own colour, while Mapmaker is on', who: 'gm' },
  { keys: ['L'], does: 'Paint a line, while Mapmaker is on', who: 'gm' },
  { keys: ['R'], does: 'Paint a rectangle, while Mapmaker is on', who: 'gm' },
  { keys: ['O'], does: 'Paint an ellipse, while Mapmaker is on', who: 'gm' },
  { keys: ['G'], does: 'Paint a polygon, corner by corner, while Mapmaker is on', who: 'gm' },
  { keys: ['C'], does: 'Paint a curve, bent by a second drag, while Mapmaker is on', who: 'gm' },
  { keys: ['Enter'], does: 'Close a polygon or paint a curve as it is, while Mapmaker is on', who: 'gm' },
  { keys: ['Backspace'], does: 'Take a polygon\'s last corner back, while Mapmaker is on', who: 'gm' },
  { keys: ['M'], does: 'Paint a room, whose walls are added when it is saved, while Mapmaker is on', who: 'gm' },
  { keys: ['P'], does: 'Paint a stamp into a square, while Mapmaker is on', who: 'gm' },
  { keys: ['F'], does: 'Fill an area, while Mapmaker is on', who: 'gm' },
  { keys: ['T'], does: 'Paint a line of text, while Mapmaker is on', who: 'gm' },
  { keys: ['I'], does: 'Take a colour from the picture, while Mapmaker is on', who: 'gm' },
  { keys: ['Ctrl + C', 'Ctrl + X', 'Ctrl + V'], does: 'Copy, cut or paste the selection, while Mapmaker is on', who: 'gm' },
  { keys: ['Ctrl + A'], does: 'Select the whole picture, while Mapmaker is on', who: 'gm' },
  { keys: ['Delete', 'Backspace'], does: 'Erase the selection to the map\'s own colour, while Mapmaker is on', who: 'gm' },
  { keys: ['Enter'], does: 'Put the selection down, while Mapmaker is on', who: 'gm' },
  { keys: ['Shift + drag'], does: 'Keep a painted line to 15 degree steps', who: 'gm' },
  { keys: ['[', ']'], does: 'Make the brush narrower or wider, while Mapmaker is on', who: 'gm' },
  { keys: ['Ctrl + Z'], does: 'Undo the last change to the picture, while Mapmaker is on', who: 'gm' },
  { keys: ['Ctrl + Y', 'Ctrl + Shift + Z'], does: 'Redo a change to the picture, while Mapmaker is on', who: 'gm' },
];

/**
 * What a screen reader hears on reaching the map, after its name: the token
 * keys in words, which read better than the symbols. A backend check holds
 * it to MAP_SHORTCUTS, so a token key added there must be named here too.
 */
export const MAP_KEYS_HINT = 'Click a token, or press full stop or comma, to select one. Arrow keys move it, five steps with Shift, square brackets turn it, and Enter opens its menu. D opens the menu of a door, and pressed again of the next one. Escape lets go. Question mark lists every key. Shift+Tab leaves the map.';

/** The shortcuts that do something for a viewer of this role. */
export function shortcutsFor(role: string | null | undefined): MapShortcut[] {
  if (role === 'GM') return [...MAP_SHORTCUTS];
  if (role === 'PLAYER') return MAP_SHORTCUTS.filter((s) => s.who !== 'gm');
  return MAP_SHORTCUTS.filter((s) => s.who === 'everyone');
}
