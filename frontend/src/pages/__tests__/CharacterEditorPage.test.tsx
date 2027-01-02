/**
 * Saving from the full-page character editor.
 *
 * A save the server refuses leaves the editor, and what was typed, in place.
 * The page used to report a failed save through the same state as a failed
 * load, so a refused save replaced the whole editor with "Failed to Load
 * Character" and every unsaved edit went with it.
 *
 * A save also says which version of the character it was made from, so one
 * made from a sheet that changed in the meantime is refused with 409 and does
 * not undo that change (what happens then is in CharacterEditorPage.staleSave).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CharacterEditorPage from '../CharacterEditorPage';
import { fantasyD20Character } from '@/components/character-sheets/fantasy-d20/__tests__/fantasyD20Fixture';

const showToast = vi.fn();
// One object for every render, as the real context gives: the page refetches
// whenever `user` changes identity.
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
import campaignService from '@/services/campaign.service';

const getCharacter = characterService.getCharacter as ReturnType<typeof vi.fn>;
const updateCharacter = characterService.updateCharacter as ReturnType<typeof vi.fn>;

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/characters/char-1/edit']}>
        <Routes>
          <Route path="/characters/:id/edit" element={<CharacterEditorPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  showToast.mockReset();
  getCharacter.mockReset().mockResolvedValue(fantasyD20Character());
  updateCharacter.mockReset();
});

describe('a refused save', () => {
  it('keeps the editor and the edits, and says why', async () => {
    updateCharacter.mockRejectedValue({
      response: {
        status: 400,
        data: {
          message: 'Character data does not match game system schema',
          validationErrors: [{ path: 'class', message: 'Too small' }],
        },
      },
    });
    renderPage();

    const name = (await screen.findByPlaceholderText('Character Name')) as HTMLInputElement;
    fireEvent.change(name, { target: { value: 'Maren the Bold' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(updateCharacter).toHaveBeenCalled());
    // Let the rejection settle before looking.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy());

    expect(screen.queryByText('Failed to Load Character')).toBeNull();
    expect((screen.getByPlaceholderText('Character Name') as HTMLInputElement).value).toBe('Maren the Bold');
    expect(showToast).toHaveBeenCalledWith(expect.stringContaining('Class: Too small'), 'error');
  });
});

describe('the version a save is made from', () => {
  it('sends the updatedAt the character was loaded with, and no unchanged picture', async () => {
    updateCharacter.mockResolvedValue({ ...fantasyD20Character(), updatedAt: '2026-01-01T00:00:09.000Z' });
    getCharacter.mockResolvedValue({ ...fantasyD20Character(), tokenImageUrl: '/api/assets/tokens/abc' });
    renderPage();

    await screen.findByPlaceholderText('Character Name');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updateCharacter).toHaveBeenCalled());

    const body = updateCharacter.mock.calls[0][1] as Record<string, unknown>;
    expect(body.updatedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(body).not.toHaveProperty('tokenImageUrl');
  });
});

describe('a character that cannot be edited here', () => {
  it('has a failed load read out', async () => {
    getCharacter.mockRejectedValue(new Error('Server unreachable'));
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load character');
  });

  it('has a refusal of permission read out', async () => {
    getCharacter.mockResolvedValue({ ...fantasyD20Character(), userId: 'someone-else', campaignId: null });
    renderPage();

    expect(await screen.findByRole('alert')).toHaveTextContent('Permission Denied');
  });
});

// Its campaign decides who may edit it. When that could not be loaded the GM
// was told the character was not theirs to edit, and the owner nothing.
describe('a character whose campaign cannot be loaded', () => {
  const failing = () => vi.spyOn(campaignService, 'getCampaign').mockRejectedValue(new Error('no answer'));

  it('opens for its owner, and says what is left out', async () => {
    const asked = failing();
    getCharacter.mockResolvedValue({ ...fantasyD20Character(), userId: 'user-1', campaignId: 'c1' });
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('campaign could not be loaded');
    expect(screen.getByPlaceholderText('Character Name')).toBeInTheDocument();
    asked.mockRestore();
  });

  it('is not said to be refused to anyone else', async () => {
    const asked = failing();
    getCharacter.mockResolvedValue({ ...fantasyD20Character(), userId: 'someone-else', campaignId: 'c1' });
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load character');
    expect(screen.queryByText('Permission Denied')).not.toBeInTheDocument();
    asked.mockRestore();
  });
});
