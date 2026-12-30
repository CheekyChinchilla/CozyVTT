/**
 * A token template of a creature of an installed game system package, in a
 * campaign on that package: placed with its values on the token, and its
 * stat block edited in the package's own editor and saved with them, and
 * with the definition it was drawn with. A save the server refuses because
 * an update replaced that definition reads the template again and lists
 * what the GM had changed. One placed from a list read before an update is
 * refused the same way, and the list is read again so it can be placed as
 * the update left it.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { waitForDialogFocus } from '@/test/dialogFocus';
import { TokenType, TokenDisposition, type NpcStatBlock, type TokenTemplate } from '@/types';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const campaign = vi.hoisted(() => ({ id: 'campaign-1', gameSystem: 'brine-and-bellows' as string | null }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign, currentMap: null, viewedMap: { id: 'map-1', width: 20, height: 20 } }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
const refetchGameSystems = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }), refetchGameSystems }));

const api = vi.hoisted(() => ({
  listTokenTemplates: vi.fn(),
  listCampaigns: vi.fn(),
  addToken: vi.fn(),
  updateTokenTemplate: vi.fn(),
  getTokenTemplate: vi.fn(),
  storedAssetSrc: (s: string) => s,
}));
vi.mock('@/services/api', () => ({ api, default: api }));

import TokenTemplateLibrary from '../TokenTemplateLibrary';
import { LIST_REFRESHED, STAT_BLOCK_RELOADED } from '../npc-stat-blocks/statBlockReload';
import { statBlockFingerprint } from '@/utils/rules/statBlockFingerprint';

const eelBlock: NpcStatBlock = {
  gameSystem: EXAMPLE_ID, ac: 0, speed: '', hpMax: 11,
  abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
  values: { grit: 60, knack: 40, nerve: 50 },
};

const eel: TokenTemplate = {
  id: 'template-1', name: 'Harbour Eel', imageUrl: null, type: TokenType.NPC, disposition: TokenDisposition.HOSTILE,
  displayMode: 'pog', size: { width: 1, height: 1 }, notes: null, hp: { current: 11, max: 11, temp: 0 },
  showHpBar: true, statBlock: eelBlock, sightRadius: null, campaignId: 'campaign-1', createdById: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};

/** The checksum the list names the example by once an update replaced it, and the list and definition the page then holds. */
const UPDATED_CHECKSUM = 'b'.repeat(64);
function updatedVersionListed(): void {
  holdListedSystems([exampleRow({ checksum: UPDATED_CHECKSUM })]);
  holdDefinition(EXAMPLE_ID, UPDATED_CHECKSUM, examplePackage());
}

beforeEach(() => {
  vi.clearAllMocks();
  clearInstalledSystems();
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
  api.listCampaigns.mockResolvedValue({ campaigns: [] });
  api.listTokenTemplates.mockResolvedValue({ templates: [eel], total: 1, limit: 100, offset: 0 });
  api.addToken.mockImplementation(async (_c: string, _m: string, data: object) => ({ message: 'ok', token: { id: 'token-1', ...data } }));
  api.updateTokenTemplate.mockImplementation(async (_c: string, id: string, data: object) => ({ ...eel, id, ...data }));
  refetchGameSystems.mockResolvedValue(undefined);
});
// Unmounted first: a stat block still drawn would ask for the definition the store no longer holds.
afterEach(() => {
  cleanup();
  clearInstalledSystems();
});

async function expand() {
  render(<TokenTemplateLibrary isOpen onClose={() => {}} />);
  await waitForDialogFocus();
  await userEvent.click(await screen.findByText('Harbour Eel'));
}

