// ============================================
// A move the app makes itself, across a full page load
//
// Taken off a page by the app, a person is told why, and the keyboard goes to
// the title of the page they are on now. Both were kept in memory, which a
// step back to a page loaded before does not keep. What is said on the screen
// goes with the tab until the next page has said it.
// ============================================

import { optionalSessionStorage } from '@/utils/optionalStorage';
import type { ToastItem } from '@/contexts/ToastContext';

const KEY = 'cozyvtt.movedByApp';

type Notice = Omit<ToastItem, 'id'>;
const TYPES: Record<ToastItem['type'], true> = { success: true, error: true, warning: true, info: true };

/** The messages on the screen, by their ids. */
const shown = new Map<string, Notice>();
export const noticeShown = ({ id, ...notice }: ToastItem): void => { shown.set(id, notice); };
export const noticeGone = (id: string): void => { shown.delete(id); };

/** The app is about to load another page of this tab itself, which is to say `notices`: what is on the screen, if not told. */
export function rememberMove(notices: Notice[] = [...shown.values()]): void {
  optionalSessionStorage.setItem(KEY, JSON.stringify(notices));
}

/** Whether a move of the app's led here and has not been taken up yet. */
export const isMovePending = (): boolean => optionalSessionStorage.getItem(KEY) !== null;

let ledHere = false;
/** Whether a move of the app's loaded this page. */
export const wasMovedHere = (): boolean => ledHere;

const isNotice = (value: unknown): value is Notice =>
  typeof value === 'object' && value !== null
  && 'message' in value && typeof value.message === 'string'
  && 'type' in value && typeof value.type === 'string' && value.type in TYPES
  && 'duration' in value && typeof value.duration === 'number';

/** What the page before was saying as the app moved it on, once. */
export function takeUpMove(): Notice[] {
  const text = optionalSessionStorage.getItem(KEY);
  optionalSessionStorage.removeItem(KEY);
  ledHere = text !== null;
  shown.clear();
  try {
    const notices: unknown = JSON.parse(text ?? '[]');
    return Array.isArray(notices) ? notices.filter(isNotice) : [];
  } catch {
    return [];
  }
}

/** The page is on its way to a full load that was asked about, so the browser's own question need not follow. */
let loadingAway = false;
/** Longer than the browser takes to ask, which it does before the load begins. */
const LOAD_BEGINS_MS = 1000;

/** The page is on its way to a full load. */
export function beginLoadingAway(): void {
  loadingAway = true;
  setTimeout(() => { loadingAway = false; }, LOAD_BEGINS_MS);
}

export const isLoadingAway = (): boolean => loadingAway;
