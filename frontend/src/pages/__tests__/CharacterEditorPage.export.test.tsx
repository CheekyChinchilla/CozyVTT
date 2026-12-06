/**
 * Export in the Character Editor's header: it writes the file of the
 * character as loaded, and says so when the file cannot be written (the
 * installed package a character is on could not be found out).
 */
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CharacterEditorPage from '../CharacterEditorPage';
import type { Character, CharacterData } from '@/types';

const h = vi.hoisted(() => ({
  auth: { user: { id: 'owner', platformRole: 'USER' }, authenticated: true },
  getCharacter: vi.fn(),
  exportCharacterJSON: vi.fn(),
  showToast: vi.fn(),
}));

vi.mock('@/hooks/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries')>()),
  useServerConfigQuery: () => ({ data: undefined }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => h.auth }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: h.showToast }) }));
vi.mock('@/components/character/NewCharacterTemplateModal', () => ({ default: () => null }));
vi.mock('@/components/character-sheets/CharacterSheetRouter', () => ({ CharacterSheetRouter: () => <p>Sheet</p> }));
vi.mock('@/services/character.service', () => ({
  default: {
    getCharacter: (id: string) => h.getCharacter(id),
    updateCharacter: vi.fn(),
    exportCharacterJSON: (character: Character) => h.exportCharacterJSON(character),
  },
}));
vi.mock('@/services/campaign.service', () => ({ default: { getCampaign: () => Promise.reject(new Error('none')) } }));

const character: Character = {
  id: 'char-1', userId: 'owner', name: 'Tamsin Reed', gameSystem: null, campaignId: null, tokenImageUrl: null,
  data: { notes: 'Steady' } as CharacterData, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};

async function clickExport() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/characters/char-1/edit']}>
        <Routes>
          <Route path="/characters/:id/edit" element={<CharacterEditorPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  fireEvent.click(await screen.findByRole('button', { name: /Export/ }));
}

beforeEach(() => {
  h.getCharacter.mockReset().mockResolvedValue(character);
  h.exportCharacterJSON.mockReset();
  h.showToast.mockReset();
});

it('exports the character as loaded', async () => {
  h.exportCharacterJSON.mockResolvedValue(undefined);
  await clickExport();
  await waitFor(() => expect(h.exportCharacterJSON).toHaveBeenCalledWith(character));
  expect(h.showToast).not.toHaveBeenCalledWith(expect.anything(), 'error');
});

it('says so when the file cannot be written', async () => {
  h.exportCharacterJSON.mockRejectedValue({ response: { status: 500, data: { message: 'Something went wrong on the server' } } });
  await clickExport();
  await waitFor(() => expect(h.showToast).toHaveBeenCalledWith('Something went wrong on the server', 'error'));
});
