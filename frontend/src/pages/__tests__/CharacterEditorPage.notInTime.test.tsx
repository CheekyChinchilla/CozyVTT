/**
 * Saving from the full-page editor over a poor connection, or while the server
 * has too much of what the sender sent. The save is not made, the page says so,
 * the editor keeps every edit, and the same Save stores them the next time.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CharacterEditorPage from '../CharacterEditorPage';
import { fantasyD20Character } from '@/components/character-sheets/fantasy-d20/__tests__/fantasyD20Fixture';

const showToast = vi.fn();
const auth = { user: { id: 'user-1', platformRole: 'USER' } };

vi.mock('@/hooks/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries')>()),
  useServerConfigQuery: () => ({ data: undefined }),
}));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => auth,
}));
vi.mock('@/contexts/ToastContext', () => ({
  useToast: () => ({ showToast }),
}));
vi.mock('@/components/character/NewCharacterTemplateModal', () => ({ default: () => null }));
vi.mock('@/services/character.service', () => ({
  default: { getCharacter: vi.fn(), updateCharacter: vi.fn(), exportCharacterJSON: vi.fn() },
}));

import characterService from '@/services/character.service';

const getCharacter = vi.mocked(characterService.getCharacter);
const updateCharacter = vi.mocked(characterService.updateCharacter);

const TOO_LONG = 'The request took too long to arrive, so nothing was done with it. Try again.';
const TOO_MANY = 'You have too many changes waiting already. This one was not made: try again in a moment.';
const NO_ANSWER = 'The server did not answer in time. Check your connection, then try again.';

beforeEach(() => {
  showToast.mockReset();
  getCharacter.mockReset().mockResolvedValue(fantasyD20Character());
  updateCharacter.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('a save that was not made', () => {
  it.each<[string, unknown, string]>([
    ['its body took too long to arrive', { response: { status: 408, data: { error: 'Request Timeout', message: TOO_LONG } } }, TOO_LONG],
    ['too much is not answered yet', { response: { status: 429, data: { error: 'Too Many Requests', message: TOO_MANY } } }, TOO_MANY],
    ['no answer came', new Error(NO_ANSWER), NO_ANSWER],
  ])('keeps the edits and says why where %s, and the next save stores them', async (_why, refused, said) => {
    updateCharacter.mockRejectedValueOnce(refused).mockResolvedValueOnce(fantasyD20Character());
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/characters/char-1/edit']}>
          <Routes>
            <Route path="/characters/:id/edit" element={<CharacterEditorPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>
    );

    fireEvent.change(await screen.findByPlaceholderText('Character Name'), { target: { value: 'Maren the Bold' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(said, 'error'));
    expect(screen.getByPlaceholderText('Character Name')).toHaveValue('Maren the Bold');
    expect(updateCharacter).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Character saved!', 'success'));
    expect(JSON.stringify(updateCharacter.mock.calls[1][1])).toContain('Maren the Bold');
  });
});
