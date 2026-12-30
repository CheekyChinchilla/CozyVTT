/**
 * Saving from the full-page editor after the browser was signed out.
 *
 * The save used to send the page to sign-in, and with it everything typed.
 * The editor now stays with the edits, says what happened and how to carry
 * on, and the same Save works once the browser has signed in again.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CharacterEditorPage from '../CharacterEditorPage';
import { expectOnlyTheNotice, wordsOnScreen } from '@/test/onlyTheNotice';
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

import { reportSignedIn, reportSignedOut } from '@/services/signInEnded';
import characterService from '@/services/character.service';

const getCharacter = characterService.getCharacter as ReturnType<typeof vi.fn>;
const updateCharacter = characterService.updateCharacter as ReturnType<typeof vi.fn>;
/** Refuses a save as the API client does with the sign-in over. */
const signedOut = async () => {
  reportSignedOut();
  throw Object.assign(new Error('refused'), { response: { status: 401, data: { error: 'Unauthorized', code: 'NOT_SIGNED_IN', message: 'You must be logged in to access this resource' } } });
};

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/characters/char-1/edit']}>
        <Routes>
          <Route path="/characters/:id/edit" element={<CharacterEditorPage />} />
          <Route path="/characters" element={<p>Character list</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  reportSignedIn();
  showToast.mockReset();
  getCharacter.mockReset().mockResolvedValue(fantasyD20Character());
  updateCharacter.mockReset();
});

describe('saving from the full-page editor while signed out', () => {
  it('keeps the editor and the edits, and says how to carry on', async () => {
    updateCharacter.mockImplementation(signedOut);
    renderPage();

    const name = (await screen.findByPlaceholderText('Character Name')) as HTMLInputElement;
    fireEvent.change(name, { target: { value: 'Maren the Bold' } });
    const before = wordsOnScreen();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await expectOnlyTheNotice(before, showToast);
    expect(screen.getByRole('link', { name: /sign in/i })).toHaveAttribute('href', '/auth/login');
    expect(screen.getByPlaceholderText('Character Name')).toHaveValue('Maren the Bold');
  });

  it('saves with the same button once signed in again, and the notice goes', async () => {
    updateCharacter.mockImplementationOnce(signedOut).mockResolvedValueOnce(fantasyD20Character());
    renderPage();

    const name = (await screen.findByPlaceholderText('Character Name')) as HTMLInputElement;
    fireEvent.change(name, { target: { value: 'Maren the Bold' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Character saved!', 'success'));
    expect(screen.queryByText(/signed out/i)).not.toBeInTheDocument();
  });
});
