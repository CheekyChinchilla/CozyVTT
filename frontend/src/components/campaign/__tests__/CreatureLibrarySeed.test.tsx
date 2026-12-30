/**
 * Importing the SRD creatures is offered to administrators only.
 *
 * The import fills the library every campaign on the server shares, so the
 * server now lets only an administrator run it. A GM who is not one is told
 * to ask one, instead of being offered a button the server refuses, and a
 * refused or failed import shows the server's reason.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { waitForDialogFocus } from '@/test/dialogFocus';
import userEvent from '@testing-library/user-event';
import CreatureLibrary from '../CreatureLibrary';

vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign: { id: 'campaign-1', gameSystem: null }, currentMap: null, viewedMap: null }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/components/assets/AssetPicker', () => ({ default: () => null }));

const api = vi.hoisted(() => ({
  listCreatures: vi.fn(),
  getSeedStatus: vi.fn(),
  listCreatureFavorites: vi.fn(),
  seedSrdCreatures: vi.fn(),
}));
vi.mock('@/services/api', () => ({ api, default: api }));

beforeEach(() => {
  vi.clearAllMocks();
  api.listCreatures.mockResolvedValue({ creatures: [], total: 0 });
  api.listCreatureFavorites.mockResolvedValue({ favoriteIds: [], creatures: [] });
});

describe('the SRD import in an empty library', () => {
  it('tells a GM who is not an administrator to ask one, with no button', async () => {
    api.getSeedStatus.mockResolvedValue({ srdCount: 0, customCount: 0, seedInProgress: false, canSeed: false });
    render(<CreatureLibrary isOpen onClose={() => {}} />);

    expect(await screen.findByText(/Ask an administrator to import them/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Import 5E SRD Creatures' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Import 5E SRD$/ })).not.toBeInTheDocument();
  });

  it('offers an administrator the import, and shows the server\'s reason when it fails', async () => {
    api.getSeedStatus.mockResolvedValue({ srdCount: 0, customCount: 0, seedInProgress: false, canSeed: true });
    api.seedSrdCreatures.mockRejectedValue({
      response: { status: 502, data: { error: 'Bad Gateway', message: 'api.open5e.com did not answer within 15 seconds.' } },
    });
    render(<CreatureLibrary isOpen onClose={() => {}} />);

    await userEvent.click(await screen.findByRole('button', { name: 'Import 5E SRD Creatures' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('api.open5e.com did not answer within 15 seconds.');
  });

  it('says what was imported in a place that is on the page already', async () => {
    api.getSeedStatus.mockResolvedValue({ srdCount: 0, customCount: 0, seedInProgress: false, canSeed: true });
    api.seedSrdCreatures.mockResolvedValue({ created: 3, updated: 0, skipped: 1, alreadyExisted: 1 });
    render(<CreatureLibrary isOpen onClose={() => {}} />);
    const button = await screen.findByRole('button', { name: 'Import 5E SRD Creatures' });
    // On the page before it says anything, which a screen reader needs to read it.
    const places = screen.getAllByRole('status');

    await userEvent.click(button);

    const said = 'Seeded 3 SRD creatures (1 already existed).';
    await screen.findByText(said);
    const holding = places.filter((at) => at.textContent === said);
    expect(holding).toHaveLength(1);
    // Empty, it takes no room under the buttons.
    expect(holding[0]).toHaveClass('empty:no-room');
  });

  it('keeps the server\'s reason on screen when the list reloads after it', async () => {
    // Every list load clears the list's error box, so a failed import's reason
    // has a box of its own: a search typed afterwards reloads the list and
    // must not take the reason away.
    api.getSeedStatus.mockResolvedValue({ srdCount: 0, customCount: 0, seedInProgress: false, canSeed: true });
    api.seedSrdCreatures.mockRejectedValue({
      response: { status: 502, data: { error: 'Bad Gateway', message: 'api.open5e.com did not answer within 15 seconds.' } },
    });
    render(<CreatureLibrary isOpen onClose={() => {}} />);
    await waitForDialogFocus();

    await userEvent.click(await screen.findByRole('button', { name: 'Import 5E SRD Creatures' }));
    expect(await screen.findByText('api.open5e.com did not answer within 15 seconds.')).toBeInTheDocument();

    const loadsBefore = api.listCreatures.mock.calls.length;
    await userEvent.type(screen.getByPlaceholderText('Search creatures...'), 'gob');
    await waitFor(() => expect(api.listCreatures.mock.calls.length).toBeGreaterThan(loadsBefore), { timeout: 2000 });
    expect(screen.getByText('api.open5e.com did not answer within 15 seconds.')).toBeInTheDocument();
  });
});

describe('the SRD import, wherever the library names it', () => {
  it('names the creatures as 5E\'s to an administrator, in the header and in the empty list', async () => {
    api.getSeedStatus.mockResolvedValue({ srdCount: 0, customCount: 0, seedInProgress: false, canSeed: true });
    render(<CreatureLibrary isOpen onClose={() => {}} />);

    expect(await screen.findByRole('button', { name: 'Import 5E SRD' })).toBeInTheDocument();
    expect(screen.getByText('Import ~320 5E SRD creatures with full stat blocks, for every campaign on this server.')).toBeInTheDocument();
  });

  it('names them as 5E\'s to a GM who cannot import them', async () => {
    api.getSeedStatus.mockResolvedValue({ srdCount: 0, customCount: 0, seedInProgress: false, canSeed: false });
    render(<CreatureLibrary isOpen onClose={() => {}} />);

    expect(await screen.findByText(/^The ~320 5E SRD creatures have not been imported on this server\./)).toBeInTheDocument();
  });
});

describe('loading the library', () => {
  it('loads the list once when it opens', async () => {
    // The search box's 300 ms wait used to fire once on opening too, so the
    // list loaded twice and the panel was rebuilt under the user's pointer.
    api.getSeedStatus.mockResolvedValue({ srdCount: 0, customCount: 0, seedInProgress: false, canSeed: true });
    render(<CreatureLibrary isOpen onClose={() => {}} />);

    await screen.findByRole('button', { name: 'Import 5E SRD Creatures' });
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(api.listCreatures).toHaveBeenCalledTimes(1);
  });

  it('loads it again with the search once typing stops', async () => {
    api.getSeedStatus.mockResolvedValue({ srdCount: 0, customCount: 0, seedInProgress: false, canSeed: false });
    render(<CreatureLibrary isOpen onClose={() => {}} />);
    await waitForDialogFocus();
    await waitFor(() => expect(api.listCreatures).toHaveBeenCalledTimes(1));

    await userEvent.type(screen.getByPlaceholderText('Search creatures...'), 'gob');
    await waitFor(() => expect(api.listCreatures).toHaveBeenLastCalledWith('campaign-1', expect.objectContaining({ search: 'gob' })), { timeout: 2000 });
  });
});

describe('the Creature Library as a dialog', () => {
  it('opens from the left, is announced by name, and Escape and its Close button close it', async () => {
    const onClose = vi.fn();
    render(<CreatureLibrary isOpen onClose={onClose} />);
    const dialog = screen.getByRole('dialog', { name: 'Creature Library' });
    expect(dialog.className).toMatch(/\bleft-0\b/);
    await waitFor(() => expect(api.listCreatures).toHaveBeenCalled());

    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

// Neither failure was said: the favourites, or the offer to import, were
// missing from the library.
describe('what stands around the list, when it cannot be loaded', () => {
  it.each([
    ['listCreatureFavorites', 'Your favorites could not be loaded.'],
    ['getSeedStatus', 'Whether the SRD creatures are imported could not be read.'],
  ] as const)('says so of %s, and takes it back once asked again', async (method, words) => {
    api.getSeedStatus.mockResolvedValue({ srdCount: 0, customCount: 0, seedInProgress: false, canSeed: true });
    api[method].mockRejectedValueOnce(new Error('no answer'));
    render(<CreatureLibrary isOpen onClose={() => {}} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(words);
    fireEvent.click(screen.getByRole('button', { name: /^Try again/ }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(await screen.findByRole('button', { name: 'Import 5E SRD Creatures' })).toBeInTheDocument();
  });
});
