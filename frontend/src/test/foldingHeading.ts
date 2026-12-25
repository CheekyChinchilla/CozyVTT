import { expect } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * Presses a folding heading and checks what it tells a screen reader: open or
 * folded, and, while open, which part of the page it opened, holding `inside`.
 */
export async function expectFolds(name: string | RegExp, inside: () => HTMLElement, startsOpen: boolean): Promise<void> {
  const heading = () => screen.getByRole('button', { name });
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
