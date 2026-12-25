/**
 * Choosing the file to import: by keyboard, by a click in the drop area, and
 * where the focus is once it is read.
 *
 * Choose File was a label over a hidden file box, so it took no focus and no
 * key press. The area around it said "or click to browse" and a click did
 * nothing. And a read file takes the area away, with the button the focus was
 * on.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ImportCharacterModal from '../ImportCharacterModal';

vi.mock('@/services/api', () => ({ api: {}, default: {} }));

describe.each(['character', 'template'] as const)('Choose File in the %s import window', (mode) => {
  it('is reached by Tab, and opens the picker with Enter and with Space', async () => {
    const user = userEvent.setup();
    render(<ImportCharacterModal mode={mode} onClose={vi.fn()} onImport={vi.fn()} existingCharacterNames={[]} />);
    const picker = document.getElementById('character-file-input') as HTMLInputElement;
    const opened = vi.fn();
    picker.addEventListener('click', opened);
    const button = screen.getByRole('button', { name: 'Choose File' });
    for (let presses = 0; presses < 20 && document.activeElement !== button; presses++) await user.tab();
    expect(button).toHaveFocus();

    await user.keyboard('{Enter}');
    expect(opened).toHaveBeenCalledTimes(1);
    await user.keyboard(' ');
    expect(opened).toHaveBeenCalledTimes(2);

    // A click opens it once, as before.
    await user.click(button);
    expect(opened).toHaveBeenCalledTimes(3);
  });
});

/** The window, with a character file ready to be chosen in it. */
function openWindow(mode: 'character' | 'template') {
  render(<ImportCharacterModal mode={mode} onClose={vi.fn()} onImport={vi.fn()} existingCharacterNames={[]} />);
  const picker = document.getElementById('character-file-input') as HTMLInputElement;
  const body = JSON.stringify({ cozyVttVersion: '1.0', character: { name: 'Tamsin Reed', gameSystem: 'FIFTH_EDITION', data: { grit: 40 } } });
  const choose = () => fireEvent.change(picker, { target: { files: [new File([body], 'tamsin.json', { type: 'application/json' })] } });
  return { picker, choose };
}

it('opens the picker once from a click in the drop area', async () => {
  const user = userEvent.setup();
  const { picker } = openWindow('character');
  const opened = vi.fn();
  picker.addEventListener('click', opened);

  await user.click(screen.getByText('Drag and drop a JSON file, or click to browse'));

  expect(opened).toHaveBeenCalledTimes(1);
});

/**
 * The window puts the focus on its first control a frame after it opens.
 * Nobody chooses a file sooner than that, so the tests below wait for it:
 * a file read before that frame would have the frame take the focus.
 */
const opened = () => waitFor(() => expect(document.activeElement).not.toBe(document.body));

describe.each([
  ['character', 'Character Loaded Successfully'],
  ['template', 'Sheet Loaded Successfully'],
] as const)('once a file is read in the %s import window', (mode, title) => {
  it('moves the focus to the heading of what it shows, as the button that had it has gone', async () => {
    const { choose } = openWindow(mode);
    await opened();
    screen.getByRole('button', { name: 'Choose File' }).focus();

    choose();

    const heading = await screen.findByRole('heading', { name: title });
    await waitFor(() => expect(heading).toHaveFocus());
  });

  it('leaves the focus on a control the user has moved it to', async () => {
    const { choose } = openWindow(mode);
    await opened();
    const close = screen.getByRole('button', { name: 'Close dialog' });
    close.focus();

    choose();

    await screen.findByRole('heading', { name: title });
    expect(close).toHaveFocus();
  });
});
