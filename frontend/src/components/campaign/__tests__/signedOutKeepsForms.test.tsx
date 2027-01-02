/**
 * What a GM has written in a form of the campaign's stays when they turn out
 * to be signed out, as a sheet, a note or a chat message does
 * (components/__tests__/signedOutKeepsText.test.tsx).
 *
 * Creatures, token templates, documents, recaps, the campaign's settings and
 * its maps are refused by the server too where the sign-in ended while the
 * save waited. The page went to sign-in and took a stat block or an evening's
 * recap with it.
 */
import type { ReactElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expectOnlyTheNotice, wordsOnScreen } from '@/test/onlyTheNotice';
import { standInServer, type Asked, type ServerStandIn } from '@/test/serverStandIn';
import { isSignedOut } from '@/services/signInEnded';
import CreateCampaignModal from '@/components/CreateCampaignModal';
import DocumentReader from '@/components/documents/DocumentReader';
import NewDocumentDialog from '@/components/documents/NewDocumentDialog';
import { AssetScope, CampaignStatus, TokenLayer, TokenType, type Asset, type CampaignMap, type Token } from '@/types';
import CampaignSettingsModal from '../CampaignSettingsModal';
import ConfigureVibeModal from '../ConfigureVibeModal';
import CreateMapModal from '../CreateMapModal';
import CreatureLibrary from '../CreatureLibrary';
import EditMapModal from '../EditMapModal';
import NpcQuickEditor from '../NpcQuickEditor';
import SessionControls from '../SessionControls';
import SessionHistory from '../SessionHistory';
import TokenManager from '../TokenManager';
import TokenTemplateLibrary from '../TokenTemplateLibrary';

const loadPage = vi.fn();
vi.mock('@/services/pageLoad', () => ({ loadPage: (url: string) => loadPage(url) }));

const auth = { user: { id: 'u-1', platformRole: 'USER' }, authenticated: true };
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));
const toasts = { showToast: vi.fn() };
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => toasts }));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));

const session = { id: 's-1', sessionNumber: 3, startedAt: '2026-01-01T18:00:00.000Z', endedAt: null };
const table = {
  campaign: {
    id: 'camp-1', name: 'The salt road', description: 'As it was', gameSystem: null, ownerId: 'u-1', status: CampaignStatus.ACTIVE, memberships: [],
    chatCooldownEnabled: false, chatCooldownSeconds: 5, vibeSettings: { enabled: true, periods: [{ name: 'Day', hue: '#FF9966', filter: 'none', audio: null }] },
  },
  activeSession: null as typeof session | null, userRole: 'GM', currentMap: null, viewedMap: null as unknown, refreshCampaign: vi.fn().mockResolvedValue(undefined),
  updateVibeSettings: vi.fn(), updateCampaignStatus: vi.fn(), setActiveSession: vi.fn(),
};
vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => table }));

// The picker's own loading is not under test: it lets the test pick.
vi.mock('@/components/assets/AssetPicker', () => ({
  default: ({ label, onSelect }: { label: string; onSelect: (picked: Asset) => void }) => (
    <button type="button" onClick={() => onSelect({ id: 'picked' } as Asset)}>{`Pick ${label}`}</button>
  ),
}));
vi.mock('@/components/assets/AssetGrid', () => ({ default: () => null }));
vi.mock('@/utils/detectMapGrid', () => ({ detectMapGrid: vi.fn().mockResolvedValue(null) }));

const map = {
  id: 'map-1', name: 'Cellar', imageUrl: '/api/assets/maps/a-1', width: 20, height: 15, gridSize: 50, gridType: 'square', distanceUnit: 'ft', distancePerCell: null,
  feetPerSquare: 5, diagonalRule: 'flat', lightingEnabled: false, fogEnabled: false, globalIllumination: false, explorationEnabled: false, spiritLayerUrl: null,
} as unknown as CampaignMap;

const token: Token = {
  id: 'tok-1', name: 'Heron', characterId: null, imageUrl: '', position: { x: 0, y: 0 }, size: { width: 1, height: 1 }, layer: TokenLayer.TOKEN, visible: true,
  controlledBy: null, rotation: 0, conditions: [], metadata: {}, type: TokenType.NPC, disposition: null, hp: null, showHpBar: false, notes: 'As it was', initiative: null, obscured: false,
};

