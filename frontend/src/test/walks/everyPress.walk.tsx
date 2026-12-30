/**
 * Presses every control of every page, in every window it opens, as the whole
 * app draws them: with every list read, with each refused until its Try again
 * is pressed, with those in windows refused, and with every change refused.
 * What there is to press is read off the screen, so a control added later is
 * pressed with nothing added here. everyPress.ts says what is wrong after a
 * press.
 *
 * It takes minutes, so it is run by itself: npm run test:walks.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, waitFor } from '@testing-library/react';
import { registerLeaveGuard } from '@/services/unsavedWork';
import { sharesOf, wrongAfterEveryPress, type Refused } from './everyPress';
import { closeApp, moment, openApp, pressWithKey, reachable, standIns, topWindow } from './pressing';
import { server } from './wholeAppServer';

vi.mock('axios', async (importOriginal) => {
  const original = await importOriginal<typeof import('axios')>();
  original.default.defaults.adapter = (await import('./wholeAppServer')).answer(original.AxiosError);
  return original;
});
vi.mock('@/services/socket', async () => ({ default: (await import('./wholeAppServer')).socket }));
vi.mock('@/services/liveConnectionCheck', () => ({ checkLiveConnection: () => () => undefined }));

beforeAll(async () => { await Promise.all(Object.values(import.meta.glob('/src/pages/**/*Page.tsx')).map((load) => load())); }, 60_000);
beforeEach(() => {
  server.reset();
  standIns();
  vi.spyOn(console, 'error').mockReturnValue(undefined);
  vi.spyOn(console, 'log').mockReturnValue(undefined);
});
afterEach(async () => {
  await closeApp();
  vi.restoreAllMocks();
});

const PAGES = sharesOf([['/dashboard', 4], ['/characters', 4], ['/documents', 4], ['/assets', 4], ['/character-templates', 3], ['/profile', 6], ['/admin', 8]]);
const TABLE = sharesOf([['/campaigns/c-1', 30, { 0: 4, 2: 2, 3: 5, 4: 2, 24: 2, 29: 3 }]]);

describe.each<Refused>(['never', 'at first', 'in windows', 'as it is changed'])('every press, with the server refusing %s', (refused) => {
  it.each(refused === 'in windows' ? PAGES : [...PAGES, ...TABLE])('leaves nothing wrong on %s, %j', async (path, share) => {
    expect(await wrongAfterEveryPress(path, share, refused)).toEqual([]);
  });
});

describe('with work held on the page', () => {
  it.each([...new Set(PAGES.map(([path]) => path))])('leaves %s by no link, button or menu row without asking', async (path) => {
    let questions = 0;
    const release = registerLeaveGuard(async () => { questions += 1; return false; });
    await openApp(path);
    const pressed = new Set<string>();
    const next = () => reachable().find(({ element, name }) => element.matches('button, a, [role="menuitem"], [role="tab"]') && !pressed.has(name) && !element.getAttribute('href')?.startsWith('#'));
    for (let escapes = 0; escapes < 5;) {
      const way = next();
      if (way) {
        escapes = 0;
        pressed.add(way.name);
        await pressWithKey(way.element);
        await moment(10);
        expect(window.location.pathname, way.name).toBe(path);
        expect(server.asked, way.name).not.toContain('post /api/auth/logout');
      } else if (topWindow()) {
        fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
        await moment(10);
        escapes += 1;
      } else break;
    }
    release();
    expect(topWindow()).toBeNull();
    expect(questions).toBeGreaterThan(0);
  });
});

/** The way to each list that comes in parts: `Load more` is pressed at the end of it. */
const IN_PARTS: Record<string, readonly RegExp[]> = {
  'Token Manager': [/^button Token Manager$/],
  'Create Map': [/^button Map Library$/, /button Create Map$/, /button Browse Assets: Map Image$/],
  'Edit Map': [/^button Map Library$/, /button Edit map Cellar \(1 of 2\)$/, /button Browse Assets: Map Image$/],
  'Creature Library': [/^button Creature Library$/],
  'the token editor': [/^button Token Manager$/, /button Edit Goblin \(1 of 2\)$/, /button Add a token image$/],
  'the page': [],
};
const MORE = /button load more\b/i;
const control = (name: RegExp) => {
  const found = reachable().find((one) => name.test(one.name));
  if (!found) throw new Error(`No ${name} among ${reachable().map((one) => one.name).join(', ')}`);
  return found.element;
};

describe.each(Object.entries(IN_PARTS))('Load more in %s', (where, way) => {
  it.each([['pressed once', 0], ['held down past the last part', 12]])('puts the keyboard on the first of what came, %s', async (_how, repeats) => {
    server.held.assets = Array.from({ length: 4 }, (_row, at) => ['MAP', 'TOKEN'].map((type) => ({ ...server.held.assets[0], type, id: `${type}-${at}`, name: `Picture ${at}` }))).flat();
    server.held.creatures = Array.from({ length: 120 }, (_row, at) => ({ ...server.held.creatures[0], id: `creature-${at}`, name: `Creature ${at}` }));
    if (where === 'Creature Library') server.part = 50;
    await openApp('/campaigns/c-1');
    for (const name of way) {
      await pressWithKey(control(name));
      await moment(30);
    }
    const parts = () => [...(topWindow() ?? document).querySelectorAll('button, [data-message-id]')];
    const before = new Set(parts());
    const came = () => parts().filter((one) => !before.has(one));
    await pressWithKey(control(MORE), repeats);
    await waitFor(() => expect(came()).not.toEqual([]));
    await moment(40);
    if (repeats > 0) expect(reachable().filter(({ name }) => MORE.test(name))).toEqual([]);
    expect(document.activeElement).toBe(came()[0]);
  });
});
