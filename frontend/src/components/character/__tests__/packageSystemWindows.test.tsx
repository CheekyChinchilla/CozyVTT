/**
 * The sheet window, the editor window and the template editor, for a
 * character or template on an installed game system package the page
 * holds: each draws the package's own sheet, and the sheet window's header
 * names the package.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render as renderBare, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CampaignRole, type CampaignMembership, type Character, type CharacterTemplate } from '@/types';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import CharacterSheetViewerModal from '../CharacterSheetViewerModal';
import CharacterSheetEditorModal from '../CharacterSheetEditorModal';
import CharacterTemplateEditorModal from '../CharacterTemplateEditorModal';

vi.mock('@/hooks/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries')>()),
  useServerConfigQuery: () => ({ data: undefined }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner', platformRole: 'USER' }, authenticated: true }) }));
vi.mock('@/contexts/WebSocketContext', () => ({ useOptionalWebSocket: () => null }));
const discards = vi.hoisted(() => ({ character: vi.fn(), template: vi.fn(), update: vi.fn() }));
vi.mock('@/services/api', async () => {
  const { EXAMPLE_CHECKSUM: checksum, EXAMPLE_ID: id, examplePackage: definition } = await import('@/test/examplePackage');
  const client = {
    discardCharacterRetired: (characterId: string, partId: string) => discards.character(characterId, partId),
    discardCharacterTemplateRetired: (templateId: string, partId: string) => discards.template(templateId, partId),
    getUser: vi.fn().mockResolvedValue({ user: { displayName: 'Owner' } }),
    updateCharacter: (characterId: string, body: unknown) => discards.update(characterId, body),
    getGameSystemDefinition: () => Promise.resolve({ id, checksum, definition: definition() }),
    listGameSystems: () => Promise.resolve([]),
  };
  return { api: client, default: client };
});

function render(node: React.ReactNode) {
  return renderBare(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);
}

const character: Character = {
  id: 'char-1', userId: 'owner', name: 'Wren Tallow', gameSystem: EXAMPLE_ID, campaignId: 'camp-1', tokenImageUrl: null,
  data: { name: 'Wren Tallow', story: 'Mended the harbour bell' },
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};
const membership: CampaignMembership = {
  id: 'm-1', userId: 'owner', campaignId: 'camp-1', role: CampaignRole.PLAYER, characterIds: ['char-1'], joinedAt: '2026-01-01T00:00:00.000Z',
};

beforeEach(() => {
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
});

it('the sheet window names the package and draws its sheet, with Edit for its owner', () => {
  render(<CharacterSheetViewerModal character={character} campaignId="camp-1" membership={membership} onClose={() => {}} />);

  expect(screen.getAllByText('Brine & Bellows').length).toBeGreaterThan(0);
  expect(screen.queryByText('Unsupported system')).toBeNull();
  expect(screen.queryByRole('note')).toBeNull();
  expect(screen.getByText('Mended the harbour bell')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
});

it('the editor window draws the package\'s editor, with Save', () => {
  render(<CharacterSheetEditorModal character={character} onClose={() => {}} />);

  expect(screen.queryByRole('note')).toBeNull();
  expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
});

it('the template editor window draws the package\'s editor, with Save', async () => {
  const template: CharacterTemplate = {
    id: 'tpl-1', name: 'Harbour pilot', description: null, gameSystem: EXAMPLE_ID, tokenImageUrl: null, createdById: 'owner',
    createdBy: null, data: character.data, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  render(<CharacterTemplateEditorModal template={template} onClose={() => {}} onSaved={() => {}} />);

  expect(await screen.findByRole('button', { name: 'Save' })).toBeTruthy();
  expect(screen.queryByRole('note')).toBeNull();
});

/** The character with a value an update of its package moved off the sheet. */
const withRetired: Character = {
  ...character,
  data: {
    ...character.data,
    retired: { motto: { label: 'Motto', value: 'Read the water first.', version: '1.0.0', retiredAt: '2026-11-29T12:00:00.000Z', type: 'text' } },
  },
};

