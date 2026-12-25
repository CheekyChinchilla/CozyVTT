/**
 * The file to import is chosen with the keyboard too.
 *
 * Choose File was a label over a hidden file box, so only a pointer reached
 * it: it took no focus and no key press.
 */

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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