/** What the server answers whoever is signed in. */
function answers({ method, path, body }: Asked): unknown {
  if (path.includes('/creatures/favorites')) return { favoriteIds: [], creatures: [] };
  if (path.includes('/seed')) return { srdCount: 1 };
  if (path.includes('/creatures')) return method === 'GET' ? { creatures: [], total: 0 } : { id: 'cr-1', ...(body as object) };
  if (path.includes('/token-templates')) return method === 'GET' ? { templates: [], total: 0, limit: 100, offset: 0 } : { id: 'tt-1', ...(body as object) };
  if (path.includes('/sessions')) return method === 'GET' ? { sessions: [{ ...session, endedAt: '2026-01-01T22:00:00.000Z', notes: 'As it was' }] } : { session };
  if (path.includes('/vibe')) return { vibeSettings: table.campaign.vibeSettings, currentVibe: 'Day' };
  if (path.includes('/tokens')) return { token: { ...token, ...(body as object) } };
  if (path.includes('/maps')) return { map };
  if (path.includes('/assets')) return method === 'GET' ? { assets: [], pagination: { total: 0, limit: 100, offset: 0, hasMore: false } } : { asset: { id: 'd-1', fileSize: 1 } };
  if (path.includes('/invitations')) return { invitations: [] };
  if (path.includes('/game-systems')) return { systems: [] };
  return { campaign: table.campaign, campaigns: [] };
}

let server: ServerStandIn;

beforeAll(() => {
  // The map preview draws on a canvas, which the test page does not have.
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: () => null, configurable: true });
});

beforeEach(() => {
  loadPage.mockReset();
  [table.activeSession, table.viewedMap] = [null, null];
  window.history.pushState({}, '', '/campaigns/camp-1');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('As it was')));
  server = standInServer(answers);
});

afterEach(() => {
  server.restore();
  vi.unstubAllGlobals();
  window.history.pushState({}, '', '/');
});

const show = (page: ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter>{page}</MemoryRouter>
  </QueryClientProvider>
);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const write = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });
const nothing = () => undefined;

/** One form: how it is come to, the box written in, how it is saved, and the request that saves it. */
interface Form {
  open: () => Promise<unknown>;
  box: () => HTMLElement;
  save: () => void;
  saved: [method: string, path: string];
}

const FORMS: [what: string, form: Form][] = [
  ['a creature', {
    open: async () => { show(<CreatureLibrary isOpen onClose={nothing} />); fireEvent.click(await screen.findByRole('button', { name: /Create Custom/ })); },
    box: () => screen.getByPlaceholderText('e.g. Hobgoblin'), save: () => press('Create Creature'), saved: ['POST', '/creatures'],
  }],
  ['a token template', {
    open: async () => { show(<TokenTemplateLibrary isOpen onClose={nothing} />); fireEvent.click(await screen.findByRole('button', { name: /New Template/ })); },
    box: () => screen.getByPlaceholderText('e.g. Treasure Chest'), save: () => press('Create Template'), saved: ['POST', '/token-templates'],
  }],
  ['a recap', {
    open: async () => { show(<SessionHistory />); fireEvent.click(await screen.findByLabelText('Edit notes for session 3')); },
    box: () => screen.getByLabelText('Notes for session 3'), save: () => press('Save notes for session 3'), saved: ['PUT', '/sessions/s-1/notes'],
  }],
  ['the notes a session is ended with', {
    open: async () => { table.activeSession = session; show(<SessionControls />); press('End Session'); await screen.findByRole('dialog', { name: 'End Session' }); },
    box: () => screen.getByLabelText(/Session Notes/), save: () => fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'End Session' })), saved: ['PUT', '/sessions/s-1/end'],
  }],
  ['a new document', {
    open: async () => { show(<NewDocumentDialog isOpen onClose={nothing} onCreated={nothing} lockedScope={AssetScope.CAMPAIGN} campaignId="camp-1" />); write(screen.getByLabelText('Document name'), 'Handout'); },
    box: () => screen.getByLabelText('Document content'), save: () => press('Create'), saved: ['POST', '/assets/documents'],
  }],
  ['a document', {
    open: async () => { show(<DocumentReader isOpen onClose={nothing} documentId="d-1" name="Handout" filename="handout.txt" canEdit />); await screen.findByText('As it was'); press('Edit'); },
    box: () => screen.getByLabelText('Edit Handout'), save: () => press('Save'), saved: ['PUT', '/assets/documents/d-1'],
  }],
  ['the campaign’s settings', {
    open: async () => { show(<CampaignSettingsModal isOpen onClose={nothing} onDeleted={nothing} />); },
    box: () => screen.getByLabelText(/Description/), save: () => press('Save Changes'), saved: ['PUT', '/campaigns/camp-1'],
  }],
  ['the vibe’s periods', {
    open: async () => { show(<ConfigureVibeModal onClose={nothing} />); await waitFor(() => expect(server.requests('GET', '/assets')).toHaveLength(1)); },
    box: () => screen.getByLabelText('Period Name'), save: () => press('Save Periods'), saved: ['PUT', '/vibe'],
  }],
  ['a new map', {
    open: async () => { show(<CreateMapModal isOpen campaignId="camp-1" gameSystem={null} onClose={nothing} onCreated={nothing} />); press('Pick Map Image'); },
    box: () => screen.getByLabelText(/Map Name/), save: () => press('Create Map'), saved: ['POST', '/maps'],
  }],
  ['a map', {
    open: async () => { show(<EditMapModal isOpen map={map} campaignId="camp-1" onClose={nothing} onUpdated={nothing} />); await screen.findByText('Line the grid up'); },
    box: () => screen.getByLabelText(/Map Name/), save: () => press('Save Changes'), saved: ['PUT', '/maps/map-1'],
  }],
  ['a token being added', {
    open: async () => { table.viewedMap = map; show(<TokenManager isOpen onClose={nothing} />); await screen.findByRole('button', { name: 'Place on Map' }); },
    box: () => screen.getByLabelText('Token Name'), save: () => press('Place on Map'), saved: ['POST', '/tokens'],
  }],
  ['a new campaign', {
    open: async () => { show(<CreateCampaignModal isOpen onClose={nothing} onSuccess={nothing} />); write(screen.getByLabelText(/Campaign Name/), 'The far shore'); },
    box: () => screen.getByLabelText(/Description/), save: () => press('Create Campaign'), saved: ['POST', '/campaigns'],
  }],
];

