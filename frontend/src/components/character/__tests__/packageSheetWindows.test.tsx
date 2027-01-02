/**
 * The window a character is read in and the one it is edited in, for a
 * character on an installed package: the package's own view and editor once
 * its definition is held, a loading state before, and the sheet as stored,
 * read-only and saving nothing, when the server has no such package (404)
 * or the definition could not be loaded. The campaign's GM is drawn the
 * parts for the GM alone; a player and a reader outside a campaign are not.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CampaignRole, type CampaignMembership, type Character, type CharacterData } from '@/types';
import { clearInstalledSystems, heldDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import CharacterSheetViewerModal from '../CharacterSheetViewerModal';
import CharacterSheetEditorModal from '../CharacterSheetEditorModal';

const h = vi.hoisted(() => ({
  auth: { user: { id: 'owner', platformRole: 'USER' }, authenticated: true },
  rollDice: vi.fn(),
  getGameSystemDefinition: vi.fn(),
  updateCharacter: vi.fn(),
  getCharacter: vi.fn(),
}));

vi.mock('@/hooks/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries')>()),
  useServerConfigQuery: () => ({ data: undefined }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => h.auth }));
vi.mock('@/contexts/WebSocketContext', () => ({
  useOptionalWebSocket: () => ({ socket: { rollDice: h.rollDice, emitHitDiceSpend: vi.fn(), on: vi.fn(), off: vi.fn() } }),
}));
vi.mock('@/services/api', () => {
  const client = {
    getGameSystemDefinition: (id: string) => h.getGameSystemDefinition(id),
    listGameSystems: () => Promise.resolve([]),
    updateCharacter: (id: string, body: unknown) => h.updateCharacter(id, body),
    getCharacter: (id: string) => h.getCharacter(id),
  };
  return { api: client, default: client };
});

const NOT_FOUND = { response: { status: 404, data: { error: 'Not Found', message: 'Game system not found' } } };
const FAILED = { response: { status: 500, data: { message: 'Failed to load the game system' } } };
const STALE = { response: { status: 409, data: { error: 'Conflict', code: 'CHARACTER_CHANGED', message: 'changed' } } };

const character = (data: Record<string, unknown> = { name: 'Wren Tallow', grit: 41, motto: 'Steady' }): Character => ({
  id: 'char-1', userId: 'owner', campaignId: 'camp-1', gameSystem: EXAMPLE_ID, name: 'Wren Tallow', tokenImageUrl: null,
  data: data as CharacterData, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
});
const membership = (userId: string, role: CampaignRole): CampaignMembership => ({
  id: `m-${userId}`, userId, campaignId: 'camp-1', role, characterIds: [], joinedAt: '2026-01-01T00:00:00.000Z',
});
const PLAYER = membership('owner', CampaignRole.PLAYER);
const GM = membership('gm', CampaignRole.GM);

function definitionAnswers(definition = examplePackage()) {
  h.getGameSystemDefinition.mockResolvedValue({ id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition });
}

function show(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

const LOADING = 'Loading character sheet...';
const NOT_INSTALLED = 'This character was made for a game system that is not installed on this server, or that the server could not load. Its data is kept; you can export or delete it.';
const UNREADABLE = 'The sheet of this character\'s game system, Brine & Bellows, could not be loaded, so its data is shown as stored and cannot be changed here. Nothing has been changed.';

beforeEach(() => {
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  h.auth.user = { id: 'owner', platformRole: 'USER' };
  h.rollDice.mockReset().mockResolvedValue({ ok: true, id: 'r1' });
  h.getGameSystemDefinition.mockReset();
  h.updateCharacter.mockReset();
  h.getCharacter.mockReset();
  vi.clearAllMocks();
});

describe('the window a character on an installed package is read in', () => {
  const open = (props: Partial<React.ComponentProps<typeof CharacterSheetViewerModal>> = {}) =>
    show(<CharacterSheetViewerModal character={character()} campaignId="camp-1" membership={PLAYER} onClose={() => {}} {...props} />);

  it('shows a loading state, then the package\'s sheet, and names the package in its header', async () => {
    let answer: (value: unknown) => void = () => {};
    h.getGameSystemDefinition.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    open();
    expect(screen.getByText(LOADING)).toBeInTheDocument();
    answer({ id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: examplePackage() });
    expect(await screen.findByRole('region', { name: 'Makings' })).toBeInTheDocument();
    expect(screen.queryByText(LOADING)).toBeNull();
    const header = document.getElementById('character-sheet-viewer-title')?.parentElement;
    if (!header) throw new Error('The window has no title');
    expect(within(header).getByText('Brine & Bellows')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeInTheDocument();
  });

  it('shows the sheet as stored, with no Edit, when the server has no such package', async () => {
    h.getGameSystemDefinition.mockRejectedValue(NOT_FOUND);
    open();
    expect(await screen.findByText(NOT_INSTALLED)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    expect(screen.queryByText(/no longer supports/)).toBeNull();
  });

  it('says the definition could not be loaded, and draws the sheet once Try again fetches it', async () => {
    h.getGameSystemDefinition.mockRejectedValue(FAILED);
    open();
    expect(await screen.findByText(UNREADABLE)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit' })).toBeNull();
    definitionAnswers();
    fireEvent.click(screen.getByRole('button', { name: /^Try again/ }));
    expect(await screen.findByRole('region', { name: 'Makings' })).toBeInTheDocument();
  });

  it('rolls at the table under the character\'s name, as a built-in sheet does, with the target in the roll\'s name', async () => {
    definitionAnswers();
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Roll Grit' }));
    await waitFor(() => expect(h.rollDice).toHaveBeenCalledWith(expect.objectContaining({ expression: '1d100', purpose: 'Grit - target: 41', characterName: 'Wren Tallow' })));
  });

  it('offers no Roll mode for a package that does not roll with advantage', async () => {
    definitionAnswers();
    open();
    expect(await screen.findByRole('button', { name: 'Roll Grit' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Roll mode' })).toBeNull();
  });

  it('offers Roll mode for a package that rolls with advantage: a roll that starts with one d20 rolls twice, a d100 roll as written', async () => {
    const definition = examplePackage();
    definition.dice = { ...definition.dice, advantage: true };
    const tools = definition.sheet.sections.find((each) => each.id === 'tools');
    if (tools?.type === 'table') tools.rowRoll = { dice: '1d20 + {edge}', label: 'Strike' };
    definitionAnswers(definition);
    open({ character: character({ name: 'Wren Tallow', grit: 41, tools: [{ id: 'a', tool: 'Adze', edge: 3 }] }) });
    expect(await screen.findByRole('button', { name: 'Roll Grit' })).toBeInTheDocument();
    const modes = screen.getByRole('group', { name: 'Roll mode' });
    fireEvent.click(within(modes).getByRole('button', { name: 'Advantage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Roll Strike: Adze' }));
    fireEvent.click(screen.getByRole('button', { name: 'Roll Grit' }));
    fireEvent.click(within(modes).getByRole('button', { name: 'Disadvantage' }));
    fireEvent.click(screen.getByRole('button', { name: 'Roll Strike: Adze' }));
    await waitFor(() => expect(h.rollDice).toHaveBeenCalledTimes(3));
    expect(h.rollDice.mock.calls.map(([roll]) => [roll.expression, roll.purpose])).toEqual([
      ['2d20kh1 + 3', 'Strike: Adze (Advantage)'],
      ['1d100', 'Grit - target: 41'],
      ['2d20kl1 + 3', 'Strike: Adze (Disadvantage)'],
    ]);
  });

  it('sends the GM\'s roll of a part for the GM alone as a secret roll, a field\'s and a table row\'s, and any other roll to the table', async () => {
    const definition = examplePackage();
    const makings = definition.sheet.sections.find((each) => each.id === 'makings');
    if (makings?.type === 'group') makings.fields.push({ id: 'secret', label: 'Secret', type: 'number', gmOnly: true, roll: { dice: '1d100', target: 'secret' } });
    const tools = definition.sheet.sections.find((each) => each.id === 'tools');
    if (tools?.type === 'table') tools.gmOnly = true;
    definitionAnswers(definition);
    h.auth.user = { id: 'gm', platformRole: 'USER' };
    open({ membership: GM, character: character({ name: 'Wren Tallow', grit: 41, secret: 12, tools: [{ id: 'a', tool: 'Adze', edge: 3 }] }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Roll Secret' }));
    fireEvent.click(screen.getByRole('button', { name: 'Roll Adze' }));
    fireEvent.click(screen.getByRole('button', { name: 'Roll Grit' }));
    await waitFor(() => expect(h.rollDice).toHaveBeenCalledTimes(3));
    expect(h.rollDice.mock.calls.map(([roll]) => [roll.purpose, roll.secret])).toEqual([
      ['Secret - target: 12', true],
      ['Adze', true],
      ['Grit - target: 41', undefined],
    ]);
  });

  it('draws the GM\'s parts for the campaign\'s GM', async () => {
    definitionAnswers();
    h.auth.user = { id: 'gm', platformRole: 'USER' };
    open({ membership: GM });
    expect(await screen.findByRole('region', { name: 'GM\'s notes' })).toBeInTheDocument();
  });

  it('draws them neither for a player nor outside a campaign', async () => {
    definitionAnswers();
    open();
    await screen.findByRole('region', { name: 'Makings' });
    expect(screen.queryByRole('region', { name: 'GM\'s notes' })).toBeNull();
  });

  it('draws them not from the gallery, where there is no campaign', async () => {
    definitionAnswers();
    show(<CharacterSheetViewerModal character={{ ...character(), campaignId: null }} campaign={null} onClose={() => {}} />);
    await screen.findByRole('region', { name: 'Makings' });
    expect(screen.queryByRole('region', { name: 'GM\'s notes' })).toBeNull();
  });

  it('opens the editor for the GM with the GM\'s parts', async () => {
    definitionAnswers();
    h.auth.user = { id: 'gm', platformRole: 'USER' };
    open({ membership: GM });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(await screen.findByRole('textbox', { name: 'GM\'s notes' })).toBeInTheDocument();
  });
});

describe('the window a character on an installed package is edited in', () => {
  const onClose = vi.fn();
  const open = (props: Partial<React.ComponentProps<typeof CharacterSheetEditorModal>> = {}, data?: Record<string, unknown>) =>
    show(<CharacterSheetEditorModal character={character(data)} onClose={onClose} {...props} />);

  it('shows a loading state, then the package\'s editor', async () => {
    let answer: (value: unknown) => void = () => {};
    h.getGameSystemDefinition.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    open();
    expect(screen.getByText(LOADING)).toBeInTheDocument();
    answer({ id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: examplePackage() });
    expect(await screen.findByRole('textbox', { name: 'Motto' })).toHaveValue('Steady');
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
  });

  it.each([
    ['the server has no such package', NOT_FOUND, NOT_INSTALLED],
    ['the definition could not be loaded', FAILED, UNREADABLE],
  ])('shows the sheet as stored and saves nothing when %s', async (_case, failure, notice) => {
    h.getGameSystemDefinition.mockRejectedValue(failure);
    open();
    expect(await screen.findByText(notice)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save', hidden: true })).toBeNull();
    expect(screen.queryByRole('textbox', { hidden: true })).toBeNull();
    expect(h.updateCharacter).not.toHaveBeenCalled();
  });

  it('draws the GM\'s parts when told the editor is the campaign\'s GM, and not otherwise', async () => {
    definitionAnswers();
    const { unmount } = open({ readerIsGm: true });
    expect(await screen.findByRole('textbox', { name: 'GM\'s notes' })).toBeInTheDocument();
    unmount();
    open();
    await screen.findByRole('textbox', { name: 'Motto' });
    expect(screen.queryByRole('textbox', { name: 'GM\'s notes' })).toBeNull();
  });

  // The page drops a package's definition when the list names a new
  // checksum, and everything on signing out. An editor already drawn stays,
  // with what was typed, and leaving it still asks.
  it('keeps the editor, what was typed and the guard while the definition is replaced, and after the store is emptied', async () => {
    definitionAnswers();
    open();
    const motto = await screen.findByRole('textbox', { name: 'Motto' });
    fireEvent.change(motto, { target: { value: 'Mind the tide' } });

    h.getGameSystemDefinition.mockReturnValue(new Promise(() => {}));
    act(() => holdListedSystems([exampleRow({ checksum: 'b'.repeat(64) })]));
    expect(heldDefinition(EXAMPLE_ID)).toBeUndefined();
    act(() => clearInstalledSystems());

    expect(screen.queryByText(LOADING)).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Motto' })).toHaveValue('Mind the tide');
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    expect(await screen.findByRole('dialog', { name: 'Discard Changes?' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('names a field changed elsewhere by its label when the save is stale', async () => {
    definitionAnswers();
    h.updateCharacter.mockRejectedValueOnce(STALE);
    h.getCharacter.mockResolvedValue({
      character: { ...character({ name: 'Wren Tallow', grit: 41, motto: 'Read the water' }), updatedAt: '2026-01-01T00:00:05.000Z' },
    });
    open();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Sailed through a great storm' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    const dialog = await screen.findByRole('dialog', { name: 'This character has changed' });
    expect(within(dialog).getByText('Sailed through a great storm:')).toBeInTheDocument();
    expect(within(dialog).queryByText('Veteran:')).toBeNull();
  });
});
