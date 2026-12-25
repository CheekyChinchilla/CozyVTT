/** The screen shown in place of a page that could not be drawn is read out. */

import { it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import ErrorBoundary from '../ErrorBoundary';

function Broken(): never {
  throw new Error('This page cannot be drawn');
}

it('says that something went wrong', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  render(<ErrorBoundary><Broken /></ErrorBoundary>);

  expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong');
});
