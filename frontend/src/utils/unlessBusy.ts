import type { MouseEventHandler } from 'react';

/**
 * The press of a button that is busy with the last one. Give the button
 * `aria-disabled` beside it, which keeps the keyboard on the button while it
 * works: `disabled` may take it off. Without `onClick` it is a form's button.
 */
export const unlessBusy = (busy: boolean, onClick?: MouseEventHandler<HTMLButtonElement>): MouseEventHandler<HTMLButtonElement> => (event) => {
  if (busy) event.preventDefault();
  else onClick?.(event);
};
