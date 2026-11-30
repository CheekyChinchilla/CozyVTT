/**
 * The editor over a sheet names, with each save, the game system the sheet
 * was drawn on and the checksum of the package definition it was drawn
 * with. When the server answers that either has changed since (409
 * GAME_SYSTEM_CHANGED), or a stale save's newest version is on another
 * system, nothing typed is lost: a package updated meanwhile has the
 * changes carried onto the newest version, with a value the new version
 * has no place for listed apart, and the save names the new version; a
 * sheet whose system changed, as a removal converts it to a Flexible one,
 * is not carried over at all, and the editor says so in a plain line.
 */
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Character, CharacterData } from '@/types';
import type { SystemPackage } from '@/utils/rules/packageDefinition';
import { clearInstalledSystems, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import CharacterSheetEditorModal from '../CharacterSheetEditorModal';

const h = vi.hoisted(() => ({
  getGameSystemDefinition: vi.fn(),
  updateCharacter: vi.fn(),
  getCharacter: vi.fn(),
  showToast: vi.fn(),
}));

vi.mock('@/hooks/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries')>()),
  useServerConfigQuery: () => ({ data: undefined }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: h.showToast }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gm', platformRole: 'USER' }, authenticated: true }) }));
vi.mock('@/services/api', () => {
  const client = {
    getGameSystemDefinition: (id: string) => h.getGameSystemDefinition(id),
    listGameSystems: () => Promise.resolve([]),
    updateCharacter: (id: string, body: unknown) => h.updateCharacter(id, body),
    getCharacter: (id: string) => h.getCharacter(id),
  };
  return { api: client, default: client };
});

const STALE = { response: { status: 409, data: { error: 'Conflict', code: 'CHARACTER_CHANGED', message: 'changed' } } };
const SYSTEM_CHANGED = {
  response: { status: 409, data: { error: 'Conflict', code: 'GAME_SYSTEM_CHANGED', message: 'The game system of this sheet was updated or removed after it was opened.' } },
};
/** The checksum of the version an update installed. */
const UPDATED_CHECKSUM = 'b'.repeat(64);

interface SentBody {
  data: Record<string, unknown>;
  updatedAt?: string;
  gameSystem?: string | null;
  systemChecksum?: string;
}

const character = (data: Record<string, unknown> = { name: 'Wren Tallow', motto: 'Steady', gm_notes: 'Owes a favour' }): Character => ({
  id: 'char-1', userId: 'owner', campaignId: 'camp-1', gameSystem: EXAMPLE_ID, name: 'Wren Tallow', tokenImageUrl: null,
  data: data as CharacterData, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
});

/** The character as the removal of its package left it: a Flexible sheet. */
const converted: Character = {
  ...character(),
  gameSystem: null,
  data: { sections: [{ id: 'identity-text', title: 'Identity', type: 'text', value: 'Name: Wren Tallow' }] } as unknown as CharacterData,
  updatedAt: '2026-01-01T00:00:05.000Z',
};

/** The example without its motto, as an update that took it away leaves it. */
function withoutMotto(): SystemPackage {
  const definition = examplePackage();
  for (const section of definition.sheet.sections) if (section.type === 'group') section.fields = section.fields.filter((field) => field.id !== 'motto');
  return definition;
}

const sent = (call: number): SentBody => h.updateCharacter.mock.calls[call][1] as SentBody;

async function openAsGm() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CharacterSheetEditorModal character={character()} onClose={vi.fn()} readerIsGm />
    </QueryClientProvider>
  );
  return screen.findByRole('textbox', { name: 'Motto' });
}

beforeEach(() => {
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  h.getGameSystemDefinition.mockReset().mockResolvedValue({ id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: examplePackage() });
  h.updateCharacter.mockReset();
  h.getCharacter.mockReset();
  h.showToast.mockReset();
});

it('names the game system and the version of the package the sheet was drawn with', async () => {
  h.updateCharacter.mockImplementation(async (_id: string, body: SentBody) => ({ character: { ...character(body.data), updatedAt: '2026-01-01T00:00:09.000Z' } }));
  const motto = await openAsGm();
  fireEvent.change(motto, { target: { value: 'Mind the tide.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(h.updateCharacter).toHaveBeenCalled());
  expect(sent(0)).toMatchObject({ gameSystem: EXAMPLE_ID, systemChecksum: EXAMPLE_CHECKSUM, updatedAt: '2026-01-01T00:00:00.000Z' });
});

it('carries nothing onto a newest version on another game system, says so plainly, and keeps what was typed', async () => {
  h.updateCharacter.mockRejectedValueOnce(STALE);
  h.getCharacter.mockResolvedValue({ character: converted });
  await openAsGm();
  const notes = await screen.findByRole('textbox', { name: 'GM\'s notes' });
  fireEvent.change(notes, { target: { value: 'Written after the removal' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));

  const dialog = await screen.findByRole('dialog', { name: 'This sheet\'s game system has changed' });
  expect(dialog).toHaveTextContent('Nothing you typed has been saved.');
  expect(within(dialog).queryByRole('button', { name: 'Save my changes' })).toBeNull();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Keep editing' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'This sheet\'s game system has changed' })).toBeNull());
  expect(h.updateCharacter).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('textbox', { name: 'GM\'s notes' })).toHaveValue('Written after the removal');
  expect(h.showToast).not.toHaveBeenCalled();
});

it('answers a refusal for the game system the same way when the newest version is on another one', async () => {
  h.updateCharacter.mockRejectedValueOnce(SYSTEM_CHANGED);
  h.getCharacter.mockResolvedValue({ character: converted });
  const motto = await openAsGm();
  fireEvent.change(motto, { target: { value: 'Mind the tide.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(await screen.findByRole('dialog', { name: 'This sheet\'s game system has changed' })).toBeInTheDocument();
  expect(h.updateCharacter).toHaveBeenCalledTimes(1);
});

it('carries the changes onto a package updated meanwhile, lists a value with no place apart, and names the new version', async () => {
  const motto = await openAsGm();
  h.updateCharacter.mockRejectedValueOnce(SYSTEM_CHANGED).mockImplementation(async (_id: string, body: SentBody) => ({ character: { ...character(body.data), updatedAt: '2026-01-01T00:00:09.000Z' } }));
  h.getCharacter.mockResolvedValue({ character: character({ name: 'Wren Tallow', gm_notes: 'Owes a favour' }) });
  h.getGameSystemDefinition.mockResolvedValue({ id: EXAMPLE_ID, checksum: UPDATED_CHECKSUM, definition: withoutMotto() });
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Wren Tallow the Elder' } });
  fireEvent.change(motto, { target: { value: 'Mind the tide.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));

  const dialog = await screen.findByRole('dialog', { name: 'This character has changed' });
  expect(within(dialog).getByRole('region', { name: 'No longer on the sheet' })).toHaveTextContent('Mind the tide.');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save my changes' }));
  await waitFor(() => expect(h.updateCharacter).toHaveBeenCalledTimes(2));
  expect(sent(1)).toMatchObject({ gameSystem: EXAMPLE_ID, systemChecksum: UPDATED_CHECKSUM });
  expect(sent(1).data.name).toBe('Wren Tallow the Elder');
  expect(sent(1).data).not.toHaveProperty('motto');
});
