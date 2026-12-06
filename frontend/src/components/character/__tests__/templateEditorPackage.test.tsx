/**
 * Edit Template for a template on an installed package: the package's
 * editor, with no parts for the GM alone (a template is in no campaign),
 * the sheet as stored when the server has no such package, and a stale
 * save that names a field by the package's label.
 */
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CharacterTemplateEditorModal from '../CharacterTemplateEditorModal';
import type { CharacterTemplate } from '@/types';
import { clearInstalledSystems, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const h = vi.hoisted(() => ({
  updateCharacterTemplate: vi.fn(),
  getCharacterTemplate: vi.fn(),
  getGameSystemDefinition: vi.fn(),
}));

vi.mock('@/hooks/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries')>()),
  useServerConfigQuery: () => ({ data: undefined }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-1', platformRole: 'USER' }, authenticated: true }) }));
vi.mock('@/services/api', () => {
  const api = {
    updateCharacterTemplate: (id: string, body: unknown) => h.updateCharacterTemplate(id, body),
    getCharacterTemplate: (id: string) => h.getCharacterTemplate(id),
    getGameSystemDefinition: (id: string) => h.getGameSystemDefinition(id),
    listGameSystems: () => Promise.resolve([]),
  };
  return { default: api, api };
});

const STALE = { response: { status: 409, data: { error: 'Conflict', code: 'CHARACTER_TEMPLATE_CHANGED', message: 'changed' } } };

function template(data: Record<string, unknown> = { name: 'Harbour pilot', motto: 'Steady' }, updatedAt = '2026-01-01T00:00:00.000Z'): CharacterTemplate {
  return {
    id: 'tpl-1', name: 'Harbour pilot', description: null, gameSystem: EXAMPLE_ID, data, tokenImageUrl: null,
    createdById: 'user-1', createdAt: '2026-01-01T00:00:00.000Z', updatedAt,
  } as unknown as CharacterTemplate;
}

function open() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CharacterTemplateEditorModal template={template()} onClose={() => {}} onSaved={() => {}} />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  h.updateCharacterTemplate.mockReset();
  h.getCharacterTemplate.mockReset();
  h.getGameSystemDefinition.mockReset().mockResolvedValue({ id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: examplePackage() });
});

it('draws the package\'s editor, with no parts for the GM alone', async () => {
  open();
  expect(await screen.findByRole('textbox', { name: 'Motto' })).toHaveValue('Steady');
  expect(screen.queryByRole('textbox', { name: 'GM\'s notes' })).toBeNull();
});

it('shows the sheet as stored, naming a template and saving nothing, when the server has no such package', async () => {
  h.getGameSystemDefinition.mockRejectedValue({ response: { status: 404, data: { message: 'Game system not found' } } });
  open();
  expect(await screen.findByText('This template was made for a game system that is not installed on this server, or that the server could not load. Its data is kept; you can delete it.')).toBeInTheDocument();
  expect(screen.queryByRole('textbox', { name: 'Motto' })).toBeNull();
  expect(h.updateCharacterTemplate).not.toHaveBeenCalled();
});

it('names the game system and the version of the package the sheet was drawn with in each save', async () => {
  h.updateCharacterTemplate.mockImplementation(async (_id: string, body: { data: Record<string, unknown> }) => template(body.data, '2026-01-01T00:00:09.000Z'));
  open();
  fireEvent.change(await screen.findByRole('textbox', { name: 'Motto' }), { target: { value: 'Mind the tide.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await vi.waitFor(() => expect(h.updateCharacterTemplate).toHaveBeenCalled());
  expect(h.updateCharacterTemplate.mock.calls[0][1]).toMatchObject({ gameSystem: EXAMPLE_ID, systemChecksum: EXAMPLE_CHECKSUM });
});

it('names a field by its label when a save is stale', async () => {
  h.updateCharacterTemplate.mockRejectedValueOnce(STALE);
  h.getCharacterTemplate.mockResolvedValue(template({ name: 'Harbour pilot', motto: 'Read the water' }, '2026-01-01T00:00:05.000Z'));
  open();
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Sailed through a great storm' }));
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  const dialog = await screen.findByRole('dialog', { name: 'This template has changed' });
  expect(within(dialog).getByText('Sailed through a great storm:')).toBeInTheDocument();
  expect(within(dialog).queryByText('Veteran:')).toBeNull();
});