describe('a package creature\'s token template', () => {
  it('is placed with its stat block\'s label and values on the token', async () => {
    await expand();
    await userEvent.click(screen.getByRole('button', { name: 'Place on Map: Harbour Eel' }));
    await waitFor(() => expect(api.addToken).toHaveBeenCalled());
    const sent = api.addToken.mock.calls[0][2] as { statBlock: NpcStatBlock };
    expect(sent.statBlock).toEqual(eelBlock);
  });

  // Held since before there was a limit on a size, which the server takes for no new token.
  it('is placed as large as a token may be where it is larger, which is said', async () => {
    api.listTokenTemplates.mockResolvedValue({ templates: [{ ...eel, size: { width: 3, height: 14 } }], total: 1, limit: 100, offset: 0 });
    await expand();
    await userEvent.click(screen.getByRole('button', { name: 'Place on Map: Harbour Eel' }));
    expect(await screen.findByText('The token is 3×10. Each side of a token is a whole number, 10 at most.')).toBeInTheDocument();
    expect(api.addToken.mock.calls[0][2]).toMatchObject({ size: { width: 3, height: 10 } });
  });

  it('is edited in the package\'s own editor and saved with the values changed', async () => {
    await expand();
    await userEvent.click(screen.getByTitle('Edit template'));
    await userEvent.click(screen.getByRole('button', { name: /Stat Block/ }));
    expect(screen.getByRole('region', { name: 'Makings' })).toBeTruthy();
    expect(screen.queryByRole('spinbutton', { name: 'STR' })).toBeNull();
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Grit' }), { target: { value: '70' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(api.updateTokenTemplate).toHaveBeenCalled());
    const sent = api.updateTokenTemplate.mock.calls[0][2] as { statBlock: NpcStatBlock };
    expect(sent.statBlock).toMatchObject({ gameSystem: EXAMPLE_ID, values: { grit: 70, knack: 40, nerve: 50 } });
    expect(api.updateTokenTemplate.mock.calls[0][3]).toEqual({ systemChecksum: EXAMPLE_CHECKSUM, drawnFrom: statBlockFingerprint(eelBlock) });
  });

  it('is read again when an update replaced the definition it was drawn with, and what was changed is listed', async () => {
    const asUpdated: NpcStatBlock = { ...eelBlock, values: { grit: 60, knack: 40 }, notes: 'Nerve: 50' };
    api.updateTokenTemplate.mockRejectedValueOnce({ response: { status: 409, data: { error: 'Conflict', code: 'GAME_SYSTEM_CHANGED', message: 'The game system was updated.' } } });
    api.getTokenTemplate.mockResolvedValue({ ...eel, statBlock: asUpdated });
    refetchGameSystems.mockImplementation(async () => { updatedVersionListed(); });
    await expand();
    await userEvent.click(screen.getByTitle('Edit template'));
    await userEvent.click(screen.getByRole('button', { name: /Stat Block/ }));
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Grit' }), { target: { value: '70' } });
    // On the page before it says anything, which a screen reader needs to read it.
    const places = screen.getAllByRole('status');
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(await screen.findByText(STAT_BLOCK_RELOADED)).toBeTruthy();
    expect(places.filter((at) => at.textContent?.startsWith(STAT_BLOCK_RELOADED))).toHaveLength(1);
    expect(screen.getByRole('list', { name: 'Your unsaved changes' }).textContent).toBe('Grit: 70');
    expect(api.getTokenTemplate).toHaveBeenCalledWith('campaign-1', 'template-1');
    expect(refetchGameSystems).toHaveBeenCalledWith(expect.anything(), EXAMPLE_ID);
    await waitFor(() => expect(screen.getByRole('spinbutton', { name: 'Grit' })).toHaveProperty('value', '60'));
    // The creature's own notes; the template's are a box of the same name under it.
    expect(within(screen.getByRole('group', { name: 'Stat Block' })).getByRole('textbox', { name: 'Notes' })).toHaveProperty('value', 'Nerve: 50');

    // Saved again, it is the stat block as stored now.
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Grit' }), { target: { value: '71' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(api.updateTokenTemplate).toHaveBeenCalledTimes(2));
    expect(api.updateTokenTemplate.mock.calls[1][2]).toMatchObject({ statBlock: { gameSystem: EXAMPLE_ID, notes: 'Nerve: 50', values: { grit: 71, knack: 40 } } });
    // Named by the version the list gave when the stat block was read again.
    expect(api.updateTokenTemplate.mock.calls[1][3]).toEqual({ systemChecksum: UPDATED_CHECKSUM, drawnFrom: statBlockFingerprint(asUpdated) });
  });

  it('is placed naming the definition the list was read with, until the list is read again after an update the page was told of', async () => {
    let readAgain: (value: unknown) => void = () => {};
    api.listTokenTemplates
      .mockResolvedValueOnce({ templates: [eel], total: 1, limit: 100, offset: 0 })
      .mockImplementationOnce(() => new Promise((resolve) => { readAgain = resolve; }));
    await expand();
    act(() => updatedVersionListed());
    await waitFor(() => expect(api.listTokenTemplates).toHaveBeenCalledTimes(2));
    await userEvent.click(screen.getByRole('button', { name: 'Place on Map: Harbour Eel' }));
    await waitFor(() => expect(api.addToken).toHaveBeenCalledTimes(1));
    expect(api.addToken.mock.calls[0][2]).toMatchObject({ statBlock: eelBlock, systemChecksum: EXAMPLE_CHECKSUM });

    const asUpdated: NpcStatBlock = { ...eelBlock, values: { grit: 60, knack: 40 }, notes: 'Nerve: 50' };
    await act(async () => readAgain({ templates: [{ ...eel, statBlock: asUpdated }], total: 1, limit: 100, offset: 0 }));
    await userEvent.click(screen.getByRole('button', { name: 'Place on Map: Harbour Eel' }));
    await waitFor(() => expect(api.addToken).toHaveBeenCalledTimes(2));
    expect(api.addToken.mock.calls[1][2]).toMatchObject({ statBlock: asUpdated, systemChecksum: UPDATED_CHECKSUM });
  });

  it('placed from a list read before an update, reads the list and the game systems again, says so, and is placed as the update left it', async () => {
    const asUpdated: NpcStatBlock = { ...eelBlock, values: { grit: 60, knack: 40 }, notes: 'Nerve: 50' };
    api.addToken.mockRejectedValueOnce({ response: { status: 409, data: { error: 'Conflict', code: 'GAME_SYSTEM_CHANGED', message: 'This game system was updated while your change was being saved. Nothing was saved. Try again.' } } });
    api.listTokenTemplates
      .mockResolvedValueOnce({ templates: [eel], total: 1, limit: 100, offset: 0 })
      .mockResolvedValue({ templates: [{ ...eel, statBlock: asUpdated }], total: 1, limit: 100, offset: 0 });
    // The page reads the game systems again, and holds the new version.
    refetchGameSystems.mockImplementation(async () => { updatedVersionListed(); });
    await expand();
    await userEvent.click(screen.getByRole('button', { name: 'Place on Map: Harbour Eel' }));

    expect(await screen.findByText(LIST_REFRESHED)).toBeTruthy();
    expect(api.addToken.mock.calls[0][2]).toMatchObject({ systemChecksum: EXAMPLE_CHECKSUM });
    expect(api.listTokenTemplates.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(refetchGameSystems).toHaveBeenCalledWith(expect.anything(), EXAMPLE_ID);
    expect(screen.queryByText(/Nothing was saved/)).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Place on Map: Harbour Eel' }));
    await waitFor(() => expect(api.addToken).toHaveBeenCalledTimes(2));
    expect((api.addToken.mock.calls[1][2] as { statBlock: NpcStatBlock }).statBlock).toEqual(asUpdated);
    expect(api.addToken.mock.calls[1][2]).toMatchObject({ systemChecksum: UPDATED_CHECKSUM });
  });
});
