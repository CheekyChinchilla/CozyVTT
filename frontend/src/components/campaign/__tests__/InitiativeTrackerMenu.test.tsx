/**
 * A combatant's sheet and rolls, from the initiative tracker.
 *
 * Right-clicking a row offers what right-clicking the token on the map
 * offers about its character: View Character Sheet to any member, Roll... to
 * whoever may roll that character, and the GM a creature's Roll.... Double-
 * clicking a character's row opens its sheet. The name is a button, so the
 * menu opens from the keyboard too, and from a click or a tap on it: a
 * single click on the name used to do nothing, which left a touch screen
 * no way to the menu.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { contact } from '@/test/pointer';
import InitiativeTracker from '../InitiativeTracker';
import { LayoutProvider } from '@/contexts/LayoutContext';
import { useGameStore } from '@/stores/gameStore';
import type { CombatantEntry, DiceRolledEvent, Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';
import { characterMenuRows, openCharacterMenu } from '@/test/characterMenuRows';
import { rolledEvent } from '@/test/diceLog';
import { clearInstalledSystems, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_ID, exampleRow } from '@/test/examplePackage';

const seat = vi.hoisted(() => ({ role: 'PLAYER', gameSystem: 'FIFTH_EDITION' as string | null }));
const getCharacter = vi.hoisted(() => vi.fn());
const rollDice = vi.hoisted(() => vi.fn());
const showToast = vi.hoisted(() => vi.fn());
const heard = vi.hoisted(() => new Map<string, (roll: DiceRolledEvent) => void>());

vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    userRole: seat.role,
    currentMap: { id: 'map-1' },
    viewedMap: { id: 'map-1' },
    campaign: {
      id: 'camp-1',
      gameSystem: seat.gameSystem,
      characters: [{ id: 'char-alice', userId: 'alice' }, { id: 'char-bob', userId: 'bob' }],
      memberships: [{ userId: 'alice', role: seat.role }],
    },
  }),
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'alice', platformRole: 'USER' } }),
}));

vi.mock('@/contexts/WebSocketContext', () => ({
  useWebSocket: () => ({
    socket: { emit: vi.fn(), on: (event: string, fn: (roll: DiceRolledEvent) => void) => { heard.set(event, fn); }, off: vi.fn(), emitInitiativeRoll: vi.fn(), emitHitDiceSpend: vi.fn(), rollDice },
    isConnected: true,
  }),
}));

vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast }) }));

vi.mock('@/services/api', () => ({ api: { getCharacter } }));

vi.mock('@/components/character/CharacterSheetViewerModal', () => ({
  default: ({ character }: { character: { id: string } }) => <div role="dialog" aria-label={`Sheet of ${character.id}`} />,
}));

// The pickers say what they were given: whose rolls, and where they stand,
// and a creature's by which system's rules. The character's picker hands
// back a roll as the real one does: an ordinary one, and one marked secret.
vi.mock('@/components/campaign/CharacterRollPicker', () => ({
  default: ({ characterId, anchorX, anchorY, onRoll, readerIsGm }: {
    characterId: string; anchorX: number; anchorY: number; readerIsGm?: boolean;
    onRoll: (expression: string, purpose: string, characterName?: string, secret?: boolean) => unknown;
  }) => (
    <>
      <div data-testid="character-rolls" data-reader-is-gm={String(readerIsGm === true)}>{`${characterId} at ${anchorX}, ${anchorY}`}</div>
      <button type="button" onClick={() => onRoll('1d100', 'Grit - target: 41', 'Alice')}>Picked roll</button>
      <button type="button" onClick={() => onRoll('1d100', 'Secret - target: 12', 'Alice', true)}>Picked secret roll</button>
    </>
  ),
}));

vi.mock('@/components/campaign/NpcRollPicker', () => ({
  default: ({ token, gameSystem, anchorX, anchorY }: { token: { id: string }; gameSystem?: string | null; anchorX: number; anchorY: number }) =>
    <div data-testid="creature-rolls" data-game-system={String(gameSystem)}>{`${token.id} at ${anchorX}, ${anchorY}`}</div>,
}));

const token = (id: string, name: string, extra: Partial<Token> = {}): Token => ({
  id, name, characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, obscured: false,
  ...extra,
});

/** A combatant, naming its token's character as the server does. */
const entry = (tokenId: string, name: string, type: CombatantEntry['type'], mapId = 'map-1', characterId: string | null = null): CombatantEntry => ({
  tokenId, mapId, name, imageUrl: '', initiative: 10, hp: null, type, disposition: null, characterId,
});

