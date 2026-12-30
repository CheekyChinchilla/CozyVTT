/**
 * What somebody typed stays when they turn out to be signed out.
 *
 * A save refused for want of a sign-in sent the page to sign-in, and what was
 * typed went with it, everywhere but in the character sheet's editors. Each of
 * these stays where it is with the text, says how to sign in again, and saves
 * the same text once the browser is signed in.
 */
import type { ReactElement } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expectOnlyTheNotice, wordsOnScreen } from '@/test/onlyTheNotice';
import { standInServer, type Asked, type ServerStandIn } from '@/test/serverStandIn';
import { isSignedOut } from '@/services/signInEnded';
import { FANTASY_D20_BLANK_SHEET, fantasyD20Character } from '@/components/character-sheets/fantasy-d20/__tests__/fantasyD20Fixture';
import CharacterSheetEditorModal from '@/components/character/CharacterSheetEditorModal';
import CharacterTemplateEditorModal from '@/components/character/CharacterTemplateEditorModal';
import NewCharacterModal from '@/components/character/NewCharacterModal';
import NewCharacterTemplateModal from '@/components/character/NewCharacterTemplateModal';
import DiceMacroManager from '@/components/campaign/DiceMacroManager';
import InvitationModal from '@/components/campaign/InvitationModal';
import PersonalNotes from '@/components/campaign/PersonalNotes';
import ProfilePage from '@/pages/ProfilePage';
import type { CampaignInvitation, CharacterTemplate, DiceMacro, User } from '@/types';

const loadPage = vi.fn();
vi.mock('@/services/pageLoad', () => ({ loadPage: (url: string) => loadPage(url) }));

const user = { id: 'u-1', email: 'sam@example.test', displayName: 'Sam', bio: 'As it was', platformRole: 'USER', mfaEnabled: false, avatarUrl: null } as unknown as User;
const auth = { user, authenticated: true, logout: vi.fn(), refreshUser: vi.fn().mockResolvedValue(undefined), changePassword: vi.fn() };
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));
const theme = { appearance: null, applyUserPreferences: vi.fn() };
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => theme }));
const toasts = { showToast: vi.fn() };
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => toasts }));
const table = { campaign: { id: 'camp-1' } };
vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => table }));

const at = '2026-01-01T00:00:00.000Z';
const template = { id: 'tpl-1', name: 'Sailor', description: null, gameSystem: 'FANTASY_D20', data: FANTASY_D20_BLANK_SHEET, tokenImageUrl: null, createdById: 'u-1', createdAt: at, updatedAt: at } as unknown as CharacterTemplate;
const macro: DiceMacro = { id: 'mac-1', campaignId: 'camp-1', userId: 'u-1', name: 'Boathook', expression: '1d8', characterName: null, purpose: null, createdAt: at, updatedAt: at } as unknown as DiceMacro;
const invitation = { id: 'inv-1', campaignId: 'camp-2', campaign: { id: 'camp-2', name: 'The salt road', gameSystem: null } } as unknown as CampaignInvitation;

/** What the server answers whoever is signed in. */
function answers({ method, path, body }: Asked): unknown {
  const given = (body ?? {}) as Record<string, unknown>;
  if (path.includes('/notes/')) return { note: { id: 'n-1', title: 'Clues', content: 'As it was', createdAt: at, updatedAt: at, ...given } };
  if (path.endsWith('/notes')) return { notes: [{ id: 'n-1', title: 'Clues', createdAt: at, updatedAt: at }] };
  if (path.includes('/macros')) return method === 'GET' ? { macros: [macro] } : { macro: { ...macro, id: method === 'POST' ? 'mac-2' : macro.id, ...given } };
  if (path.includes('/character-templates')) return { ...template, ...given, updatedAt: at };
  if (path.includes('/starter')) return { name: 'Blank', description: '', gameSystem: null, data: { sections: [] } };
  if (path.includes('/campaigns')) return { campaigns: [] };
  if (path.includes('/characters')) return method === 'GET' ? { characters: [] } : { character: { ...fantasyD20Character(), ...given } };
  if (path.includes('/api-keys')) return { apiKeys: [], permissions: [] };
  if (path.includes('/users/')) return { user: { ...user, ...given }, preferences: {} };
  return {};
}

