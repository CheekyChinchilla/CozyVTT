import type { KeyboardEvent } from 'react';
import { ARROW_STEPS } from '@/utils/tabKeys';

/**
 * The keys of a question whose answers are buttons (role="radio" in a
 * role="radiogroup"), as a browser gives them to its own radio buttons: the
 * arrows choose the next answer or the one before, round the ends, passing
 * over one that cannot be chosen. For the group's `onKeyDown`; the answers
 * take their `tabIndex` from `radioTabIndex`.
 */
export function radioKeys(event: KeyboardEvent<HTMLElement>): void {
  const step = ARROW_STEPS[event.key];
  if (step === undefined || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  const answers = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="radio"]:not(:disabled)')];
  const at = answers.findIndex((answer) => answer === document.activeElement);
  if (at < 0) return;
  event.preventDefault();
  const next = answers[(at + step + answers.length) % answers.length];
  next.focus();
  next.click();
}

/** The group is one stop for Tab, at the answer chosen. */
export const radioTabIndex = (chosen: boolean): 0 | -1 => (chosen ? 0 : -1);