beforeEach(() => {
  seat.role = 'PLAYER';
  seat.gameSystem = 'FIFTH_EDITION';
  getCharacter.mockReset();
  getCharacter.mockImplementation(async (id: string) => ({ character: { id } }));
  useGameStore.getState().setTokens([
    token('pa', 'Alice', { type: TokenType.PLAYER, characterId: 'char-alice', controlledBy: 'alice' }),
    token('pb', 'Bob', { type: TokenType.PLAYER, characterId: 'char-bob', controlledBy: 'bob' }),
    token('g', 'Goblin'),
  ]);
  useGameStore.getState().setCombatState({
    active: false, round: 0, currentTokenId: null,
    combatants: [entry('pa', 'Alice', 'player', 'map-1', 'char-alice'), entry('pb', 'Bob', 'player', 'map-1', 'char-bob'), entry('g', 'Goblin', 'npc')],
  });
});

const menuItem = (name: string) => screen.queryByRole('button', { name });

describe("a combatant's right-click menu", () => {
  it("offers a player their own character's sheet and rolls", async () => {
    render(<InitiativeTracker />);

    fireEvent.contextMenu(screen.getByText('Alice'));
    expect(menuItem('View Character Sheet')).toBeInTheDocument();
    fireEvent.click(menuItem('Roll...')!);

    expect(screen.getByTestId('character-rolls')).toHaveTextContent('char-alice');
  });

  it('sends a roll the picker marks secret as a secret roll, and any other to the table', () => {
    rollDice.mockReset().mockResolvedValue({ ok: true, id: 'r1' });
    render(<InitiativeTracker />);

    fireEvent.contextMenu(screen.getByText('Alice'));
    fireEvent.click(menuItem('Roll...')!);
    fireEvent.click(screen.getByRole('button', { name: 'Picked secret roll' }));
    fireEvent.click(screen.getByRole('button', { name: 'Picked roll' }));

    expect(rollDice.mock.calls.map(([roll]) => [roll.purpose, roll.secret])).toEqual([
      ['Secret - target: 12', true],
      ['Grit - target: 41', undefined],
    ]);
  });

  it("says a roll's result while the Dice log is off the screen", async () => {
    showToast.mockClear();
    rollDice.mockReset().mockResolvedValue({ ok: true, id: 'r1' });
    render(<InitiativeTracker />);

    fireEvent.contextMenu(screen.getByText('Alice'));
    fireEvent.click(menuItem('Roll...')!);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Picked secret roll' })); });
    act(() => { heard.get('dice.rolled')?.(rolledEvent('r1', 17, { secret: true, heardBySome: true })); });

    expect(showToast.mock.calls).toEqual([['Secret - target: 12: 17 (secret)', 'info', 4000]]);
  });

  it('tells the picker whether the reader is the GM', () => {
    const { unmount } = render(<InitiativeTracker />);
    fireEvent.contextMenu(screen.getByText('Alice'));
    fireEvent.click(menuItem('Roll...')!);
    expect(screen.getByTestId('character-rolls')).toHaveAttribute('data-reader-is-gm', 'false');
    unmount();

    seat.role = 'GM';
    render(<InitiativeTracker />);
    fireEvent.contextMenu(screen.getByText('Alice'));
    fireEvent.click(menuItem('Roll...')!);
    expect(screen.getByTestId('character-rolls')).toHaveAttribute('data-reader-is-gm', 'true');
  });

  it("opens the sheet of another player's character, with no rolls", async () => {
    render(<InitiativeTracker />);

    fireEvent.contextMenu(screen.getByText('Bob'));
    expect(menuItem('Roll...')).not.toBeInTheDocument();
    fireEvent.click(menuItem('View Character Sheet')!);

    expect(await screen.findByRole('dialog', { name: 'Sheet of char-bob' })).toBeInTheDocument();
    expect(getCharacter).toHaveBeenCalledWith('char-bob');
  });

  it("leaves a player's right-click on a creature to the browser", () => {
    render(<InitiativeTracker />);

    const unhandled = fireEvent.contextMenu(screen.getByText('Goblin'));

    expect(unhandled).toBe(true);
    expect(menuItem('Roll...')).not.toBeInTheDocument();
  });

  it("offers the GM a creature's rolls", () => {
    seat.role = 'GM';
    render(<InitiativeTracker />);

    fireEvent.contextMenu(screen.getByText('Goblin'));
    expect(menuItem('View Character Sheet')).not.toBeInTheDocument();
    fireEvent.click(menuItem('Roll...')!);

    expect(screen.getByTestId('creature-rolls')).toHaveTextContent('g');
  });

  // One with a character offers its sheet (InitiativeTrackerOtherMapSheet).
  it('offers nothing for a combatant on another map with no character', () => {
    useGameStore.getState().setCombatState({
      active: false, round: 0, currentTokenId: null,
      combatants: [entry('far', 'Carol', 'player', 'map-2')],
    });
    render(<InitiativeTracker />);

    const unhandled = fireEvent.contextMenu(screen.getByText('Carol'));

    expect(unhandled).toBe(true);
    expect(menuItem('View Character Sheet')).not.toBeInTheDocument();
  });
});