let server: ServerStandIn;

// The sheets load on demand. Loaded first, the first test does not wait on the import.
beforeAll(async () => {
  await import('@/components/character-sheets/fantasy-d20/FantasyD20CharacterSheet');
}, 30_000);

beforeEach(() => {
  loadPage.mockReset();
  window.history.pushState({}, '', '/campaigns/camp-1');
  server = standInServer(answers);
});

afterEach(() => {
  server.restore();
  window.history.pushState({}, '', '/');
});

const show = (page: ReactElement) => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <MemoryRouter>{page}</MemoryRouter>
  </QueryClientProvider>
);
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const write = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });

/** One place something is typed: how it is come to, its box, how it is saved, and the request that saves it. */
interface Kind {
  open: () => Promise<unknown>;
  box: () => HTMLElement;
  save: () => void;
  saved: [method: string, path: string];
}

const nothing = () => undefined;
const KINDS: [what: string, kind: Kind][] = [
  ['a character sheet', {
    open: async () => { show(<CharacterSheetEditorModal character={fantasyD20Character()} onClose={nothing} />); await screen.findByPlaceholderText('Deity'); },
    box: () => screen.getByPlaceholderText('Deity'), save: () => press('Save'), saved: ['PUT', '/api/characters/'],
  }],
  ['a new character', {
    open: async () => { show(<NewCharacterModal isOpen onClose={nothing} onSuccess={nothing} />); await waitFor(() => expect(server.requests('GET', '/campaigns')).toHaveLength(1)); },
    box: () => screen.getByLabelText(/Character Name/), save: () => press('Create Character'), saved: ['POST', '/api/characters'],
  }],
  ['a template’s name', {
    open: async () => { show(<CharacterTemplateEditorModal template={template} onClose={nothing} onSaved={nothing} />); await screen.findByPlaceholderText('Deity'); },
    box: () => screen.getByLabelText(/Template name/), save: () => press('Save Details'), saved: ['PUT', '/api/character-templates/'],
  }],
  ['a template’s sheet', {
    open: async () => { show(<CharacterTemplateEditorModal template={template} onClose={nothing} onSaved={nothing} />); await screen.findByPlaceholderText('Deity'); },
    box: () => screen.getByPlaceholderText('Deity'), save: () => press('Save'), saved: ['PUT', '/api/character-templates/'],
  }],
  ['a new template', {
    open: async () => { show(<NewCharacterTemplateModal onClose={nothing} onCreated={nothing} initial={{ data: {}, gameSystem: null }} />); },
    box: () => screen.getByLabelText(/Description/), save: () => { write(screen.getByLabelText(/Template name/), 'Stoker'); press('Publish Template'); }, saved: ['POST', '/api/character-templates'],
  }],
  ['a profile', {
    open: async () => { show(<ProfilePage />); await waitFor(() => expect(server.requests('GET', '/preferences')).toHaveLength(1)); fireEvent.click(screen.getAllByRole('button', { name: /^Edit/ })[0]); },
    box: () => screen.getByLabelText(/^Bio/), save: () => press('Save Changes'), saved: ['PUT', '/api/users/u-1'],
  }],
  ['a new saved roll', {
    open: async () => { show(<DiceMacroManager isOpen onClose={nothing} campaignId="camp-1" initialExpression="1d6" onMacrosChanged={nothing} />); await screen.findByText('Boathook'); },
    box: () => screen.getByLabelText('Macro name'), save: () => press('Add'), saved: ['POST', '/macros'],
  }],
  ['a saved roll', {
    open: async () => { show(<DiceMacroManager isOpen onClose={nothing} campaignId="camp-1" onMacrosChanged={nothing} />); await screen.findByText('Boathook'); press('Edit Boathook'); },
    box: () => screen.getByLabelText('Purpose for Boathook'), save: () => press('Save changes to Boathook'), saved: ['PUT', '/macros/'],
  }],
];

