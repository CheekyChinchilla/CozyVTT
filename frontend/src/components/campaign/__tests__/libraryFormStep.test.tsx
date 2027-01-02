/**
 * On a narrow or a low screen the Creature Library's and Token Templates' forms are a
 * step of their own.
 *
 * Each form opened under its list, up to 70 percent of the screen's height
 * (60 for a template), so on a phone the list above it had next to no room
 * and the form scrolled in a box of its own. Below 1,024 px, the width the
 * campaign page changes at, the form now takes the list's place: the list is
 * hidden, **Back to the list** leads back to it, focus moves to the form's
 * heading as it opens, and back to the control that opened it as it closes,
 * by Back, Cancel or a save, or to the list's own create button when that
 * control has gone. From 1,024 px up the form opens under the list as before,
 * with its own X, its border and its height cap, and focus goes back the same
 * way as it closes; in a
 * window too low for the list and the form together it is a step there too.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CreatureTemplate, TokenTemplate } from '@/types';
import { TokenType, TokenDisposition } from '@/types';
import { waitForDialogFocus } from '@/test/dialogFocus';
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
  updateCreature: vi.fn(),
  listTokenTemplates: vi.fn(),
  listCampaigns: vi.fn(),
  storedAssetSrc: (s: string) => s,
}));
vi.mock('@/services/api', () => ({ api, default: api }));

const statBlock = { ac: 12, speed: '30 ft.', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } };

const bat = {
  id: 'c1', name: 'Boss Bat', source: 'custom', challengeRating: '1', imageUrl: null, statBlock,
  size: { width: 1, height: 1 }, disposition: 'hostile', displayMode: 'pog', campaignId: 'campaign-1',
} as unknown as CreatureTemplate;

const chest: TokenTemplate = {
  id: 'template-1', name: 'Treasure Chest', imageUrl: null, type: TokenType.OBJECT, disposition: TokenDisposition.NEUTRAL,
  displayMode: 'pog', size: { width: 1, height: 1 }, notes: null, hp: null,
  showHpBar: false, statBlock: null, sightRadius: null, campaignId: 'campaign-1', createdById: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};

/** A screen of the given kind: narrow answers the compact layout's query. */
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

/** A media query list whose answer can change, telling its listeners as a browser does. */
class TurnableQuery extends EventTarget implements MediaQueryList {
  readonly media: string;
  readonly answer: () => boolean;
  onchange = null;
  constructor(media: string, answer: () => boolean) {
    super();
    this.media = media;
    this.answer = answer;
  }
  get matches() { return this.answer(); }
  addListener() {}
  removeListener() {}
}

/** A screen that starts narrow or wide and can be turned, as an iPad can or a window resized. */
function liveScreen(start: 'narrow' | 'wide') {
  let kind = start;
  const lists: TurnableQuery[] = [];
  vi.stubGlobal('matchMedia', (query: string): MediaQueryList => {
    const list = new TurnableQuery(query, () => kind === 'narrow' && query === COMPACT_LAYOUT_QUERY);
    lists.push(list);
    return list;
  });
  return (next: 'narrow' | 'wide') => {
    kind = next;
    act(() => lists.forEach((list) => list.dispatchEvent(new Event('change'))));
  };
}

/**
 * A window `height` pixels tall, in which everything in the panel but its
 * list takes `parts`. jsdom lays nothing out, so the panel and the list
 * answer from here; the returned function makes the window another height.
 */
function windowIs(height: number, parts: number) {
  let tall = height;
  vi.stubGlobal('innerHeight', tall);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(function (this: Element) {
    return this.getAttribute('role') === 'dialog' ? tall : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('overflow-y-auto') ? Math.max(0, tall - parts) : 0;
  });
  return (next: number) => {
    tall = next;
    vi.stubGlobal('innerHeight', tall);
    act(() => { window.dispatchEvent(new Event('resize')); });
  };
}

const classes = (element: Element | null) => (element?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);

/** The form's heading row, which holds its own X where it has one. */
const headingRow = (name: string) => screen.getByRole('heading', { name }).parentElement as HTMLElement;
/** The form itself: the box its heading row sits in. */
const form = (name: string) => headingRow(name).parentElement;

