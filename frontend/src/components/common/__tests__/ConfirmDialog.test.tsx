/**
 * The confirm dialog answers while it is open. It stays on the page for a
 * moment as it fades out, and a second click of a double click lands there.
 */

import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import ConfirmDialog from '../ConfirmDialog';

const onConfirm = vi.fn();
const onCancel = vi.fn();

function Asked() {
  const [about, setAbout] = useState<string | null>('The Shore');
  return (
    <ConfirmDialog
      isOpen={about !== null}
      title="Delete Map"
      message="Delete it?"
      confirmLabel="Delete"
      onConfirm={() => { onConfirm(about); setAbout(null); }}
      onCancel={() => { onCancel(); setAbout(null); }}
    />
  );
}

describe('ConfirmDialog', () => {
  it.each([
    ['Delete', 1, 0],
    ['Cancel', 0, 1],
  ])('acts once on a double click on %s', (label, confirmed, cancelled) => {
    onConfirm.mockReset();
    onCancel.mockReset();
    render(<Asked />);
    const button = screen.getByRole('button', { name: label });
    fireEvent.click(button);
    expect(button).toBeInTheDocument();
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalledTimes(confirmed);
    expect(onCancel).toHaveBeenCalledTimes(cancelled);
  });

  it('answers again when it stays open, as it does after a try that failed', () => {
    onConfirm.mockReset();
    render(<ConfirmDialog isOpen title="Delete Map" message="Delete it?" onConfirm={onConfirm} onCancel={onCancel} />);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });
});