const TYPED = 'The Quiet Forge';
const boxesHolding = (text: string) => [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea')].filter(({ value }) => value === text);

describe.each(KINDS)('%s, saved while signed out', (_what, { open, box, save, saved }) => {
  const saves = () => server.requests(...saved).filter(({ body }) => JSON.stringify(body).includes(TYPED));

  it('stays on screen, and is saved as it is once signed in again', async () => {
    await open();
    write(box(), TYPED);
    toasts.showToast.mockClear();
    const before = wordsOnScreen();
    server.signedIn = false;
    save();

    await expectOnlyTheNotice(before, toasts.showToast);
    const refused = saves().length;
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
    await waitFor(() => expect(saves()).toHaveLength(refused + 1));
    expect(loadPage).not.toHaveBeenCalled();
  });
});

describe('a note, which saves itself', () => {
  const contentBox = () => screen.getByLabelText<HTMLTextAreaElement>('Note content');
  const saves = () => server.requests('PUT', '/notes/n-1').map(({ body }) => (body as { content: string }).content);
  let before: string[];

  beforeEach(async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    show(<PersonalNotes />);
    await screen.findByRole('option', { name: 'Clues' });
    fireEvent.change(screen.getByLabelText('Choose a note'), { target: { value: 'n-1' } });
    await waitFor(() => expect(contentBox().value).toBe('As it was'));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    write(contentBox(), TYPED);
    before = wordsOnScreen();
    toasts.showToast.mockClear();
    server.signedIn = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); });
  });
  afterEach(() => { vi.useRealTimers(); });

  it('stays on screen, and is saved by itself once signed in again', async () => {
    expect(saves()).toEqual([TYPED]);
    expect(loadPage).not.toHaveBeenCalled();
    expect(contentBox().value).toBe(TYPED);
    await expectOnlyTheNotice(before, toasts.showToast);

    server.signedIn = true;
    act(() => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(saves()).toEqual([TYPED, TYPED]));
    await screen.findByText('Saved');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(contentBox().value).toBe(TYPED);
  });

  it('stays when another note is chosen meanwhile', async () => {
    fireEvent.change(screen.getByLabelText('Choose a note'), { target: { value: 'n-1' } });
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(contentBox().value).toBe(TYPED);
    expect(loadPage).not.toHaveBeenCalled();
  });
});

describe('an invitation answered while signed out', () => {
  it.each([['Accept', '/accept'], ['Decline', '/decline']])('goes to sign-in and back, and is there to answer still (%s)', async (name, path) => {
    window.history.pushState({}, '', '/dashboard');
    const [onAccept, onDecline] = [vi.fn(), vi.fn()];
    const open = async () => {
      const shown = show(<InvitationModal invitation={invitation} onClose={nothing} onAccept={onAccept} onDecline={onDecline} />);
      await waitFor(() => expect(server.requests('GET', '/characters').length).toBeGreaterThan(0));
      return shown;
    };
    const first = await open();
    server.signedIn = false;
    press(new RegExp(name));
    await waitFor(() => expect(loadPage).toHaveBeenCalledWith('/auth/login'));
    // Not taken as answered: the dashboard keeps showing it.
    expect([onAccept, onDecline].some((answered) => answered.mock.calls.length > 0)).toBe(false);
    expect(screen.getByText('The salt road')).toBeInTheDocument();
    first.unmount();

    server.signedIn = true;
    await open();
    press(new RegExp(name));
    await waitFor(() => expect(onAccept.mock.calls.length + onDecline.mock.calls.length).toBe(1));
    expect(server.requests('POST', path)).toHaveLength(2);
  });
});
