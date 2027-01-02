import { fireEvent } from '@testing-library/react';

/** Enter in a box, as a browser takes it: a click on the first submit button its form owns, which need not be inside the form. */
export function pressEnter(box: HTMLElement): void {
  const owned = box instanceof HTMLInputElement ? [...(box.form?.elements ?? [])] : [];
  const button = owned.find((el) => el instanceof HTMLButtonElement && el.type === 'submit');
  if (!button) throw new Error('Enter does nothing here');
  fireEvent.click(button);
}
