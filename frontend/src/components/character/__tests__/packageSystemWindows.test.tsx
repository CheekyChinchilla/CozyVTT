/**
 * The sheet window, the editor window and the template editor, for a
 * character or template on an installed game system package the page
 * holds: the sheet window and the editor window draw the package's own
 * sheet, and the sheet window's header names the package. The template
 * editor still shows the read-only sheet, with nothing to save.
 */
import { it, expect, vi, beforeEach } from 'vitest';
import { render as renderBare, screen } from '@testing-library/react';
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
vi.mock('@/services/api', async () => {
  const { EXAMPLE_CHECKSUM: checksum, EXAMPLE_ID: id, examplePackage: definition } = await import('@/test/examplePackage');
  const client = {
    getUser: vi.fn().mockResolvedValue({ user: { displayName: 'Owner' } }),
    updateCharacter: vi.fn(),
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

it('the template editor window shows the read-only sheet, with nothing to save', () => {
  const template: CharacterTemplate = {
    id: 'tpl-1', name: 'Harbour pilot', description: null, gameSystem: EXAMPLE_ID, tokenImageUrl: null, createdById: 'owner',
    createdBy: null, data: character.data, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
  render(<CharacterTemplateEditorModal template={template} onClose={() => {}} onSaved={() => {}} />);

  expect(screen.getByRole('note')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Save', hidden: true })).toBeNull();
});