const TYPED = 'The Quiet Forge';
const boxesHolding = (text: string) => [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')].filter(({ value }) => value === text);

describe.each(FORMS)('%s, saved while signed out', (_what, { open, box, save, saved }) => {
  const saves = () => server.requests(...saved).filter(({ body }) => JSON.stringify(body).includes(TYPED));

  it('stays on screen, and is saved as it is once signed in again', async () => {
    await open();
    write(box(), TYPED);
    toasts.showToast.mockClear();
    const before = wordsOnScreen();
    server.signedIn = false;
    save();

    await expectOnlyTheNotice(before, toasts.showToast);
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(loadPage).not.toHaveBeenCalled();
    expect(boxesHolding(TYPED)).toHaveLength(1);
    expect(screen.getByRole('link', { name: /sign in/i })).toHaveAttribute('target', '_blank');

    // Signed in in another tab, and back here.
    server.signedIn = true;
    // The page listens for it once it has said so, which is a moment after the words are there.
    await waitFor(() => { window.dispatchEvent(new Event('focus')); expect(isSignedOut()).toBe(false); });
    expect(screen.queryByRole('link', { name: /sign in/i })).toBeNull();
    expect(boxesHolding(TYPED)).toHaveLength(1);
    save();
    await waitFor(() => expect(saves()).toHaveLength(2));
    expect(loadPage).not.toHaveBeenCalled();
  });
});

describe('a token’s notes, which save themselves', () => {
  it('stay in the box, and are saved by themselves once signed in again', async () => {
    const onTokenUpdate = vi.fn();
    show(<NpcQuickEditor token={token} campaignId="camp-1" mapId="map-1" onClose={nothing} onTokenUpdate={onTokenUpdate} />);
    const notes = screen.getByPlaceholderText<HTMLTextAreaElement>(/Guard post/);
    write(notes, TYPED);
    toasts.showToast.mockClear();
    const before = wordsOnScreen();
    server.signedIn = false;
    fireEvent.blur(notes);
    const saves = () => server.requests('PUT', '/tokens/tok-1').filter(({ body }) => JSON.stringify(body).includes(TYPED));

    await expectOnlyTheNotice(before, toasts.showToast);
    expect(saves()).toHaveLength(1);
    expect(loadPage).not.toHaveBeenCalled();
    expect(notes.value).toBe(TYPED);

    server.signedIn = true;
    await waitFor(() => { window.dispatchEvent(new Event('focus')); expect(isSignedOut()).toBe(false); });
    await waitFor(() => expect(saves()).toHaveLength(2));
    await waitFor(() => expect(onTokenUpdate).toHaveBeenCalled());
    expect(screen.queryByText(/signed out/i)).toBeNull();
  });
});
