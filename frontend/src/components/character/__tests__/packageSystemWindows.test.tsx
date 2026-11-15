/**
 * The sheet window, the editor window and the template editor, for a
 * character or template on an installed game system package the page
 * holds. Until the page draws a package's sheet, each shows the read-only
 * sheet of a system CozyVTT does not support, with nothing to save; the
 * sheet window's header names the package.
 */
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CampaignRole, type CampaignMembership, type Character, type CharacterTemplate } from '@/types';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import CharacterSheetViewerModal from '../CharacterSheetViewerModal';
import CharacterSheetEditorModal from '../CharacterSheetEditorModal';
import CharacterTemplateEditorModal from '../CharacterTemplateEditorModal';

vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner', platformRole: 'USER' } }) }));
vi.mock('@/contexts/WebSocketContext', () => ({ useOptionalWebSocket: () => null }));
vi.mock('@/services/api', () => ({
  api: { getUser: vi.fn().mockResolvedValue({ user: { displayName: 'Owner' } }), updateCharacter: vi.fn() },
}));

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

it('the sheet window names the package and shows the read-only sheet, with no Edit', () => {
  render(<CharacterSheetViewerModal character={character} campaignId="camp-1" membership={membership} onClose={() => {}} />);

  expect(screen.getByText('Brine & Bellows')).toBeTruthy();
  expect(screen.queryByText('Unsupported system')).toBeNull();
  expect(screen.getByRole('note')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Edit/ })).toBeNull();
});

it('the editor window shows the read-only sheet, with nothing to save', () => {
  render(<CharacterSheetEditorModal character={character} onClose={() => {}} />);

  expect(screen.getByRole('note')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Save', hidden: true })).toBeNull();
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
