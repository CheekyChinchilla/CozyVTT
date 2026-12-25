/**
 * The End Session dialog names its notes box by the label over it.
 *
 * The label was only text, so a screen reader read the box by the example in
 * it, and a click on the label did nothing.
 */

import { it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import EndSessionModal from '../EndSessionModal';

it('names the notes box by its label', () => {
  render(
    <EndSessionModal
      session={{ id: 's1', sessionNumber: 3, startedAt: '2026-01-01T18:00:00.000Z' }}
      onConfirm={vi.fn()}
      onClose={vi.fn()}
      isSubmitting={false}
    />,
  );

  expect(screen.getByRole('textbox', { name: /^Session Notes/ })).toHaveValue('');
});
