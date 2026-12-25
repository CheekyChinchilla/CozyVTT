import { expect } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * Presses a folding heading, or a button that opens a menu, and checks what it
 * tells a screen reader: open or folded, and, while open, which part of the
 * page it opened, holding `inside`. `control` is its name, or finds it where
 * what it opens holds a button of the same name.
 */
export async function expectFolds(control: string | RegExp | (() => HTMLElement), inside: () => HTMLElement, startsOpen: boolean): Promise<void> {
  const heading = typeof control === 'function' ? control : () => screen.getByRole('button', { name: control });
  const opened = () => {
    expect(heading()).toHaveAttribute('aria-expanded', 'true');
    expect(document.getElementById(heading().getAttribute('aria-controls') ?? '')).toContainElement(inside());
  };
  if (startsOpen) {
    opened();
    await userEvent.click(heading());
  }
  expect(heading()).toHaveAttribute('aria-expanded', 'false');
  await userEvent.click(heading());
  opened();
}
