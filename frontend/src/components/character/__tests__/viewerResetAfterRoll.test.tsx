/**
 * The window a character is read in, for a package whose number goes back
 * after a roll: once the table has made a roll that read it, the sheet
 * shows it back at its starting value without being opened again, for the
 * character's owner and the campaign's GM; a failed save is a short
 * message and the sheet keeps the number; and a reader who may not save
 * the character, such as a spectator, sets nothing back and is shown the
 * number with no control to change it.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CampaignRole, type CampaignMembership, type Character, type CharacterData } from '@/types';
import type { SystemPackage } from '@/utils/rules/packageDefinition';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import CharacterSheetViewerModal from '../CharacterSheetViewerModal';

const h = vi.hoisted(() => ({
  auth: { user: { id: 'owner', platformRole: 'USER' }, authenticated: true },
  rollDice: vi.fn(),
  updateCharacter: vi.fn(),
  getCharacter: vi.fn(),
  showToast: vi.fn(),
}));

vi.mock('@/hooks/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries')>()),
  useServerConfigQuery: () => ({ data: undefined }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: h.showToast }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => h.auth }));
vi.mock('@/contexts/WebSocketContext', () => ({
  useOptionalWebSocket: () => ({ socket: { rollDice: h.rollDice, emitHitDiceSpend: vi.fn(), on: vi.fn(), off: vi.fn() } }),
}));
vi.mock('@/services/api', () => {
  const client = {
    getGameSystemDefinition: () => new Promise(() => undefined),
    listGameSystems: () => Promise.resolve([]),
    updateCharacter: (id: string, body: unknown) => h.updateCharacter(id, body),
    getCharacter: (id: string) => h.getCharacter(id),
  };
  return { api: client, default: client };
});

/** The example package, whose Extra dice goes back after a roll, with a Sneak roll that reads it. */
function definition(): SystemPackage {
  const made = examplePackage();
  const makings = made.sheet.sections.find((section) => section.id === 'makings');
  if (makings?.type !== 'group') throw new Error('The example has changed');
  expect(makings.fields.find((field) => field.id === 'extra_dice')).toMatchObject({ type: 'number', default: 0, afterRoll: 'reset' });
  makings.fields.push({ id: 'sneak', label: 'Sneak', type: 'number', min: 0, max: 5, roll: { dice: '{sneak}d6kh1 + {extra_dice}d6' } });
  return made;
}

const SHEET = { name: 'Wren Tallow', grit: 41, sneak: 2, extra_dice: 1 };
const character = (data: Record<string, unknown> = SHEET, updatedAt = '2026-01-01T00:00:00.000Z'): Character => ({
  id: 'char-1', userId: 'owner', campaignId: 'camp-1', gameSystem: EXAMPLE_ID, name: 'Wren Tallow', tokenImageUrl: null,
  data: data as CharacterData, createdAt: '2026-01-01T00:00:00.000Z', updatedAt,
});
const membership = (userId: string, role: CampaignRole): CampaignMembership => ({
  id: `m-${userId}`, userId, campaignId: 'camp-1', role, characterIds: [], joinedAt: '2026-01-01T00:00:00.000Z',
});

function open(member: CampaignMembership, onCharacterChanged = vi.fn(), data: Record<string, unknown> = SHEET) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { unmount } = render(
    <QueryClientProvider client={client}>
      <CharacterSheetViewerModal character={character(data)} campaignId="camp-1" membership={member} onClose={() => {}} onCharacterChanged={onCharacterChanged} />
    </QueryClientProvider>,
  );
  return Object.assign(onCharacterChanged, { unmount });
}

/** The number the sheet shows under a field's label: in its box, for a reader who may change it there. */
function shown(label: string): string | null | undefined {
  const value = screen.getByText(label).closest('div')?.querySelector('dd');
  const box = value?.querySelector('input');
  return box ? box.value : value?.textContent;
}

beforeEach(() => {
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, definition())).toBe(true);
  h.auth.user = { id: 'owner', platformRole: 'USER' };
  h.rollDice.mockReset().mockResolvedValue({ ok: true, id: 'r1' });
  h.updateCharacter.mockReset();
  h.getCharacter.mockReset().mockResolvedValue({ character: character(SHEET, '2026-01-01T00:05:00.000Z') });
  h.showToast.mockReset();
});