describe('double-clicking a combatant', () => {
  it("opens a character's sheet", async () => {
    render(<InitiativeTracker />);

    fireEvent.doubleClick(screen.getByText('Alice'));

    expect(await screen.findByRole('dialog', { name: 'Sheet of char-alice' })).toBeInTheDocument();
  });

  it('does nothing on a creature', () => {
    seat.role = 'GM';
    render(<InitiativeTracker />);

    fireEvent.doubleClick(screen.getByText('Goblin'));

    expect(getCharacter).not.toHaveBeenCalled();
  });

  it("leaves the GM's initiative value to its own editing", () => {
    seat.role = 'GM';
    render(<InitiativeTracker />);

    fireEvent.doubleClick(screen.getByRole('button', { name: 'Initiative for Alice: 10. Edit' }));

    expect(getCharacter).not.toHaveBeenCalled();
  });
});

describe('the menu from the keyboard', () => {
  it("opens from the combatant's name and takes the cursor", async () => {
    render(<InitiativeTracker />);

    // A keyboard press on a button is a click with no mouse button count.
    fireEvent.click(screen.getByRole('button', { name: 'Alice' }), { detail: 0 });

    await waitFor(() => expect(document.activeElement).toBe(menuItem('View Character Sheet')));
  });

  it('gives the cursor back to the name when closed with Escape', async () => {
    render(<InitiativeTracker />);
    const name = screen.getByRole('button', { name: 'Alice' });

    fireEvent.click(name, { detail: 0 });
    await waitFor(() => expect(document.activeElement).toBe(menuItem('View Character Sheet')));
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(menuItem('View Character Sheet')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(name);
  });

  // The browser's own event for the key has a point on the element, as a right-click's has.
  it.each([['the menu key', { key: 'ContextMenu' }], ['Shift+F10', { key: 'F10', shiftKey: true }]])('opens with %s and takes the cursor', async (_what, key) => {
    render(<InitiativeTracker />);
    const name = screen.getByRole('button', { name: 'Alice' });
    name.focus();

    const unhandled = fireEvent.keyDown(name, key);
    if (unhandled) fireEvent.contextMenu(name, { clientX: 40, clientY: 40 });

    await waitFor(() => expect(document.activeElement).toBe(menuItem('View Character Sheet')));
    expect(fireEvent.contextMenu(document.activeElement ?? document.body, { clientX: 40, clientY: 40 })).toBe(false);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(name).toHaveFocus();
  });
});

describe('the menu from a click on the name', () => {
  it('opens on a single click, under the name, leaving the cursor where it was', () => {
    render(<InitiativeTracker />);

    fireEvent.click(screen.getByRole('button', { name: 'Alice' }), { detail: 1 });

    expect(menuItem('View Character Sheet')).toBeInTheDocument();
    expect(document.activeElement).not.toBe(menuItem('View Character Sheet'));
  });

  it('says so in its tooltip', () => {
    render(<InitiativeTracker />);

    expect(screen.getByRole('button', { name: 'Alice' })).toHaveAttribute('title', 'Click for the sheet and rolls, or double-click to open the sheet');
  });

  it('gives way to a double-click, which closes the menu its first click opened and opens the sheet', async () => {
    render(<InitiativeTracker />);
    const name = screen.getByRole('button', { name: 'Alice' });

    fireEvent.mouseDown(name);
    fireEvent.click(name, { detail: 1 });
    expect(menuItem('View Character Sheet')).toBeInTheDocument();
    fireEvent.mouseDown(name);
    fireEvent.click(name, { detail: 2 });
    fireEvent.doubleClick(name);

    expect(await screen.findByRole('dialog', { name: 'Sheet of char-alice' })).toBeInTheDocument();
    expect(menuItem('View Character Sheet')).not.toBeInTheDocument();
  });
});

// A touch screen has no right button: a finger held on the row opens the
// same menu, item for item, for a player as for the GM.
describe('the menu from a finger held on the row', () => {
  const labels = () => [...document.querySelectorAll<HTMLElement>('div.fixed.z-50 button')].map((b) => b.textContent);

  it.each([
    ['their own character', 'Alice', ['View Character Sheet', 'Roll...']],
    ["another player's character", 'Bob', ['View Character Sheet']],
  ])("is the right-click's for a player, on %s", (_what, name, items) => {
    render(<InitiativeTracker />);
    fireEvent.contextMenu(screen.getByText(name), { clientX: 40, clientY: 40 });
    const byRightClick = labels();
    fireEvent.keyDown(document, { key: 'Escape' });
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const finger = contact('touch', 1);
      finger.down(screen.getByText(name), { clientX: 40, clientY: 40 });
      act(() => { vi.advanceTimersByTime(500); });
      finger.up(screen.getByText(name), { clientX: 40, clientY: 40 });
    } finally {
      vi.useRealTimers();
    }

    expect(byRightClick).toEqual(items);
    expect(labels()).toEqual(byRightClick);
  });
});

