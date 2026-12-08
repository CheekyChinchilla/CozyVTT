/**
 * The Exhausted condition a 5E sheet saved before exhaustion had levels can
 * still hold.
 *
 * The read-only sheet shows it, and it cancels advantage on initiative, but
 * the editor gave it no box, so it could not be cleared. The editor now shows
 * a box for it on a sheet that holds it, and only there; exhaustion itself is
 * set by level, as before.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FifthEditionCharacterEditor } from '../FifthEditionCharacterEditor';
import { fifthEditionCharacter } from './fifthEditionFixture';

vi.mock('@/hooks/queries', () => ({
  useServerConfigQuery: () => ({ data: undefined }),
}));

function openEditor(overrides: Record<string, unknown> = {}) {
  const onSave = vi.fn().mockResolvedValue(undefined);
  render(<FifthEditionCharacterEditor character={fifthEditionCharacter(overrides)} onSave={onSave} onCancel={vi.fn()} />);
  fireEvent.click(screen.getByRole('tab', { name: /Combat/ }));
  return onSave;
}

async function saved(onSave: ReturnType<typeof vi.fn>): Promise<Record<string, unknown>> {
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(onSave).toHaveBeenCalled());
  return onSave.mock.calls[0][0] as Record<string, unknown>;
}

describe('the old Exhausted condition in the 5E editor', () => {
  it('has a box, ticked, on a sheet that holds it', () => {
    openEditor({ conditions: ['exhausted', 'poisoned'] });

    expect(screen.getByRole('checkbox', { name: 'Exhausted' })).toBeChecked();
  });

  it('is cleared by unticking its box, leaving the other conditions and the exhaustion level alone', async () => {
    const onSave = openEditor({ conditions: ['exhausted', 'poisoned'], exhaustionLevel: 2 });

    fireEvent.click(screen.getByRole('checkbox', { name: 'Exhausted' }));
    const sheet = await saved(onSave);

    expect(sheet.conditions).toEqual(['poisoned']);
    expect(sheet.exhaustionLevel).toBe(2);
  });

  it('is cleared however its letters were stored', async () => {
    const onSave = openEditor({ conditions: ['Exhausted'] });
    const box = screen.getByRole('checkbox', { name: 'Exhausted' });
    expect(box).toBeChecked();

    fireEvent.click(box);

    expect((await saved(onSave)).conditions).toEqual([]);
  });

  it('can be ticked again before saving, as it was', async () => {
    const onSave = openEditor({ conditions: ['exhausted'] });
    const box = screen.getByRole('checkbox', { name: 'Exhausted' });

    fireEvent.click(box);
    fireEvent.click(box);

    expect((await saved(onSave)).conditions).toEqual(['exhausted']);
  });

  it('is put back as the sheet stored it, in its letters and its place, when ticked again', async () => {
    const onSave = openEditor({ conditions: ['Exhausted', 'poisoned'] });
    const box = screen.getByRole('checkbox', { name: 'Exhausted' });

    fireEvent.click(box);
    fireEvent.click(box);

    expect((await saved(onSave)).conditions).toEqual(['Exhausted', 'poisoned']);
  });

  it('leaves no unsaved work once ticked again', async () => {
    const onDirtyChange = vi.fn();
    render(
      <FifthEditionCharacterEditor
        character={fifthEditionCharacter({ conditions: ['Exhausted', 'poisoned'] })}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        onDirtyChange={onDirtyChange}
      />,
    );
    fireEvent.click(screen.getByRole('tab', { name: /Combat/ }));
    const box = screen.getByRole('checkbox', { name: 'Exhausted' });

    fireEvent.click(box);
    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(true));
    fireEvent.click(box);

    await waitFor(() => expect(onDirtyChange).toHaveBeenLastCalledWith(false));
  });

  it('says what the box is and where exhaustion is set now', () => {
    openEditor({ conditions: ['exhausted'] });

    expect(screen.getByRole('checkbox', { name: 'Exhausted' })).toHaveAccessibleDescription(
      'Saved before exhaustion had levels on this sheet. Untick it, and choose a level under Exhaustion if one applies.'
    );
  });

  it('is not offered on a sheet without it', () => {
    openEditor({ conditions: ['poisoned'] });

    expect(screen.queryByRole('checkbox', { name: 'Exhausted' })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Poisoned' })).toBeChecked();
  });
});