beforeEach(() => {
  vi.clearAllMocks();
  api.listCreatures.mockResolvedValue({ creatures: [bat], total: 1 });
  api.getSeedStatus.mockResolvedValue({ srdCount: 1 });
  api.listCreatureFavorites.mockResolvedValue({ favoriteIds: [], creatures: [] });
  api.updateCreature.mockImplementation(async (_c: string, _id: string, data: Partial<CreatureTemplate>) => ({ ...bat, ...data }));
  api.listTokenTemplates.mockResolvedValue({ templates: [chest], total: 1, limit: 100, offset: 0 });
  api.listCampaigns.mockResolvedValue({ campaigns: [] });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openCreatureLibrary() {
  render(<CreatureLibrary isOpen onClose={() => {}} />);
  await waitForDialogFocus();
  await screen.findByText('Boss Bat');
}

async function openTemplates() {
  render(<TokenTemplateLibrary isOpen onClose={() => {}} />);
  await waitForDialogFocus();
  await screen.findByText('Treasure Chest');
}

describe('the Creature Library on a narrow screen', () => {
  beforeEach(() => screenIs('narrow'));

  it('opens Create Custom in place of the list, and Back to the list returns to Create Custom', async () => {
    await openCreatureLibrary();
    await userEvent.click(screen.getByRole('button', { name: 'Create Custom' }));

    const heading = screen.getByRole('heading', { name: 'Create Custom Creature' });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByPlaceholderText('Search creatures...')).not.toBeVisible();
    expect(screen.getByText('Boss Bat')).not.toBeVisible();
    // Hidden by a class of its own too, so the base styles' [hidden] rule is not needed.
    expect(classes(screen.getByPlaceholderText('Search creatures...').closest('[hidden]'))).toEqual(['hidden']);
    // Back to the list does what the form's X does, so the step has no X.
    expect(within(headingRow('Create Custom Creature')).queryByRole('button')).toBeNull();
    expect(classes(form('Create Custom Creature'))).toEqual(expect.arrayContaining(['flex-1', 'min-h-0']));
    expect(classes(form('Create Custom Creature'))).not.toContain('max-h-[70vh]');

    await userEvent.click(screen.getByRole('button', { name: 'Back to the list' }));

    expect(screen.queryByRole('heading', { name: 'Create Custom Creature' })).toBeNull();
    expect(screen.getByPlaceholderText('Search creatures...')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create Custom' })).toHaveFocus());
  });

  it('goes back to the list on Cancel too', async () => {
    await openCreatureLibrary();
    await userEvent.click(screen.getByRole('button', { name: 'Create Custom' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.getByText('Boss Bat')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create Custom' })).toHaveFocus());
  });

  it('edits a creature as a step, and gives focus back to its Edit button once saved', async () => {
    await openCreatureLibrary();
    await userEvent.click(screen.getByText('Boss Bat'));
    await userEvent.click(screen.getByTitle('Edit creature'));

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Edit Creature' })).toHaveFocus());
    expect(screen.getByPlaceholderText('Search creatures...')).not.toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(api.updateCreature).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit Creature' })).toBeNull());
    await waitFor(() => expect(screen.getByTitle('Edit creature')).toHaveFocus());
  });
});

describe('the Creature Library when the control that opened the form has gone', () => {
  it('gives focus back to an Edit opened wide and left on a narrow screen', async () => {
    const turn = liveScreen('wide');
    await openCreatureLibrary();
    await userEvent.click(screen.getByText('Boss Bat'));
    await userEvent.click(screen.getByTitle('Edit creature'));
    // Wide, the row folded away, and its Edit button with it.
    turn('narrow');
    await userEvent.click(screen.getByRole('button', { name: 'Back to the list' }));

    await waitFor(() => expect(screen.getByTitle('Edit creature')).toHaveFocus());
  });

  it('gives focus to Create Custom when the row edited is no longer listed', async () => {
    screenIs('wide');
    await openCreatureLibrary();
    await userEvent.click(screen.getByText('Boss Bat'));
    await userEvent.click(screen.getByTitle('Edit creature'));
    api.listCreatures.mockResolvedValue({ creatures: [], total: 0 });
    await userEvent.type(screen.getByPlaceholderText('Search creatures...'), 'eel');
    await waitFor(() => expect(screen.queryByText('Boss Bat')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Create Custom' })).toHaveFocus());
  });
});

// The form was still up when the panel was opened again, empty or holding the
// creature last edited, and on a phone it was in place of the list.
describe.each([
  { name: 'the Creature Library', Library: CreatureLibrary, row: 'Boss Bat', create: 'Create Custom', edit: 'Edit creature', headings: /^(Create Custom|Edit) Creature$/ },
  { name: 'Token Templates', Library: TokenTemplateLibrary, row: 'Treasure Chest', create: 'New Template', edit: 'Edit template', headings: /^(New Token|Edit) Template$/ },
])('$name closed with its form up', ({ Library, row, create, edit, headings }) => {
  it.each(['narrow', 'wide'] as const)('opens again on its list on a %s screen', async (kind) => {
    screenIs(kind);
    const panel = (open: boolean) => <Library isOpen={open} onClose={() => {}} />;
    const { rerender } = render(panel(true));
    const reopen = async () => {
      expect(screen.getByRole('heading', { name: headings })).toBeInTheDocument();
      rerender(panel(false));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      rerender(panel(true));
      expect((await screen.findAllByText(row))[0]).toBeVisible();
      await waitForDialogFocus(screen.getByRole('dialog'));
      expect(screen.queryByRole('heading', { name: headings })).toBeNull();
    };
    await waitForDialogFocus();
    await screen.findByText(row);
    await userEvent.click(screen.getByRole('button', { name: create }));
    await reopen();
    if (!screen.queryByTitle(edit)) await userEvent.click(screen.getByText(row));
    await userEvent.click(screen.getByTitle(edit));
    await reopen();
  });
});

describe('the Creature Library on a wide screen', () => {
  beforeEach(() => screenIs('wide'));

  it('opens the form under the list, as before', async () => {
    await openCreatureLibrary();
    await userEvent.click(screen.getByRole('button', { name: 'Create Custom' }));

    const heading = screen.getByRole('heading', { name: 'Create Custom Creature' });
    expect(heading).toBeVisible();
    expect(heading).not.toHaveFocus();
    expect(screen.getByPlaceholderText('Search creatures...')).toBeVisible();
    expect(screen.getByText('Boss Bat')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Back to the list' })).toBeNull();
    const shown = screen.getByPlaceholderText('Search creatures...').closest('[role="dialog"] > div');
    expect(shown).not.toHaveAttribute('hidden');
    expect(classes(shown)).toEqual(['contents']);
  });

  // In a box of their own that could shrink, the search and Create Custom
  // were under the credit once the form had taken its height. Each part is
  // laid out by the panel itself, where only the list and the form give way,
  // and the list keeps two rows, or a fifth of the screen, beside an open form.
  it('gives the list a height of its own beside the form, and lets neither lie over the search or the credit', async () => {
    api.listCreatures.mockResolvedValue({ creatures: [{ ...bat, source: 'srd' }], total: 1 });
    vi.stubGlobal('innerHeight', 1000);
    await openCreatureLibrary();
    const search = screen.getByPlaceholderText('Search creatures...').closest('.border-b');
    const list = screen.getByText('Boss Bat').closest('.overflow-y-auto');
    const credit = screen.getByText(/System Reference Document 5\.1/).closest('.border-t');
    const parts = search?.parentElement;
    expect(list?.parentElement).toBe(parts);
    expect(classes(parts ?? null)).toContain('contents');
    expect(credit?.parentElement).toBe(parts?.parentElement);
    expect(classes(parts?.parentElement ?? null)).toEqual(['contents']);
    expect(classes(list)).toContain('flex-1');
    expect(list).not.toHaveAttribute('style');
    for (const part of [search ?? null, credit]) {
      expect(classes(part).filter((c) => /^(min-h|h|max-h|overflow|basis)-|^flex-1$/.test(c))).toEqual([]);
    }

    await userEvent.click(screen.getByRole('button', { name: 'Create Custom' }));
    expect(list).toHaveStyle({ minHeight: '200px' });
    // The form scrolls, so it is the part that gives way.
    expect(classes(form('Create Custom Creature'))).toContain('overflow-y-auto');
    expect(classes(form('Create Custom Creature'))).not.toContain('shrink-0');
  });

  it('keeps the form its border and its height cap', async () => {
    await openCreatureLibrary();
    await userEvent.click(screen.getByRole('button', { name: 'Create Custom' }));

    expect(classes(form('Create Custom Creature'))).toEqual(expect.arrayContaining(['border-t', 'max-h-[70vh]', 'overflow-y-auto']));
    expect(classes(form('Create Custom Creature'))).not.toContain('flex-1');
  });

  it("keeps the form's own X, named Close form, which closes it", async () => {
    await openCreatureLibrary();
    await userEvent.click(screen.getByRole('button', { name: 'Create Custom' }));
    await userEvent.click(within(headingRow('Create Custom Creature')).getByRole('button', { name: 'Close form' }));

    expect(screen.queryByRole('heading', { name: 'Create Custom Creature' })).toBeNull();
  });

  // Focus was on nothing, so Tab started again at the panel's Close.
  it('gives focus back to what opened the form as it closes, by Cancel, its X or a save', async () => {
    await openCreatureLibrary();
    for (const way of ['Cancel', 'Close form']) {
      await userEvent.click(screen.getByRole('button', { name: 'Create Custom' }));
      await userEvent.click(screen.getByRole('button', { name: way }));
      expect(screen.getByRole('button', { name: 'Create Custom' })).toHaveFocus();
    }

    await userEvent.click(screen.getByText('Boss Bat'));
    for (const way of ['Cancel', 'Close form', 'Save Changes']) {
      await userEvent.click(screen.getByTitle('Edit creature'));
      await userEvent.click(screen.getByRole('button', { name: way }));
      await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit Creature' })).toBeNull());
      // The row the form folded away is open again.
      expect(screen.getByTitle('Edit creature')).toHaveFocus();
    }
  });

  it('gives focus back to the row it was opened from, where a favorite is listed twice', async () => {
    api.listCreatureFavorites.mockResolvedValue({ favoriteIds: ['c1'], creatures: [bat] });
    render(<CreatureLibrary isOpen onClose={() => {}} />);
    await waitForDialogFocus();
    const rows = () => screen.queryAllByText('Boss Bat');
    await waitFor(() => expect(rows()).toHaveLength(2));
    await userEvent.click(rows()[1]);
    await userEvent.click(screen.getAllByTitle('Edit creature')[1]);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getAllByTitle('Edit creature')[1]).toHaveFocus();
  });

  // Edit goes as its row folds, and focus with it.
  it('moves focus to the form as Edit opens it, also in place of another', async () => {
    await openCreatureLibrary();
    await userEvent.click(screen.getByText('Boss Bat'));
    await userEvent.click(screen.getByTitle('Edit creature'));
    expect(screen.getByRole('heading', { name: 'Edit Creature' })).toHaveFocus();
    await userEvent.click(screen.getByRole('button', { name: 'Create Custom' }));
    await userEvent.click(screen.getByText('Boss Bat'));
    await userEvent.click(screen.getByTitle('Edit creature'));
    expect(screen.getByRole('heading', { name: 'Edit Creature' })).toHaveFocus();
  });

  it('folds the row away as it opens a creature to edit, as before', async () => {
    await openCreatureLibrary();
    await userEvent.click(screen.getByText('Boss Bat'));
    await userEvent.click(screen.getByTitle('Edit creature'));

    expect(screen.getByRole('heading', { name: 'Edit Creature' })).toBeVisible();
    expect(screen.queryByTitle('Edit creature')).toBeNull();
  });

  // As New Template does in Token Templates.
  it('opens an empty form on Create Custom while a creature is being edited', async () => {
    await openCreatureLibrary();
    await userEvent.click(screen.getByText('Boss Bat'));
    await userEvent.click(screen.getByTitle('Edit creature'));
    expect(screen.getByPlaceholderText('e.g. Hobgoblin')).toHaveValue('Boss Bat');

    await userEvent.click(screen.getByRole('button', { name: 'Create Custom' }));

    expect(screen.getByRole('heading', { name: 'Create Custom Creature' })).toBeVisible();
    expect(screen.queryByRole('heading', { name: 'Edit Creature' })).toBeNull();
    expect(screen.getByPlaceholderText('e.g. Hobgoblin')).toHaveValue('');
  });
});

// The list needs two rows and the form 170 pixels. Where the window has no
// room for both beside the panel's other parts, the form takes the list's
// place, however wide the window. The heights are the panel's own: 310 for
// the header, the search and the SRD credit, and 84 more with Filters open.
describe('the Creature Library in a wide, low window', () => {
  beforeEach(() => screenIs('wide'));

  const create = () => userEvent.click(screen.getByRole('button', { name: 'Create Custom' }));
  const step = () => screen.queryByRole('button', { name: 'Back to the list' });

  it('opens the form in place of the list, and goes back to it', async () => {
    windowIs(600, 310);
    await openCreatureLibrary();
    await create();

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Create Custom Creature' })).toHaveFocus());
    expect(screen.getByText('Boss Bat')).not.toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
    expect(screen.getByText('Boss Bat')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create Custom' })).toHaveFocus());
  });

  it.each([
    [640, 'closed', 310, true],
    [640, 'open', 394, true],
    [700, 'closed', 310, true],
    [700, 'open', 394, true],
    [720, 'closed', 310, false],
    [720, 'open', 394, false],
    [1080, 'open', 394, false],
  ])('at %i px tall with Filters %s, answers from the room there is', async (height, filters, parts, asStep) => {
    windowIs(height, parts);
    await openCreatureLibrary();
    if (filters === 'open') await userEvent.click(screen.getByRole('button', { name: 'Filters' }));
    await create();
    expect(step() !== null).toBe(asStep);
  });

  it('keeps an edited row open as a step, so its Edit button takes focus back', async () => {
    windowIs(600, 310);
    await openCreatureLibrary();
    await userEvent.click(screen.getByText('Boss Bat'));
    await userEvent.click(screen.getByTitle('Edit creature'));
    await userEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
    await waitFor(() => expect(screen.getByTitle('Edit creature')).toHaveFocus());
  });

  it('follows the window as it is made lower and taller with the form open', async () => {
    const resize = windowIs(900, 310);
    await openCreatureLibrary();
    await create();
    expect(step()).toBeNull();
    resize(600);
    expect(step()).toBeVisible();
    resize(900);
    expect(step()).toBeNull();
    expect(screen.getByText('Boss Bat')).toBeVisible();
  });

  it('keeps the form where it is when Filters is opened under it', async () => {
    windowIs(720, 310);
    await openCreatureLibrary();
    await create();
    await userEvent.click(screen.getByRole('button', { name: 'Filters' }));
    expect(step()).toBeNull();
  });
});

// The same rule: 157 for its header and search.
describe('Token Templates in a wide, low window', () => {
  beforeEach(() => screenIs('wide'));

  it('keeps the list two rows beside the form where both fit', async () => {
    windowIs(600, 157);
    await openTemplates();
    const list = screen.getByText('Treasure Chest').closest('.overflow-y-auto');
    expect(list).not.toHaveAttribute('style');
    await userEvent.click(screen.getByRole('button', { name: 'New Template' }));
    expect(screen.queryByRole('button', { name: 'Back to the list' })).toBeNull();
    expect(list).toHaveStyle({ minHeight: '144px' });
  });

  it('opens the form in place of the list where they do not', async () => {
    windowIs(600, 300);
    await openTemplates();
    await userEvent.click(screen.getByRole('button', { name: 'New Template' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'New Token Template' })).toHaveFocus());
    expect(screen.getByText('Treasure Chest')).not.toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Back to the list' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'New Template' })).toHaveFocus());
  });
});

describe('Token Templates on a narrow screen', () => {
  beforeEach(() => screenIs('narrow'));

  it('opens New Template in place of the list, and Back to the list returns to New Template', async () => {
    await openTemplates();
    await userEvent.click(screen.getByRole('button', { name: 'New Template' }));

    const heading = screen.getByRole('heading', { name: 'New Token Template' });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByPlaceholderText('Search templates...')).not.toBeVisible();
    expect(screen.getByText('Treasure Chest')).not.toBeVisible();
    expect(classes(screen.getByPlaceholderText('Search templates...').closest('[hidden]'))).toEqual(['hidden']);
    expect(within(headingRow('New Token Template')).queryByRole('button')).toBeNull();
    expect(classes(form('New Token Template'))).toEqual(expect.arrayContaining(['flex-1', 'min-h-0']));
    expect(classes(form('New Token Template'))).not.toContain('max-h-[60vh]');

    await userEvent.click(screen.getByRole('button', { name: 'Back to the list' }));

    expect(screen.queryByRole('heading', { name: 'New Token Template' })).toBeNull();
    expect(screen.getByPlaceholderText('Search templates...')).toBeVisible();
    await waitFor(() => expect(screen.getByRole('button', { name: 'New Template' })).toHaveFocus());
  });

  it('edits a template as a step, and gives focus back to its Edit button once saved', async () => {
    await openTemplates();
    await userEvent.click(screen.getByText('Treasure Chest'));
    await userEvent.click(screen.getByTitle('Edit template'));

    await waitFor(() => expect(screen.getByRole('heading', { name: 'Edit Template' })).toHaveFocus());
    expect(screen.getByPlaceholderText('Search templates...')).not.toBeVisible();

    // Nothing changed, so the form closes without sending anything.
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit Template' })).toBeNull());
    await waitFor(() => expect(screen.getByTitle('Edit template')).toHaveFocus());
  });
});

describe('Token Templates when the control that opened the form has gone', () => {
  it('gives focus back to an Edit opened wide and left on a narrow screen', async () => {
    const turn = liveScreen('wide');
    await openTemplates();
    await userEvent.click(screen.getByText('Treasure Chest'));
    await userEvent.click(screen.getByTitle('Edit template'));
    turn('narrow');
    await userEvent.click(screen.getByRole('button', { name: 'Back to the list' }));

    await waitFor(() => expect(screen.getByTitle('Edit template')).toHaveFocus());
  });
});

describe('Token Templates on a wide screen', () => {
  beforeEach(() => screenIs('wide'));

  it('folds the row away as it opens a template to edit, as before', async () => {
    await openTemplates();
    await userEvent.click(screen.getByText('Treasure Chest'));
    await userEvent.click(screen.getByTitle('Edit template'));

    expect(screen.getByRole('heading', { name: 'Edit Template' })).toBeVisible();
    expect(screen.queryByTitle('Edit template')).toBeNull();
  });

  it("keeps the form its border, its height cap and its own X, named Close form, which closes it", async () => {
    await openTemplates();
    await userEvent.click(screen.getByRole('button', { name: 'New Template' }));

    expect(classes(form('New Token Template'))).toEqual(expect.arrayContaining(['border-t', 'max-h-[60vh]', 'overflow-y-auto']));
    expect(classes(form('New Token Template'))).not.toContain('flex-1');
    await userEvent.click(within(headingRow('New Token Template')).getByRole('button', { name: 'Close form' }));
    expect(screen.queryByRole('heading', { name: 'New Token Template' })).toBeNull();
  });

  it('gives focus back to what opened the form as it closes, by Cancel, its X or a save', async () => {
    await openTemplates();
    for (const way of ['Cancel', 'Close form']) {
      await userEvent.click(screen.getByRole('button', { name: 'New Template' }));
      await userEvent.click(screen.getByRole('button', { name: way }));
      expect(screen.getByRole('button', { name: 'New Template' })).toHaveFocus();
    }

    await userEvent.click(screen.getByText('Treasure Chest'));
    for (const way of ['Cancel', 'Close form', 'Save Changes']) {
      await userEvent.click(screen.getByTitle('Edit template'));
      expect(screen.getByRole('heading', { name: 'Edit Template' })).toHaveFocus();
      await userEvent.click(screen.getByRole('button', { name: way }));
      await waitFor(() => expect(screen.queryByRole('heading', { name: 'Edit Template' })).toBeNull());
      expect(screen.getByTitle('Edit template')).toHaveFocus();
    }
  });

  it('opens the form under the list, as before', async () => {
    await openTemplates();
    await userEvent.click(screen.getByRole('button', { name: 'New Template' }));

    const heading = screen.getByRole('heading', { name: 'New Token Template' });
    expect(heading).toBeVisible();
    expect(heading).not.toHaveFocus();
    expect(screen.getByText('Treasure Chest')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Back to the list' })).toBeNull();
  });
});