describe('the window of a character whose roll reads a number that goes back after a roll', () => {
  it('shows the number back at its starting value once the table made the roll, without opening the sheet again', async () => {
    const saved = character({ ...SHEET, extra_dice: 0 }, '2026-01-01T00:06:00.000Z');
    h.updateCharacter.mockResolvedValue({ character: saved });
    const changed = open(membership('owner', CampaignRole.PLAYER));
    expect(shown('Extra dice')).toBe('1');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Roll Sneak' })); });
    expect(h.rollDice).toHaveBeenCalledWith(expect.objectContaining({ expression: '2d6kh1 + 1d6', purpose: 'Sneak' }));
    await waitFor(() => expect(shown('Extra dice')).toBe('0'));
    expect(h.updateCharacter).toHaveBeenCalledWith('char-1', expect.objectContaining({ updatedAt: '2026-01-01T00:05:00.000Z', data: { ...SHEET, extra_dice: 0 } }));
    expect(changed).toHaveBeenCalledWith(saved);
    expect(screen.getByText('Extra dice set back to 0')).toHaveAttribute('role', 'status');
  });

  it('sets it back for the campaign\'s GM rolling a player\'s character, as the GM\'s save', async () => {
    h.auth.user = { id: 'gm', platformRole: 'USER' };
    h.updateCharacter.mockResolvedValue({ character: character({ ...SHEET, extra_dice: 0 }, '2026-01-01T00:06:00.000Z') });
    open(membership('gm', CampaignRole.GM));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Roll Sneak' })); });
    await waitFor(() => expect(shown('Extra dice')).toBe('0'));
  });

  it('says so in a short message where the save fails, and keeps showing the number', async () => {
    h.updateCharacter.mockRejectedValue({ response: { status: 500, data: { message: 'Failed to update character' } } });
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    open(membership('owner', CampaignRole.PLAYER));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Roll Sneak' })); });
    await waitFor(() => expect(h.showToast).toHaveBeenCalledWith('Extra dice could not be set back. Change it by hand before the next roll.', 'error'));
    expect(shown('Extra dice')).toBe('1');
    error.mockRestore();
  });

  it('sets nothing back for a roll the table refused', async () => {
    h.rollDice.mockResolvedValue({ ok: false, error: 'Spectators cannot roll' });
    open(membership('owner', CampaignRole.PLAYER));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Roll Sneak' })); });
    await act(async () => { await Promise.resolve(); });
    expect(h.getCharacter).not.toHaveBeenCalled();
    expect(h.updateCharacter).not.toHaveBeenCalled();
    expect(shown('Extra dice')).toBe('1');
  });

  it('offers a spectator owner no roll, so nothing is set back, and another player no roll of someone else\'s character', () => {
    const { unmount } = open(membership('owner', CampaignRole.SPECTATOR));
    expect(screen.queryByRole('button', { name: 'Roll Sneak' })).toBeNull();
    unmount();
    h.auth.user = { id: 'other', platformRole: 'USER' };
    open(membership('other', CampaignRole.PLAYER));
    expect(screen.getByText('Extra dice')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Roll Sneak' })).toBeNull();
    // The number as it is, with no control to change it.
    expect(shown('Extra dice')).toBe('1');
    expect(screen.queryByRole('group', { name: 'Extra dice' })).toBeNull();
  });
});

describe('the window of a character made before the package gave it a number that goes back after a roll', () => {
  // Extra dice holds nothing: the sheet was stored before the package had it.
  const OLDER = { name: 'Wren Tallow', grit: 41 };

  it('shows the number at its starting value and offers the roll that reads it, which saves nothing', async () => {
    h.getCharacter.mockResolvedValue({ character: character(OLDER, '2026-01-01T00:05:00.000Z') });
    open(membership('owner', CampaignRole.PLAYER), vi.fn(), OLDER);
    // The owner's box holds no number, and shows the starting value as its hint.
    expect(shown('Extra dice')).toBe('');
    expect(screen.getByRole('spinbutton', { name: 'Extra dice' })).toHaveAttribute('placeholder', '0');
    expect(shown('Heave')).toBe('2');
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Roll Heave' })); });
    expect(h.rollDice).toHaveBeenCalledWith(expect.objectContaining({ expression: '2d6kh1', purpose: 'Heave' }));
    await act(async () => { await Promise.resolve(); });
    expect(h.getCharacter).not.toHaveBeenCalled();
    expect(h.updateCharacter).not.toHaveBeenCalled();
    expect(h.showToast).not.toHaveBeenCalled();
    expect(shown('Extra dice')).toBe('');
  });
});