// The menu as each viewer is shown it, item for item, with its icons and
// looks (test/characterMenuRows.ts), so a change to how it is built shows.
describe("a combatant's menu, as each viewer is shown it", () => {
  it.each([
    ['PLAYER', 'Alice', ['[eye] View Character Sheet', '[dices] Roll...']],
    ['PLAYER', 'Bob', ['[eye] View Character Sheet']],
    ['GM', 'Alice', ['[eye] View Character Sheet', '[dices] Roll...']],
    ['GM', 'Bob', ['[eye] View Character Sheet', '[dices] Roll...']],
    ['GM', 'Goblin', ['[dices] Roll...']],
    ['SPECTATOR', 'Alice', ['[eye] View Character Sheet']],
  ])('for a %s on %s', (role, name, expected) => {
    seat.role = role;
    render(<InitiativeTracker />);
    fireEvent.contextMenu(screen.getByText(name), { clientX: 40, clientY: 60 });

    expect(characterMenuRows()).toEqual(expected);
    expect(openCharacterMenu()!.getAttribute('style')).toBe('left: 40px; top: 60px; visibility: visible;');
  });

  it.each([
    ['PLAYER', 'Goblin'],
    ['SPECTATOR', 'Goblin'],
  ])('offers a %s nothing on %s', (role, name) => {
    seat.role = role;
    render(<InitiativeTracker />);
    fireEvent.contextMenu(screen.getByText(name), { clientX: 40, clientY: 60 });

    expect(openCharacterMenu()).toBeNull();
  });

  it('offers the GM nothing on an object', () => {
    seat.role = 'GM';
    useGameStore.getState().setTokens([token('chest', 'Chest', { type: TokenType.OBJECT })]);
    useGameStore.getState().setCombatState({ active: false, round: 0, currentTokenId: null, combatants: [entry('chest', 'Chest', 'npc')] });
    render(<InitiativeTracker />);
    fireEvent.contextMenu(screen.getByText('Chest'), { clientX: 40, clientY: 60 });

    expect(openCharacterMenu()).toBeNull();
  });

  it.each([
    ['PLAYER', 'Alice', 'character-rolls', 'char-alice at 40, 60'],
    ['GM', 'Goblin', 'creature-rolls', 'g at 40, 60'],
  ])("opens a %s's Roll... picker on %s where the menu was opened", (role, name, picker, given) => {
    seat.role = role;
    render(<InitiativeTracker />);
    fireEvent.contextMenu(screen.getByText(name), { clientX: 40, clientY: 60 });
    fireEvent.click(menuItem('Roll...')!);

    expect(screen.getByTestId(picker)).toHaveTextContent(new RegExp(`^${given}$`));
  });

  // The picker is handed the campaign's system as the campaign holds it,
  // and asks the registry what its creatures roll and in which roll modes
  // (creatureRollModes.test.tsx).
  it.each([
    ['no system', null],
    ['a system CozyVTT no longer supports', 'SOMETHING_ELSE'],
    ['an installed package', EXAMPLE_ID],
  ])("gives a creature's Roll... picker the campaign's own system in a campaign with %s", (_case, gameSystem) => {
    clearInstalledSystems();
    holdListedSystems([exampleRow()]);
    seat.role = 'GM';
    seat.gameSystem = gameSystem;
    render(<InitiativeTracker />);
    fireEvent.contextMenu(screen.getByText('Goblin'), { clientX: 40, clientY: 60 });
    fireEvent.click(menuItem('Roll...')!);

    expect(screen.getByTestId('creature-rolls')).toHaveAttribute('data-game-system', String(gameSystem));
    clearInstalledSystems();
  });

  it('closes after an item, and on a press elsewhere', async () => {
    render(<InitiativeTracker />);
    fireEvent.contextMenu(screen.getByText('Alice'), { clientX: 40, clientY: 60 });
    fireEvent.click(menuItem('Roll...')!);
    expect(openCharacterMenu()).toBeNull();
    expect(screen.getByTestId('character-rolls')).toHaveTextContent('char-alice');

    fireEvent.contextMenu(screen.getByText('Alice'), { clientX: 40, clientY: 60 });
    fireEvent.mouseDown(document.body);
    expect(openCharacterMenu()).toBeNull();
  });
});

describe("a combatant's menu on the compact layout", () => {
  it('is an action sheet named by the combatant, with the same items', () => {
    render(<LayoutProvider compact><InitiativeTracker /></LayoutProvider>);
    fireEvent.contextMenu(screen.getByText('Alice'));

    const sheet = screen.getByRole('dialog', { name: 'Alice' });
    expect(within(sheet).getAllByRole('button').map((b) => b.textContent)).toEqual(['View Character Sheet', 'Roll...', 'Cancel']);
    expect(openCharacterMenu()).toBeNull();
  });
});
