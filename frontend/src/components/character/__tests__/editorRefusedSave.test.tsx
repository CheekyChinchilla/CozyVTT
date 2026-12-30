/**
 * A save the server refuses leaves the in-page editor with unsaved changes.
 *
 * The editor answered every failed save as if it had worked, so the sheet
 * marked itself saved. Leaving then closed it without asking, and what was
 * typed was lost although none of it had reached the server. It also said
 * only that the sheet did not match, so a player over a limit could not tell
 * which box to shorten.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import charactersRoute from '../../../../../backend/src/routes/characters.ts?raw';
import CharacterSheetEditorModal from '../CharacterSheetEditorModal';
import { fantasyD20Character } from '@/components/character-sheets/fantasy-d20/__tests__/fantasyD20Fixture';
import { fifthEditionCharacter } from '@/components/character-sheets/fifth-edition/__tests__/fifthEditionFixture';
import { horrorD100Character } from '@/components/character-sheets/horror-d100/__tests__/sheetFixture';
import { EDIT_TAKEN_AWAY, sheetNotSaved } from '@/utils/sheetSaveRefusal';
import type { Character, CharacterData } from '@/types';
import { waitForDialogFocus } from '@/test/dialogFocus';

const showToast = vi.fn();
const updateCharacter = vi.fn();

vi.mock('@/hooks/queries', () => ({
  useServerConfigQuery: () => ({ data: undefined }),
}));
vi.mock('@/contexts/ToastContext', () => ({
  useToast: () => ({ showToast }),
}));
vi.mock('@/services/api', () => ({
  api: { updateCharacter: (id: string, body: unknown) => updateCharacter(id, body) },
}));

beforeEach(() => {
  showToast.mockReset();
  updateCharacter.mockReset().mockRejectedValue({
    response: { status: 400, data: { message: 'Character data does not match game system schema' } },
  });
});

describe('a refused save in the in-page editor', () => {
  it('stays open with the edits, and asks before they are discarded', async () => {
    const onClose = vi.fn();
    render(<CharacterSheetEditorModal character={fantasyD20Character()} onClose={onClose} />);
    await waitForDialogFocus();

    await userEvent.type(screen.getByPlaceholderText('Deity'), 'The Quiet Forge');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.any(String), 'error'));

    await userEvent.click(screen.getByRole('button', { name: 'Close dialog' }));

    expect(screen.getByText('Discard Changes?')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText('Deity')).toHaveValue('The Quiet Forge');
  });
});

describe('a save that did not reach the server in time, or came while too much was not answered yet', () => {
  it.each<[string, unknown, string]>([
    ['408', { response: { status: 408, data: { message: 'The request took too long to arrive, so nothing was done with it. Try again.' } } }, 'The request took too long to arrive, so nothing was done with it. Try again.'],
    ['429', { response: { status: 429, data: { message: 'You have too many changes waiting already. This one was not made: try again in a moment.' } } }, 'You have too many changes waiting already. This one was not made: try again in a moment.'],
    ['no answer', new Error('The server did not answer in time. Check your connection, then try again.'), 'The server did not answer in time. Check your connection, then try again.'],
  ])('keeps the edits after %s, says so, and stores them with the next save', async (_answer, refused, said) => {
    updateCharacter.mockReset().mockRejectedValueOnce(refused).mockResolvedValueOnce({ character: fantasyD20Character() });
    render(<CharacterSheetEditorModal character={fantasyD20Character()} onClose={vi.fn()} />);
    await waitForDialogFocus();

    await userEvent.type(screen.getByPlaceholderText('Deity'), 'The Quiet Forge');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(said, 'error'));
    expect(screen.getByPlaceholderText('Deity')).toHaveValue('The Quiet Forge');
    expect(updateCharacter).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updateCharacter).toHaveBeenCalledTimes(2));
    expect(updateCharacter.mock.calls[1][1]).toMatchObject({ data: { deity: 'The Quiet Forge' } });
  });
});

describe('what the in-page editor says about a refused save', () => {
  const refusal = (issues: Array<{ path: string; message: string }>) => ({
    response: {
      status: 400,
      data: { message: 'Character data does not match game system schema', validationErrors: issues },
    },
  });

  async function saveRefused() {
    render(<CharacterSheetEditorModal character={fantasyD20Character()} onClose={vi.fn()} />);
    await waitForDialogFocus();
    await userEvent.type(screen.getByPlaceholderText('Deity'), 'The Quiet Forge');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(showToast).toHaveBeenCalled());
    return showToast.mock.calls[0];
  }

  it('names each field the server refused, with the reason', async () => {
    updateCharacter.mockRejectedValue(
      refusal([
        { path: 'inventory', message: 'Can hold at most 500 entries' },
        { path: 'backstory', message: 'Can be at most 100,000 characters' },
      ])
    );

    const [text, kind] = await saveRefused();

    expect(text).toBe('Not saved. Inventory can hold at most 500 entries; Backstory can be at most 100,000 characters');
    expect(kind).toBe('error');
  });

  it('names the first few and counts the rest, so the message stays readable', async () => {
    updateCharacter.mockRejectedValue(
      refusal(Array.from({ length: 8 }, (_unused, i) => ({ path: `inventory.${i}.name`, message: 'Too long' })))
    );

    const [text] = await saveRefused();

    expect(text).toContain('Inventory 1 name: Too long');
    expect(text).toContain('Inventory 5 name: Too long');
    expect(text).not.toContain('Inventory 6 name');
    expect(text).toMatch(/and 3 more\.?$/);
  });

  it('falls back to the server message when it names no field', async () => {
    updateCharacter.mockRejectedValue(refusal([]));

    const [text] = await saveRefused();

    expect(text).toBe('Character data does not match game system schema');
  });
});

describe('who says that a sheet was not saved', () => {
  const editors: Record<string, () => Character> = {
    '5E': fifthEditionCharacter,
    'Fantasy d20': fantasyD20Character,
    'Horror d100': horrorD100Character,
    Flexible: () => ({ ...fantasyD20Character(), gameSystem: null, data: { sections: [{ id: 'story', title: 'Story', type: 'text', value: 'Every word of it' }] } as CharacterData }),
  };
  /** Changes the first box of the sheet and presses Save, which the server refuses. */
  async function refuse(system: string) {
    render(<CharacterSheetEditorModal character={editors[system]()} onClose={vi.fn()} />);
    const box = screen.getAllByRole<HTMLInputElement>('textbox').find((one) => one.tagName === 'INPUT')!;
    fireEvent.change(box, { target: { value: `${box.value} the Bold` } });
    fireEvent.click(screen.getByRole('button', { name: /^Save/ }));
    await waitFor(() => expect(showToast).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: /^Save/ })).toBeEnabled());
  }

  it.each(Object.keys(editors))('is the window alone, once, for a sheet of %s', async (system) => {
    await refuse(system);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('dialog')).not.toHaveTextContent(/try again|not saved|failed|could not/i);
  });

  /** Their part changed while the editor was open, and pressing Save again cannot help. */
  it.each(['Spectators cannot edit a character in this campaign', 'You do not have permission to edit this character'])('says what has changed after "%s"', async (message) => {
    updateCharacter.mockRejectedValue({ response: { status: 403, data: { error: 'Forbidden', message } } });
    await refuse('Horror d100');
    expect(showToast.mock.calls[0][0]).toBe(`${message}. ${EDIT_TAKEN_AWAY}`);
  });

  /** The words that tell such a refusal from one of a picture are the server's. */
  it('knows the refusals the server gives', () => {
    const given = [...charactersRoute.matchAll(/status\(403\)\.json\(\{\s*error: 'Forbidden',\s*message: '([^']+)'/g)].map(([, message]) => message);
    const taken = given.filter((message) => sheetNotSaved({ response: { status: 403, data: { message } } }, '').includes(EDIT_TAKEN_AWAY));
    expect(taken).toEqual(['Spectators cannot edit a character in this campaign', 'You do not have permission to edit this character']);
  });

  it('says nothing of that where a picture was refused, or the reason is another', () => {
    const refused = (status: number, message: string) => sheetNotSaved({ response: { status, data: { message } } }, 'It could not be saved.');
    expect(refused(403, 'You do not have access to that image')).toBe('You do not have access to that image');
    expect(refused(500, 'You cannot edit it now')).toBe('You cannot edit it now');
    expect(sheetNotSaved(new Error('offline'), 'It could not be saved.')).toBe('It could not be saved.');
  });
});
