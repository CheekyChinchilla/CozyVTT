/**
 * Copy/Duplicate of a character whose installed game system an administrator
 * updated while the copy was being saved: the server saves nothing and says
 * so, the page shows its message as sent, and fetches the game systems and
 * their definitions again so the next try uses the new one.
 */
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { CharacterSummary } from '@/types';
import { EXAMPLE_ID } from '@/test/examplePackage';
import CharactersPage from '../CharactersPage';

const MESSAGE = 'This game system was updated while your change was being saved. Nothing was saved. Try again.';
const showToast = vi.fn();
const copyCharacter = vi.fn();
const pilot = {
  id: 'char-1', userId: 'u1', name: 'Wren Tallow', gameSystem: EXAMPLE_ID, campaignId: null, campaign: null,
  tokenImageUrl: null, updatedAt: '2026-01-01T00:00:00.000Z', createdAt: '2026-01-01T00:00:00.000Z',
} as unknown as CharacterSummary;

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', platformRole: 'USER' }, logout: vi.fn() }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast }) }));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ mascotUrl: '' }) }));
vi.mock('@/services/character.service', () => ({
  default: { getCharacters: () => Promise.resolve([pilot]), copyCharacter: (id: string) => copyCharacter(id) },
}));
vi.mock('@/services/campaign.service', () => ({ default: { getCampaigns: () => Promise.resolve([]) } }));

beforeEach(() => {
  showToast.mockReset();
  copyCharacter.mockReset().mockRejectedValue({
    response: { status: 409, data: { error: 'Conflict', code: 'GAME_SYSTEM_CHANGED', message: MESSAGE } },
  });
});

it('shows the server\'s message and fetches the game systems again when the copy meets an updated package', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const fetchQuery = vi.spyOn(client, 'fetchQuery');
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CharactersPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  await userEvent.click(await screen.findByRole('button', { name: /^Character actions for / }));
  await userEvent.click(screen.getByRole('button', { name: 'Copy/Duplicate' }));

  await waitFor(() => expect(showToast).toHaveBeenCalledWith(MESSAGE, 'error'));
  expect(copyCharacter).toHaveBeenCalledWith('char-1');
  expect(fetchQuery).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['gameSystems'] }));
  // Only the package's own definition is fetched again.
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['gameSystemDefinition', EXAMPLE_ID] });
  expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['gameSystemDefinition'] });
});
