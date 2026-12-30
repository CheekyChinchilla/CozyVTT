/**
 * The Character Editor page for a character on an installed package: the
 * package's editor, drawn for the campaign's GM with the parts for the GM
 * alone and for anyone else without them, and a stale save that names a
 * field by the package's label.
 */
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CharacterEditorPage from '../CharacterEditorPage';
import type { Campaign, Character, CharacterData } from '@/types';
import { clearInstalledSystems, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const h = vi.hoisted(() => ({
  // One account object, as the real context gives: the page loads the character again whenever it changes.
  auth: { user: { id: 'owner', platformRole: 'USER' }, authenticated: true },
  campaign: null as { userRole: string } | null,
  getCharacter: vi.fn(),
  updateCharacter: vi.fn(),
  getGameSystemDefinition: vi.fn(),
  discardRetired: vi.fn(),
}));

vi.mock('@/hooks/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries')>()),
  useServerConfigQuery: () => ({ data: undefined }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => h.auth }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/components/character/NewCharacterTemplateModal', () => ({ default: () => null }));
vi.mock('@/services/character.service', () => ({
  default: {
    getCharacter: (id: string) => h.getCharacter(id),
    updateCharacter: (id: string, body: unknown) => h.updateCharacter(id, body),
    discardRetired: (id: string, partId: string) => h.discardRetired(id, partId),
    exportCharacterJSON: vi.fn(),
  },
}));
vi.mock('@/services/campaign.service', () => ({
  default: {
    getCampaign: (): Promise<Campaign> =>
      h.campaign ? Promise.resolve({ id: 'camp-1', name: 'Saltmarsh Run', memberships: [], ...h.campaign } as unknown as Campaign) : Promise.reject(new Error('none')),
  },
}));
vi.mock('@/services/api', () => {
  const client = {
    getGameSystemDefinition: (id: string) => h.getGameSystemDefinition(id),
    listGameSystems: () => Promise.resolve([]),
  };
  return { api: client, default: client };
});

const STALE = { response: { status: 409, data: { error: 'Conflict', code: 'CHARACTER_CHANGED', message: 'changed' } } };

function stored(campaignId: string | null, data: Record<string, unknown> = { name: 'Wren Tallow', motto: 'Steady' }, updatedAt = '2026-01-01T00:00:00.000Z'): Character {
  return {
    id: 'char-1', userId: 'owner', name: 'Wren Tallow', gameSystem: EXAMPLE_ID, campaignId, tokenImageUrl: null,
    data: data as CharacterData, createdAt: '2026-01-01T00:00:00.000Z', updatedAt,
  };
}

function openPage() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/characters/char-1/edit']}>
        <Routes>
          <Route path="/characters/:id/edit" element={<CharacterEditorPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return screen.findByRole('textbox', { name: 'Motto' });
}

beforeEach(() => {
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  h.auth = { user: { id: 'owner', platformRole: 'USER' }, authenticated: true };
  h.campaign = null;
  h.getCharacter.mockReset();
  h.updateCharacter.mockReset();
  h.getGameSystemDefinition.mockReset().mockResolvedValue({ id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: examplePackage() });
});

it('draws the package\'s editor with the GM\'s parts for the campaign\'s GM', async () => {
  h.auth = { user: { id: 'gm', platformRole: 'USER' }, authenticated: true };
  h.campaign = { userRole: 'GM' };
  h.getCharacter.mockResolvedValue(stored('camp-1'));
  await openPage();
  expect(await screen.findByRole('textbox', { name: 'GM\'s notes' })).toBeInTheDocument();
});

it('draws no GM\'s parts for a player of the campaign', async () => {
  h.campaign = { userRole: 'PLAYER' };
  h.getCharacter.mockResolvedValue(stored('camp-1'));
  await openPage();
  expect(await screen.findByText('Campaign: Saltmarsh Run')).toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'GM\'s notes' })).toBeNull();
});

it('draws no GM\'s parts for a character in no campaign', async () => {
  h.getCharacter.mockResolvedValue(stored(null));
  await openPage();
  expect(screen.queryByRole('textbox', { name: 'GM\'s notes' })).toBeNull();
});

it('names the game system and the version of the package the sheet was drawn with in each save', async () => {
  h.getCharacter.mockResolvedValue(stored(null));
  h.updateCharacter.mockImplementation(async (_id: string, body: { data: CharacterData }) => ({ ...stored(null, body.data as Record<string, unknown>), updatedAt: '2026-01-01T00:00:09.000Z' }));
  const motto = await openPage();
  fireEvent.change(motto, { target: { value: 'Mind the tide.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await vi.waitFor(() => expect(h.updateCharacter).toHaveBeenCalled());
  expect(h.updateCharacter.mock.calls[0][1]).toMatchObject({ gameSystem: EXAMPLE_ID, systemChecksum: EXAMPLE_CHECKSUM });
});

it('names a field by its label when a save is stale', async () => {
  h.getCharacter.mockResolvedValueOnce(stored(null)).mockResolvedValue(stored(null, { name: 'Wren Tallow', motto: 'Read the water' }, '2026-01-01T00:00:05.000Z'));
  h.updateCharacter.mockRejectedValueOnce(STALE);
  await openPage();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Sailed through a great storm' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  const dialog = await screen.findByRole('dialog', { name: 'This character has changed' });
  expect(within(dialog).getByText('Sailed through a great storm:')).toBeInTheDocument();
  expect(within(dialog).queryByText('Veteran:')).toBeNull();
});

it('discards a value no longer on the sheet, and the editor\'s next save goes on the version the discard answered', async () => {
  const kept = { grit: { label: 'Grit', value: 40, version: '1.0.0', retiredAt: '2026-11-29T12:00:00.000Z', type: 'number' } };
  h.getCharacter.mockResolvedValue(stored(null, { name: 'Wren Tallow', motto: 'Steady', retired: kept }));
  h.discardRetired.mockResolvedValue(stored(null, { name: 'Wren Tallow', motto: 'Steady' }, '2026-01-01T00:00:07.000Z'));
  h.updateCharacter.mockImplementation(async (_id: string, body: { data: CharacterData }) => ({ ...stored(null, body.data as Record<string, unknown>), updatedAt: '2026-01-01T00:00:09.000Z' }));
  const motto = await openPage();
  fireEvent.click(screen.getByRole('button', { name: 'Discard Grit' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Discard this value' })).getByRole('button', { name: 'Discard' }));
  await vi.waitFor(() => expect(h.discardRetired).toHaveBeenCalledWith('char-1', 'grit'));
  await vi.waitFor(() => expect(screen.queryByRole('region', { name: 'Values no longer on the sheet' })).toBeNull());
  fireEvent.change(motto, { target: { value: 'Mind the tide.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await vi.waitFor(() => expect(h.updateCharacter).toHaveBeenCalled());
  expect((h.updateCharacter.mock.calls[0][1] as { updatedAt?: string }).updatedAt).toBe('2026-01-01T00:00:07.000Z');
});

it('asks before Cancel drops a change, and goes back to the sheet with the keyboard on Edit', async () => {
  h.getCharacter.mockResolvedValue(stored(null));
  fireEvent.change(await openPage(), { target: { value: 'Mind the tide.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Discard Changes?' })).getByRole('button', { name: 'Discard' }));
  await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Edit' })).toHaveFocus());
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Wren Tallow$/);
});
