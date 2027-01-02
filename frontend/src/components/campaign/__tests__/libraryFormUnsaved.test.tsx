/**
 * The Creature Library's and Token Templates' forms ask before what was typed
 * is thrown away.
 *
 * Every way out used to drop a half-filled form at once: Cancel, its X, Back
 * to the list, the panel's Close, Escape and backdrop, Edit on another row and
 * the button for a new one. Each now asks once something has changed, as the
 * character sheet's editor and a document do. A form left as it opened closes
 * straight away, and a save never asks.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CreatureTemplate, TokenTemplate } from '@/types';
import { TokenType, TokenDisposition } from '@/types';
import { waitForDialogFocus } from '@/test/dialogFocus';
import { goBack, historySettles, onAPageWithOneBefore, reloadAsks } from '@/test/leavingAPage';
import { LayoutProvider } from '@/contexts/LayoutContext';
import { COMPACT_LAYOUT_QUERY } from '@/constants/layout';
import CreatureLibrary from '../CreatureLibrary';
import TokenTemplateLibrary from '../TokenTemplateLibrary';

vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign: { id: 'campaign-1', gameSystem: null }, currentMap: null, viewedMap: null }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));
vi.mock('@/components/assets/AssetPicker', () => ({ default: () => null }));

const api = vi.hoisted(() => ({
  listCreatures: vi.fn(),
  getSeedStatus: vi.fn(),
  listCreatureFavorites: vi.fn(),
  createCreature: vi.fn(),
  listTokenTemplates: vi.fn(),
  createTokenTemplate: vi.fn(),
  listCampaigns: vi.fn(),
  storedAssetSrc: (s: string) => s,
}));
vi.mock('@/services/api', () => ({ api, default: api }));

const statBlock = { ac: 12, speed: '30 ft.', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } };

const creature = (id: string, name: string): CreatureTemplate => ({
  id, name, gameSystem: null, source: 'custom', challengeRating: '1', creatureType: null, alignment: null, imageUrl: null, statBlock,
  size: { width: 1, height: 1 }, disposition: TokenDisposition.HOSTILE, displayMode: 'pog', campaignId: 'campaign-1', createdById: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
});

const template = (id: string, name: string): TokenTemplate => ({
  id, name, imageUrl: null, type: TokenType.NPC, disposition: TokenDisposition.NEUTRAL,
  displayMode: 'pog', size: { width: 1, height: 1 }, notes: null, hp: null,
  showHpBar: false, statBlock: null, sightRadius: null, campaignId: 'campaign-1', createdById: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
});

const LIBRARIES = [
  {
    library: 'the Creature Library', Library: CreatureLibrary, create: 'Create Custom', heading: 'Create Custom Creature',
    nameHint: 'e.g. Hobgoblin', editTitle: 'Edit creature', editHeading: 'Edit Creature', save: 'Create Creature', saved: api.createCreature,
    changeDisplay: () => userEvent.click(screen.getByRole('button', { name: 'Full Art' })),
  },
  {
    library: 'Token Templates', Library: TokenTemplateLibrary, create: 'New Template', heading: 'New Token Template',
    nameHint: 'e.g. Treasure Chest', editTitle: 'Edit template', editHeading: 'Edit Template', save: 'Create Template', saved: api.createTokenTemplate,
    changeDisplay: () => userEvent.selectOptions(screen.getByRole('combobox', { name: 'Display Mode' }), 'full-art'),
  },
];

function screenIs(kind: 'narrow' | 'wide') {
  vi.stubGlobal('matchMedia', (query: string): MediaQueryList => ({
    matches: kind === 'narrow' && query === COMPACT_LAYOUT_QUERY,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  screenIs('wide');
  api.listCreatures.mockResolvedValue({ creatures: [creature('c1', 'Boss Bat'), creature('c2', 'Cave Eel')], total: 2 });
  api.getSeedStatus.mockResolvedValue({ srdCount: 1 });
  api.listCreatureFavorites.mockResolvedValue({ favoriteIds: [], creatures: [] });
  api.createCreature.mockResolvedValue(creature('c3', 'Mud Toad'));
  api.listTokenTemplates.mockResolvedValue({ templates: [template('t1', 'Boss Bat'), template('t2', 'Cave Eel')], total: 2, limit: 100, offset: 0 });
  api.createTokenTemplate.mockResolvedValue(template('t3', 'Mud Toad'));
  api.listCampaigns.mockResolvedValue({ campaigns: [] });
});

afterEach(async () => {
  cleanup();
  await act(historySettles);
  vi.unstubAllGlobals();
});

const question = () => screen.queryByRole('dialog', { name: 'Discard your changes?' });
const answer = (name: string) =>
  userEvent.click(within(screen.getByRole('dialog', { name: 'Discard your changes?' })).getByRole('button', { name }));

describe.each(LIBRARIES)('$library, with something typed', ({ Library, create, heading, nameHint, editTitle, editHeading, save, saved, changeDisplay }) => {
  const onClose = vi.fn();
  const nameBox = () => screen.getByPlaceholderText(nameHint);
  const form = (name: string) => screen.queryByRole('heading', { name });

  async function open(compact = false) {
    onClose.mockClear();
    render(<LayoutProvider compact={compact}><Library isOpen onClose={onClose} /></LayoutProvider>);
    await waitForDialogFocus();
    await screen.findByText('Boss Bat');
  }
  async function openCreate(typed = 'Mud Toad', compact = false) {
    await open(compact);
    await userEvent.click(screen.getByRole('button', { name: create }));
    if (typed) await userEvent.type(nameBox(), typed);
  }
  async function openEdit(row: string) {
    await userEvent.click(screen.getByText(row));
    await userEvent.click(screen.getByTitle(editTitle));
  }

  it.each(['Cancel', 'Close form'])('asks on %s, keeps the form on Keep editing and closes it on Discard', async (way) => {
    await openCreate();
    await userEvent.click(screen.getByRole('button', { name: way }));
    expect(question()).toBeVisible();
    await answer('Keep editing');
    await waitFor(() => expect(question()).toBeNull());
    expect(nameBox()).toHaveValue('Mud Toad');

    await userEvent.click(screen.getByRole('button', { name: way }));
    await answer('Discard');
    expect(form(heading)).toBeNull();
    await waitFor(() => expect(question()).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
  });

  it('asks on Back to the list, and Discard gives focus back to the button that opened the form', async () => {
    screenIs('narrow');
    await openCreate();
    await userEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
    await answer('Discard');
    expect(form(heading)).toBeNull();
    await waitFor(() => expect(question()).toBeNull());
    expect(screen.getByRole('button', { name: create })).toHaveFocus();
  });

  it.each([
    ['its Close', () => userEvent.click(screen.getByRole('button', { name: 'Close' }))],
    ['Escape', () => userEvent.keyboard('{Escape}')],
    ['its backdrop', () => userEvent.click(screen.getByTestId('slide-over-backdrop'))],
  ])('asks as the panel is closed by %s', async (_way, close) => {
    await openCreate();
    await close();
    expect(question()).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
    await answer('Discard');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('asks as the page is left by the browser\'s Back, and before a reload', async () => {
    onAPageWithOneBefore('/campaign/1');
    await openCreate('');
    expect(reloadAsks()).toBe(false);
    await userEvent.type(nameBox(), 'Mud Toad');
    expect(reloadAsks()).toBe(true);

    await act(goBack);
    expect(question()).toBeVisible();
    await answer('Keep editing');
    await waitFor(() => expect(question()).toBeNull());
    expect(nameBox()).toHaveValue('Mud Toad');
    expect(window.location.pathname).toBe('/campaign/1');

    await act(goBack);
    await answer('Discard');
    await waitFor(() => expect(window.location.pathname).toBe('/before'));
  });

  it('asks on a phone\'s Back as the panel would close', async () => {
    screenIs('narrow');
    onAPageWithOneBefore('/campaign/1');
    await openCreate('Mud Toad', true);
    await act(goBack);
    expect(question()).toBeVisible();
    expect(onClose).not.toHaveBeenCalled();
    await answer('Discard');
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(window.location.pathname).toBe('/campaign/1');
  });

  it('asks before Edit on another row takes the form over', async () => {
    await openCreate();
    await openEdit('Boss Bat');
    expect(question()).toBeVisible();
    expect(nameBox()).toHaveValue('Mud Toad');
    await answer('Discard');
    expect(form(editHeading)).toBeVisible();
    expect(nameBox()).toHaveValue('Boss Bat');
  });

  it('asks before the button for a new one empties an edit', async () => {
    await open();
    await openEdit('Boss Bat');
    await userEvent.type(nameBox(), ' King');
    await userEvent.click(screen.getByRole('button', { name: create }));
    await answer('Discard');
    expect(form(heading)).toBeVisible();
    expect(nameBox()).toHaveValue('');
  });

  it('asks about a box that is not the name', async () => {
    await open();
    await openEdit('Boss Bat');
    await changeDisplay();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(question()).toBeVisible();
  });

  it('closes a form left as it opened, or put back as it was, without asking', async () => {
    await openCreate('');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(question()).toBeNull();
    expect(form(heading)).toBeNull();

    await openEdit('Boss Bat');
    await userEvent.type(nameBox(), 's{Backspace}');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(question()).toBeNull();
    expect(form(editHeading)).toBeNull();
  });

  it('does not ask as a save closes the form, nor of the next form', async () => {
    await openCreate();
    await userEvent.click(screen.getByRole('button', { name: save }));
    await waitFor(() => expect(form(heading)).toBeNull());
    expect(saved).toHaveBeenCalledTimes(1);
    expect(question()).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: create }));
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(question()).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('takes the question away when a save under way closes the form first', async () => {
    let finish = () => {};
    saved.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(creature('c3', 'Mud Toad')); }));
    await openCreate();
    await userEvent.click(screen.getByRole('button', { name: save }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(question()).toBeVisible();
    finish();
    await waitFor(() => expect(form(heading)).toBeNull());
    await waitFor(() => expect(question()).toBeNull());
  });

  // It closed that form too, with whatever was typed in it by then.
  it('leaves the form opened after it alone when a save finishes late', async () => {
    let finish = () => {};
    saved.mockImplementationOnce(() => new Promise((resolve) => { finish = () => resolve(creature('c3', 'Mud Toad')); }));
    await openCreate();
    await userEvent.click(screen.getByRole('button', { name: save }));
    await openEdit('Cave Eel');
    await answer('Discard');
    expect(form(editHeading)).toBeVisible();
    finish();
    // The one saved is listed all the same.
    expect(await screen.findByText('Mud Toad')).toBeVisible();
    expect(form(editHeading)).toBeVisible();
    expect(nameBox()).toHaveValue('Cave Eel');
  });
});

it('does not take an opened Stat Block nobody filled in for something typed', async () => {
  render(<TokenTemplateLibrary isOpen onClose={() => {}} />);
  await waitForDialogFocus();
  await userEvent.click(await screen.findByText('Boss Bat'));
  await userEvent.click(screen.getByTitle('Edit template'));
  await userEvent.click(screen.getByRole('button', { name: /^Stat Block/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(question()).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Edit Template' })).toBeNull();
});
