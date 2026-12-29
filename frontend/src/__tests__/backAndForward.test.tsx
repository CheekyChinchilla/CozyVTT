/**
 * Back and Forward, whatever the tab's history holds (services/passOver.ts).
 *
 * What a history can hold has no end, and a list of cases was always short of
 * the next one: a campaign the person was taken off while they were on the
 * dashboard, one in the history twice, two of them in one tab, and the
 * dashboard twice after a sign-in from the first page. So thousands of walks
 * are made up here from fixed seeds, of links, addresses typed, reloads,
 * sign-ins, sheets, campaigns lost and joined again, and each press of Back
 * and Forward among them must hold to four things:
 *
 * - it shows another page, where there is one to go to;
 * - it never shows a page that is gone;
 * - it is not lost without a word, unless the browser itself has nowhere to go;
 * - the next press the other way returns to the page it left.
 *
 * Every history that has gone wrong before is walked by name as well.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { back, forward, link, numbersFrom, setOut, type, walks, wander, type Step, type Tab } from '@/test/histories';

vi.mock('@/hooks/queries', () => ({ refreshAfterLeavingCampaign: vi.fn() }));
vi.mock('@/services/socket', () => ({ default: { on: vi.fn(), off: vi.fn() } }));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const CAMPAIGN = '/campaigns/a';
const OTHER = '/campaigns/b';
const HOME = '/dashboard';
const reload: Step = { do: 'reload' };
const signIn: Step = { do: 'sign in' };
const signOut: Step = { do: 'sign out' };
const goneElsewhere = (campaign: string): Step => ({ do: 'gone elsewhere', campaign });
const PRESSES = [back, forward, forward, back, back];

/** The ways to be on the campaign's page. */
const card = [link(HOME), link(CAMPAIGN)];
const ARRIVALS: Record<string, Step[]> = {
  'its card': card,
  'its card, then a reload': [...card, reload],
  'its address typed over another page': [type('/documents'), type('/characters'), type(CAMPAIGN)],
  'its address typed over the dashboard': [link(HOME), type(CAMPAIGN)],
  'its address typed over the dashboard, typed too': [type(HOME), type(CAMPAIGN)],
  'its address, then a reload': [type(HOME), type(CAMPAIGN), reload],
  'its address alone': [type(CAMPAIGN)],
  'signing in for its address': [signOut, type(CAMPAIGN), signIn],
  'signing in, then its card': [signOut, signIn, ...card],
  'Back to it in the app': [...card, link(HOME), back],
  'Back to it, loaded': [...card, type('/profile'), back],
  'its card twice': [...card, ...card],
  'its address, after its card': [...card, type(HOME), type(CAMPAIGN)],
  'its address over another page, after its card': [...card, type('/profile'), type(CAMPAIGN)],
  'Forward to it': [...card, back, forward],
  'its address with a slash after it': [...card, type('/profile'), type(`${CAMPAIGN}/`)],
  'its address with a search': [type(HOME), type(`${CAMPAIGN}?a=1`)],
  'its address twice': [type(CAMPAIGN), type(CAMPAIGN)],
  'signing in again on it': [...card, { do: 'sign-in ends' }, signIn],
};
const REASONS = ['removed', 'left', 'campaign-deleted', 'not-member'] as const;
const ENDS: Record<string, Step[]> = {
  ...Object.fromEntries(REASONS.map((why) => [why, [{ do: 'taken off', why }]])),
  ...Object.fromEntries(REASONS.map((why) => [`${why}, a sheet open`, [{ do: 'open a sheet' }, { do: 'taken off', why }]])),
  'removed while on the dashboard': [link(HOME), goneElsewhere(CAMPAIGN)],
  'removed while on another page': [type('/profile'), goneElsewhere(CAMPAIGN)],
};
/** Browsers that list a tab's pages and those that do not, each with a quick server and a slow one. */
const TABS: Tab[] = [{}, { isSlow: true }, { cameFromElsewhere: true }];

describe('off a campaign come to by', () => {
  it.each(Object.entries(ARRIVALS))('%s: Back and Forward never show it, nor the same page again', async (_how, comes) => {
    for (const ends of Object.values(ENDS)) {
      for (const tab of TABS) await walks(tab, [...comes, ...ends, ...PRESSES]);
    }
  });
});

describe('with two campaigns gone', () => {
  const taken: Step = { do: 'taken off', why: 'removed' };
  it.each<[string, Step[]]>([
    ['one after the other', [...card, taken, link(OTHER), taken]],
    ['one over the other', [...card, type(OTHER), taken, back, goneElsewhere(CAMPAIGN)]],
    ['both, while the person is on the dashboard', [...card, link(HOME), link(OTHER), link(HOME), goneElsewhere(CAMPAIGN), goneElsewhere(OTHER)]],
    ['the one before, then this one', [link(OTHER), link(CAMPAIGN), goneElsewhere(OTHER), taken]],
  ])('%s: Back and Forward pass over both', async (_how, steps) => {
    for (const tab of TABS) await walks(tab, [...steps, ...PRESSES]);
  });
});

describe('signed in from', () => {
  const BENEATH = ['/', '/auth/login', '/auth/register', '/profile', '/nowhere'];
  it.each(BENEATH)('%s: Back does not show the dashboard twice', async (beneath) => {
    for (const isSlow of [false, true]) {
      const tab = { signedIn: false, cameFromElsewhere: true, isSlow };
      await walks(tab, [link('/auth/login'), signIn, back, forward, back, back], beneath);
      await walks(tab, [type(HOME), signIn, back, forward, back, back], beneath);
    }
  });

  it('the first page, once it was the only one: Back leaves the app', async () => {
    const walk = setOut({ signedIn: false, cameFromElsewhere: true }, '/');
    for (const step of [link('/auth/login'), signIn, back]) await walk.take(step);
    expect(walk.page()).toBe('elsewhere');
    await walk.end();
  });
});

/** Moves the app makes itself: without the browser's list, what is before a page load is not known. */
const isInApp = ({ do: what }: Step) => what !== 'type' && what !== 'reload' && what !== 'sign-in ends';
const WANDERERS: Record<string, { tab: Tab; may?: (step: Step) => boolean }> = {
  'signed in': { tab: {} },
  'signed out': { tab: { signedIn: false } },
  'come from another site': { tab: { cameFromElsewhere: true } },
  'signed out, come from another site': { tab: { cameFromElsewhere: true, signedIn: false } },
  'with a slow server': { tab: { isSlow: true } },
  'signed out, with a slow server': { tab: { isSlow: true, signedIn: false } },
  'in a browser that does not list the pages': { tab: { listsPages: false }, may: isInApp },
  'signed out, in a browser that does not list the pages': { tab: { listsPages: false, signedIn: false }, may: isInApp },
  'in a browser that does not list the pages, which are loaded too': { tab: { listsPages: false } },
};
const SEEDS = [1, 2, 3, 4, 5, 6];
const WALKS_A_SEED = 60;

describe.each(Object.entries(WANDERERS))('%s', (_who, { tab, may }) => {
  it.each(SEEDS)('sixty walks from seed %i keep to it', async (seed) => {
    const random = numbersFrom(seed);
    for (let walked = 0; walked < WALKS_A_SEED; walked += 1) {
      const wrong = await wander(random, tab, may);
      if (wrong) throw new Error(`Walk ${walked}, ${String(wrong.error)}\n${JSON.stringify(wrong.steps)}`);
    }
  });
});
