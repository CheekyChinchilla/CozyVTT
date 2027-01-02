/**
 * A roster character's menu, as each viewer is shown it: its items in
 * order, their icons and how they look (test/characterMenuRows.ts), and what
 * each does. These pin the menu as it is, so a change to how it is built
 * shows as a change here.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CampaignRole, type DiceRolledEvent, type RosterMember, type Token } from '@/types';
import { useGameStore } from '@/stores/gameStore';
import { characterMenuRows, openCharacterMenu } from '@/test/characterMenuRows';
import { rolledEvent, showDiceLog } from '@/test/diceLog';

const h = vi.hoisted(() => ({
  seat: { role: 'GM', userId: 'dm' },
  currentMap: { id: 'map-1', width: 20, height: 20 } as { id: string; width: number; height: number; gridType?: string } | null,
  api: {
    getCampaignCharacters: vi.fn(),
    getCharacter: vi.fn(),
    assignCharacterToCampaign: vi.fn(),
    addToken: vi.fn(),
  },
  emitCharacterTemporaryHp: vi.fn(),
  rollDice: vi.fn(),
  showToast: vi.fn(),
  heard: new Map<string, (roll: DiceRolledEvent) => void>(),
}));

vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: h.showToast }) }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    campaign: { id: 'c1', memberships: [{ userId: h.seat.userId, role: h.seat.role }] },
    // The table on another map than the one on screen, which Add to Map uses.
    currentMap: h.currentMap ? { ...h.currentMap, id: 'map-table' } : null,
    viewedMap: h.currentMap,
    userRole: h.seat.role,
  }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({
  useWebSocket: () => ({ socket: { on: (event: string, fn: (roll: DiceRolledEvent) => void) => { h.heard.set(event, fn); }, off: vi.fn(), emitCharacterTemporaryHp: h.emitCharacterTemporaryHp, rollDice: h.rollDice } }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: h.seat.userId } }) }));
vi.mock('@/services/api', () => ({ api: h.api, default: h.api }));
vi.mock('../../character/CharacterSheetViewerModal', () => ({
  default: ({ character }: { character: { id: string } }) => <div role="dialog" aria-label={`Sheet of ${character.id}`} />,
}));
vi.mock('../../character/CharacterSheetEditorModal', () => ({
  default: ({ character }: { character: { id: string } }) => <div role="dialog" aria-label={`Editor of ${character.id}`} />,
}));
// The picker says whose rolls it was given and where, and hands back a roll
// as the real one does: an ordinary one, and one marked secret.
vi.mock('../CharacterRollPicker', () => ({
  default: ({ characterId, anchorX, anchorY, onRoll, readerIsGm }: {
    characterId: string; anchorX: number; anchorY: number; readerIsGm?: boolean;
    onRoll: (expression: string, purpose: string, characterName?: string, secret?: boolean) => unknown;
  }) => (
    <>
      <div data-testid="character-rolls" data-reader-is-gm={String(readerIsGm === true)}>{`${characterId} at ${anchorX}, ${anchorY}`}</div>
      <button type="button" onClick={() => onRoll('1d100', 'Grit - target: 41', 'Ash')}>Picked roll</button>
      <button type="button" onClick={() => onRoll('1d100', 'Secret - target: 12', 'Ash', true)}>Picked secret roll</button>
    </>
  ),
}));

import CampaignRoster from '../CampaignRoster';
import { LayoutProvider } from '@/contexts/LayoutContext';
import { forgetViewCentre, publishViewCentre } from '../map/viewCentre';

const member = (userId: string, userName: string, role: CampaignRole): RosterMember => ({
  userId, userName, userAvatar: null, role, joinedAt: '2026-10-01T00:00:00.000Z',
  characters: role === CampaignRole.GM ? [] : [{
    id: `${userId}-char`, name: `${userName}'s hero`, tokenImageUrl: null, gameSystem: null, userId, hp: { current: 7, max: 10, temp: 0 },
  }],
});

beforeEach(() => {
  h.seat.role = 'GM';
  h.seat.userId = 'dm';
  h.currentMap = { id: 'map-1', width: 20, height: 20 };
  h.api.getCampaignCharacters.mockReset().mockResolvedValue({
    roster: [member('dm', 'Mara', CampaignRole.GM), member('p1', 'Ash', CampaignRole.PLAYER), member('p2', 'Bea', CampaignRole.PLAYER)],
  });
  h.api.getCharacter.mockReset().mockImplementation(async (id: string) => ({ character: { id } }));
  h.api.assignCharacterToCampaign.mockReset().mockResolvedValue({});
  h.api.addToken.mockReset().mockImplementation(async () => ({ token: { id: 'tok-new' } }));
  useGameStore.getState().clearGameState();
});

async function rightClick(name: string) {
  fireEvent.contextMenu(await screen.findByText(name), { clientX: 40, clientY: 60 });
}

const EVERY_ITEM = [
  '[eye] View Character Sheet',
  '[dices] Roll...',
  '[square-pen] Edit Character Sheet',
  '[map-pin] Add to Map',
  '[x] Remove from Campaign (danger)',
];

describe("a roster character's menu", () => {
  it("offers the GM everything on a player's character", async () => {
    render(<CampaignRoster />);
    await rightClick("Ash's hero");

    expect(characterMenuRows()).toEqual(EVERY_ITEM);
    expect(openCharacterMenu()!.getAttribute('style')).toBe('left: 40px; top: 60px; visibility: visible;');
  });

  it('offers the GM no Add to Map with no map showing', async () => {
    h.currentMap = null;
    render(<CampaignRoster />);
    await rightClick("Ash's hero");

    expect(characterMenuRows()).toEqual(EVERY_ITEM.filter((r) => !r.includes('Add to Map')));
  });

  it('offers a player all but Add to Map on their own character', async () => {
    h.seat = { role: 'PLAYER', userId: 'p1' };
    render(<CampaignRoster />);
    await rightClick("Ash's hero");

    expect(characterMenuRows()).toEqual(EVERY_ITEM.filter((r) => !r.includes('Add to Map')));
  });

  it("offers a player the sheet alone on another player's character", async () => {
    h.seat = { role: 'PLAYER', userId: 'p1' };
    render(<CampaignRoster />);
    await rightClick("Bea's hero");

    expect(characterMenuRows()).toEqual(['[eye] View Character Sheet']);
  });

  it('offers a spectator the sheet and Remove from Campaign on their own character, and the sheet alone on another', async () => {
    h.seat = { role: 'SPECTATOR', userId: 'p1' };
    render(<CampaignRoster />);
    await rightClick("Ash's hero");
    expect(characterMenuRows()).toEqual(['[eye] View Character Sheet', '[x] Remove from Campaign (danger)']);
    fireEvent.mouseDown(document.body);

    await rightClick("Bea's hero");
    expect(characterMenuRows()).toEqual(['[eye] View Character Sheet']);
  });
});

// The row was a box that answered a click alone.
describe('a roster character from the keyboard', () => {
  it('opens the sheet once with Enter', async () => {
    render(<CampaignRoster />);
    (await screen.findByRole('button', { name: "Ash's hero" })).focus();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByRole('dialog', { name: 'Sheet of p1-char' })).toBeInTheDocument();
    expect(h.api.getCharacter).toHaveBeenCalledTimes(1);
  });

  it.each([['the menu key', { key: 'ContextMenu' }], ['Shift+F10', { key: 'F10', shiftKey: true }]])('opens the menu with %s, with the keyboard in it, and has it back on Escape', async (_what, key) => {
    render(<CampaignRoster />);
    const row = await screen.findByRole('button', { name: "Ash's hero" });
    row.focus();
    expect(fireEvent.keyDown(row, key)).toBe(false);
    expect(characterMenuRows()).toEqual(EVERY_ITEM);
    await waitFor(() => expect(screen.getByRole('button', { name: 'View Character Sheet' })).toHaveFocus());
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('button', { name: 'Roll...' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(openCharacterMenu()).toBeNull();
    expect(row).toHaveFocus();
  });
});

describe("what a roster character's menu items do", () => {
  async function choose(label: string) {
    render(<CampaignRoster />);
    await rightClick("Ash's hero");
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: label })); });
    return openCharacterMenu() === null;
  }

  it('View Character Sheet opens the sheet and closes the menu', async () => {
    expect(await choose('View Character Sheet')).toBe(true);
    expect(await screen.findByRole('dialog', { name: 'Sheet of p1-char' })).toBeInTheDocument();
  });

  it('Roll... opens the roll picker at the menu’s point and closes the menu', async () => {
    expect(await choose('Roll...')).toBe(true);
    expect(screen.getByTestId('character-rolls')).toHaveTextContent('p1-char at 40, 60');
  });

  it('Roll... sends a roll the picker marks secret as a secret roll, and any other to the table', async () => {
    h.rollDice.mockReset().mockResolvedValue({ ok: true, id: 'r1' });
    expect(await choose('Roll...')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Picked secret roll' }));
    fireEvent.click(screen.getByRole('button', { name: 'Picked roll' }));
    expect(h.rollDice.mock.calls).toEqual([
      [{ expression: '1d100', purpose: 'Secret - target: 12', characterName: 'Ash', secret: true }],
      [{ expression: '1d100', purpose: 'Grit - target: 41', characterName: 'Ash' }],
    ]);
  });

  it.each([
    ['says its result while the Dice log is off the screen', false, [['Grit - target: 41: 17', 'info', 4000]]],
    ['says nothing while the Dice log is on the screen', true, []],
  ])('a roll from Roll... %s', async (_what, logShown, said) => {
    h.showToast.mockClear();
    h.rollDice.mockReset().mockResolvedValue({ ok: true, id: 'r1' });
    if (logShown) showDiceLog();
    expect(await choose('Roll...')).toBe(true);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Picked roll' })); });
    act(() => { h.heard.get('dice.rolled')?.(rolledEvent('r1', 17)); });
    expect(h.showToast.mock.calls).toEqual(said);
  });

  it('Roll... tells the picker whether the reader is the GM', async () => {
    expect(await choose('Roll...')).toBe(true);
    expect(screen.getByTestId('character-rolls')).toHaveAttribute('data-reader-is-gm', 'true');
  });

  it('Edit Character Sheet opens the editor and closes the menu', async () => {
    expect(await choose('Edit Character Sheet')).toBe(true);
    expect(await screen.findByRole('dialog', { name: 'Editor of p1-char' })).toBeInTheDocument();
  });

  it('Add to Map places the character near the middle of the map, on a free square, and closes the menu', async () => {
    expect(await choose('Add to Map')).toBe(true);
    expect(h.api.addToken).toHaveBeenCalledWith('c1', 'map-1', expect.objectContaining({ characterId: 'p1-char', position: { x: 10, y: 10 }, autoPlace: true }));
  });

  it('Add to Map sends the nearest free hex to the middle of the view on a map of hexes', async () => {
    h.currentMap = { id: 'map-1', width: 20, height: 20, gridType: 'hex-rows' };
    // The tenth row of hexes from the top, and the token on its tenth hex.
    publishViewCentre('map-1', { x: 10, y: 11.7 });
    useGameStore.getState().setTokens([{ id: 'heron', name: 'Heron', position: { x: 9.5, y: 11.129 }, size: { width: 1, height: 1 } } as Token], 'map-1');
    expect(await choose('Add to Map')).toBe(true);
    forgetViewCentre('map-1');
    const [, , request] = h.api.addToken.mock.calls[0];
    expect(request).toMatchObject({ characterId: 'p1-char', autoPlace: true });
    // The point is a little over that hex's middle: of the two above it, as near, the one on the left.
    expect(request.position).toEqual({ x: 9, y: 11.994 });
  });

  it('Remove from Campaign asks first and closes the menu', async () => {
    expect(await choose('Remove from Campaign')).toBe(true);
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();
    expect(h.api.assignCharacterToCampaign).not.toHaveBeenCalled();
  });
});

describe("a roster character's menu on the compact layout", () => {
  it('is an action sheet named by the character, with the same items', async () => {
    render(<LayoutProvider compact><CampaignRoster /></LayoutProvider>);
    await rightClick("Ash's hero");

    const sheet = screen.getByRole('dialog', { name: "Ash's hero" });
    expect(within(sheet).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'View Character Sheet', 'Roll...', 'Edit Character Sheet', 'Add to Map', 'Remove from Campaign', 'Cancel',
    ]);
    expect(openCharacterMenu()).toBeNull();
  });
});

// Temporary HP...: for whoever may change the character's hit points, in a
// system whose rules have temporary hit points (utils/temporaryHp); the rule
// for a second grant is the dialog's (TemporaryHpDialog.test.tsx).
describe('Temporary HP... on a roster character', () => {
  const inSystem = (gameSystem: string, temp = 0): RosterMember[] => [
    member('dm', 'Mara', CampaignRole.GM),
    ...[member('p1', 'Ash', CampaignRole.PLAYER), member('p2', 'Bea', CampaignRole.PLAYER)].map((m) => ({
      ...m, characters: m.characters.map((c) => ({ ...c, gameSystem, hp: { current: 7, max: 10, temp } })),
    })) as RosterMember[],
  ];
  const TEMPORARY_HP = '[shield-plus] Temporary HP...';

  beforeEach(() => { h.emitCharacterTemporaryHp.mockReset(); });

  it("follows Roll... for the GM and for the character's owner", async () => {
    h.api.getCampaignCharacters.mockResolvedValue({ roster: inSystem('FIFTH_EDITION') });
    render(<CampaignRoster />);
    await rightClick("Ash's hero");
    expect(characterMenuRows().slice(0, 3)).toEqual(['[eye] View Character Sheet', '[dices] Roll...', TEMPORARY_HP]);
  });

  it("is not offered on another player's character, nor in Horror d100", async () => {
    h.seat = { role: 'PLAYER', userId: 'p1' };
    h.api.getCampaignCharacters.mockResolvedValue({ roster: inSystem('FANTASY_D20') });
    const { unmount } = render(<CampaignRoster />);
    await rightClick("Ash's hero");
    expect(characterMenuRows()).toContain(TEMPORARY_HP);
    fireEvent.keyDown(document, { key: 'Escape' });
    await rightClick("Bea's hero");
    expect(characterMenuRows()).not.toContain(TEMPORARY_HP);
    unmount();

    h.api.getCampaignCharacters.mockResolvedValue({ roster: inSystem('HORROR_D100') });
    render(<CampaignRoster />);
    await rightClick("Ash's hero");
    expect(characterMenuRows()).not.toContain(TEMPORARY_HP);
  });

  it('grants them over the socket, asking first when the character has some', async () => {
    h.api.getCampaignCharacters.mockResolvedValue({ roster: inSystem('FIFTH_EDITION', 3) });
    render(<CampaignRoster />);
    await rightClick("Ash's hero");
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Temporary HP/ })); });
    fireEvent.change(screen.getByLabelText("Temporary hit points for Ash's hero"), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Grant' }));
    expect(h.emitCharacterTemporaryHp).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Take 8' }));

    expect(h.emitCharacterTemporaryHp).toHaveBeenCalledWith({ characterId: 'p1-char', temporary: 8 });
  });
});