it('the sheet window shows the values no longer on the sheet to the character\'s owner and the GM, and to no other player', () => {
  const { unmount } = render(<CharacterSheetViewerModal character={withRetired} campaignId="camp-1" membership={membership} onClose={() => {}} />);
  expect(screen.getByRole('region', { name: 'Values no longer on the sheet' })).toHaveTextContent('Read the water first.');
  unmount();

  const other = { ...withRetired, userId: 'someone-else' };
  const asPlayer = render(<CharacterSheetViewerModal character={other} campaignId="camp-1" membership={membership} onClose={() => {}} />);
  expect(screen.queryByRole('region', { name: 'Values no longer on the sheet' })).toBeNull();
  asPlayer.unmount();

  render(<CharacterSheetViewerModal character={other} campaignId="camp-1" membership={{ ...membership, role: CampaignRole.GM }} onClose={() => {}} />);
  expect(screen.getByRole('region', { name: 'Values no longer on the sheet' })).toHaveTextContent('Read the water first.');
});

it('the template editor window shows a template\'s values no longer on the sheet', async () => {
  const template: CharacterTemplate = {
    id: 'tpl-1', name: 'Harbour pilot', description: null, gameSystem: EXAMPLE_ID, tokenImageUrl: null, createdById: 'owner',
    createdBy: null, data: withRetired.data, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  render(<CharacterTemplateEditorModal template={template} onClose={() => {}} onSaved={() => {}} />);
  expect(await screen.findByRole('region', { name: 'Values no longer on the sheet' })).toHaveTextContent('Read the water first.');
});

it('the sheet window lets the owner discard a value and shows the sheet the server answers; another player is offered no Discard', async () => {
  discards.character.mockResolvedValue({ message: 'Value discarded', character: { ...character, updatedAt: '2026-01-01T00:00:07.000Z' } });
  const { unmount } = render(<CharacterSheetViewerModal character={withRetired} campaignId="camp-1" membership={membership} onClose={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: 'Discard Motto' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Discard this value' })).getByRole('button', { name: 'Discard' }));
  await waitFor(() => expect(discards.character).toHaveBeenCalledWith('char-1', 'motto'));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Values no longer on the sheet' })).toBeNull());
  unmount();

  render(<CharacterSheetViewerModal character={{ ...withRetired, userId: 'someone-else' }} campaignId="camp-1" membership={membership} onClose={() => {}} />);
  expect(screen.queryByRole('button', { name: /^Discard/ })).toBeNull();
});

it('the template editor window discards a template\'s value', async () => {
  const template: CharacterTemplate = {
    id: 'tpl-1', name: 'Harbour pilot', description: null, gameSystem: EXAMPLE_ID, tokenImageUrl: null, createdById: 'owner',
    createdBy: null, data: withRetired.data, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  discards.template.mockResolvedValue({ ...template, data: character.data, updatedAt: '2026-01-01T00:00:07.000Z' });
  render(<CharacterTemplateEditorModal template={template} onClose={() => {}} onSaved={() => {}} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Discard Motto' }));
  fireEvent.click(within(screen.getByRole('dialog', { name: 'Discard this value' })).getByRole('button', { name: 'Discard' }));
  await waitFor(() => expect(discards.template).toHaveBeenCalledWith('tpl-1', 'motto'));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Values no longer on the sheet' })).toBeNull());
});

describe('the editor window after a discard', () => {
  const discardMotto = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Discard Motto' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Discard this value' })).getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Values no longer on the sheet' })).toBeNull());
  };
  beforeEach(() => {
    discards.update.mockReset();
    discards.update.mockImplementation(async (_id: string, body: { data: unknown }) => ({ message: 'Saved', character: { ...character, data: body.data, updatedAt: '2026-01-01T00:00:09.000Z' } }));
  });

  it('shows the sheet answered though its host hands in no newer one, and saves on the version answered', async () => {
    discards.character.mockResolvedValue({ message: 'Value discarded', character: { ...character, updatedAt: '2026-01-01T00:00:07.000Z' } });
    render(<CharacterSheetEditorModal character={withRetired} onClose={() => {}} />);
    await discardMotto();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(discards.update).toHaveBeenCalled());
    expect(discards.update.mock.calls[0][1]).toMatchObject({ updatedAt: '2026-01-01T00:00:07.000Z' });
  });

  it('saves on the version it opened where the sheet answered was changed elsewhere too, so that change is not undone', async () => {
    const changedElsewhere = { ...character, data: { ...character.data, story: 'Rang the bell twice' }, updatedAt: '2026-01-01T00:00:07.000Z' };
    discards.character.mockResolvedValue({ message: 'Value discarded', character: changedElsewhere });
    render(<CharacterSheetEditorModal character={withRetired} onClose={() => {}} />);
    await discardMotto();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(discards.update).toHaveBeenCalled());
    expect(discards.update.mock.calls[0][1]).toMatchObject({ updatedAt: '2026-01-01T00:00:00.000Z' });
  });
});
