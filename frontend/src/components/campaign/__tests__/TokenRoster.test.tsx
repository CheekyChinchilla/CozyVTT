/**
 * The Token Roster's row actions.
 *
 * Remove deleted the token on one click, with no undo. It now asks first,
 * naming the token, and Cancel keeps it. The action strip used to be invisible
 * until the pointer was over the row, so keyboard focus landed on buttons nobody
 * could see, and a failed hide, reveal or removal went only to the console. The
 * strip now shows while a button in it has focus, and every failure is reported.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import TokenRoster from '../TokenRoster';
import { MAP_REFRESHED } from '../npc-stat-blocks/statBlockReload';
import { useGameStore } from '@/stores/gameStore';
import { NO_PLACE_TO_COPY } from '@/utils/tokenCopy';
import type { Token } from '@/types';
import { TokenLayer, TokenType } from '@/types';
import { clearInstalledSystems, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, exampleRow } from '@/test/examplePackage';

const showToast = vi.fn();
const emitMapChange = vi.fn();
const refreshCurrentMap = vi.hoisted(() => vi.fn());
const refetchGameSystems = vi.hoisted(() => vi.fn());

vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    campaign: { id: 'campaign-1', memberships: [] },
    // The table is on another map than the one on screen (the GM prepares
    // map-1), so a request naming the table's map is caught.
    currentMap: { id: 'map-table', width: 20, height: 20 },
    viewedMap: { id: 'map-1', width: 20, height: 20 },
    refreshCurrentMap,
  }),
}));
vi.mock('@/hooks/queries', async (original) => ({ ...(await original<typeof import('@/hooks/queries')>()), refetchGameSystems }));
vi.mock('@/contexts/WebSocketContext', () => ({
  useWebSocket: () => ({ socket: { emitMapChange } }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast }) }));

const api = vi.hoisted(() => ({ deleteToken: vi.fn(), updateToken: vi.fn(), addToken: vi.fn() }));
vi.mock('@/services/api', () => ({ api, default: api }));

const goblin: Token = {
  id: 'goblin', name: 'Goblin', characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 },
  layer: TokenLayer.TOKEN, visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: '', initiative: null, obscured: false,
};

beforeEach(() => {
  vi.clearAllMocks();
  api.deleteToken.mockResolvedValue({ message: 'ok' });
  api.updateToken.mockResolvedValue({ token: goblin });
  useGameStore.getState().setTokens([goblin], 'map-1');
});

describe('removing a token from the roster', () => {
  it('asks first, naming the token, and Cancel keeps it', async () => {
    render(<TokenRoster />);
    await userEvent.click(screen.getByRole('button', { name: 'Remove Goblin from map' }));

    const dialog = await screen.findByRole('dialog', { name: 'Remove token' });
    expect(dialog).toHaveTextContent('Goblin');
    expect(api.deleteToken).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.deleteToken).not.toHaveBeenCalled();
    expect(useGameStore.getState().tokens['goblin']).toBeDefined();
  });

  it('removes the token once confirmed', async () => {
    render(<TokenRoster />);
    await userEvent.click(screen.getByRole('button', { name: 'Remove Goblin from map' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Remove token' })).getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(api.deleteToken).toHaveBeenCalledWith('campaign-1', 'map-1', 'goblin'));
    await waitFor(() => expect(useGameStore.getState().tokens['goblin']).toBeUndefined());
    // The server tells the table; the page sends no map.change of its own.
    expect(emitMapChange).not.toHaveBeenCalled();
  });

  it('says so when the server refuses, and keeps the token', async () => {
    api.deleteToken.mockRejectedValue({ response: { status: 403, data: { message: 'Only the GM can remove tokens' } } });
    render(<TokenRoster />);
    await userEvent.click(screen.getByRole('button', { name: 'Remove Goblin from map' }));
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Remove token' })).getByRole('button', { name: 'Remove' }));

    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Only the GM can remove tokens', 'error'));
    expect(useGameStore.getState().tokens['goblin']).toBeDefined();
  });
});

describe('the roster row actions', () => {
  it('are shown while a button in the strip has keyboard focus, and on a screen with no hover', () => {
    render(<TokenRoster />);
    const strip = screen.getByRole('button', { name: 'Remove Goblin from map' }).parentElement;
    expect(strip).not.toBeNull();
    const classes = (strip as HTMLElement).className.split(/\s+/);
    expect(classes).toContain('group-hover:opacity-100');
    expect(classes).toContain('focus-within:opacity-100');
    expect(classes).toContain('[@media(hover:none)]:opacity-100');
  });

  // Each was 26 pixels square, five abreast beside the name: at 44 they do
  // not fit a 260-pixel panel's row, so on a touch screen the row lets them
  // go under the name, and wrap there if they must. jsdom evaluates no media
  // query, so the classes are what is checked.
  it('are big enough for a finger on a touch screen, and go under the name when the row is too narrow', () => {
    render(<TokenRoster onEditToken={() => undefined} />);
    const names = [
      'Edit Goblin', 'Hide Goblin from players', 'Obscure identity of Goblin',
      'Duplicate Goblin', 'Remove Goblin from map',
    ];
    for (const name of names) {
      expect(screen.getByRole('button', { name }).className.split(/\s+/))
        .toEqual(expect.arrayContaining(['touch-target', 'inline-flex', 'items-center', 'justify-center']));
    }
    const strip = screen.getByRole('button', { name: 'Remove Goblin from map' }).parentElement as HTMLElement;
    expect(strip.className.split(/\s+/))
      .toEqual(expect.arrayContaining(['pointer-coarse:shrink', 'pointer-coarse:flex-wrap', 'pointer-coarse:justify-end', 'pointer-coarse:ml-auto']));
    expect((strip.parentElement as HTMLElement).className.split(/\s+/)).toContain('pointer-coarse:flex-wrap');
  });

  it('report a failed hide', async () => {
    api.updateToken.mockRejectedValue({ response: { status: 400, data: { message: 'Token could not be changed' } } });
    render(<TokenRoster />);
    await userEvent.click(screen.getByRole('button', { name: 'Hide Goblin from players' }));

    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Token could not be changed', 'error'));
  });

  it('report a failed identity change', async () => {
    api.updateToken.mockRejectedValue(new Error('network'));
    render(<TokenRoster />);
    await userEvent.click(screen.getByRole('button', { name: 'Obscure identity of Goblin' }));

    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.stringMatching(/identity/i), 'error'));
  });
});

describe('duplicating a token with no place on the map', () => {
  it.each(['{"x":null,"y":1}', '{"x":"3","y":"1"}'])('adds nothing, and says to put it down first (%s)', async (position) => {
    useGameStore.getState().setTokens([{ ...goblin, position: JSON.parse(position) }], 'map-1');
    render(<TokenRoster />);
    await userEvent.click(screen.getByRole('button', { name: 'Duplicate Goblin' }));

    await waitFor(() => expect(showToast).toHaveBeenCalledWith(NO_PLACE_TO_COPY, 'warning'));
    expect(api.addToken).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Duplicate Goblin' })).toBeEnabled();
  });
});

describe('duplicating a token of a package creature', () => {
  afterEach(() => clearInstalledSystems());

  it('names the definition the page lists its package by', async () => {
    holdListedSystems([exampleRow()]);
    const eel: Token = { ...goblin, id: 'eel', name: 'Harbour eel', statBlock: { gameSystem: EXAMPLE_ID, ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, values: { grit: 60 } } };
    useGameStore.getState().setTokens([eel], 'map-1');
    api.addToken.mockResolvedValueOnce({ message: 'ok', token: { ...eel, id: 'eel-2' } });
    render(<TokenRoster />);
    await userEvent.click(screen.getByRole('button', { name: 'Duplicate Harbour eel' }));
    await waitFor(() => expect(api.addToken).toHaveBeenCalled());
    expect(api.addToken.mock.calls[0][2]).toMatchObject({ statBlock: eel.statBlock, systemChecksum: EXAMPLE_CHECKSUM });
  });

  it('names none for a token of a system CozyVTT ships', async () => {
    holdListedSystems([exampleRow()]);
    const wolf: Token = { ...goblin, id: 'wolf', name: 'Wolf', statBlock: { gameSystem: 'FIFTH_EDITION', ac: 13, speed: '40 ft.', abilities: { str: 12, dex: 15, con: 12, int: 3, wis: 12, cha: 6 } } };
    useGameStore.getState().setTokens([wolf], 'map-1');
    api.addToken.mockResolvedValueOnce({ message: 'ok', token: { ...wolf, id: 'wolf-2' } });
    render(<TokenRoster />);
    await userEvent.click(screen.getByRole('button', { name: 'Duplicate Wolf' }));
    await waitFor(() => expect(api.addToken).toHaveBeenCalled());
    expect(api.addToken.mock.calls[0][2]).not.toHaveProperty('systemChecksum');
  });
});

describe('duplicating a token whose stat block an update has written into', () => {
  it('reads the map and the game systems again, and says to duplicate it again, never the raw refusal', async () => {
    const eel: Token = { ...goblin, id: 'eel', name: 'Harbour eel', statBlock: { gameSystem: 'brine-and-bellows', ac: 0, speed: '', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, values: { grit: 60 } } };
    useGameStore.getState().setTokens([eel], 'map-1');
    api.addToken.mockRejectedValueOnce({ response: { status: 409, data: { error: 'Conflict', code: 'GAME_SYSTEM_CHANGED', message: 'This game system was updated while your change was being saved. Nothing was saved. Try again.' } } });
    render(<TokenRoster />);
    await userEvent.click(screen.getByRole('button', { name: 'Duplicate Harbour eel' }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(MAP_REFRESHED, 'warning'));
    expect(refreshCurrentMap).toHaveBeenCalled();
    expect(refetchGameSystems).toHaveBeenCalledWith(expect.anything(), 'brine-and-bellows');
    expect(showToast).toHaveBeenCalledTimes(1);
  });
});
