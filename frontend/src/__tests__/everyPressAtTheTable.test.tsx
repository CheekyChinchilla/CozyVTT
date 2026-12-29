/**
 * Presses every control of the campaign page, in every window it opens, as the
 * whole app draws them: with every list read, and with each refused until its
 * Try again is pressed. What there is to press is read off the screen, so a
 * control added later is pressed with nothing added here.
 *
 * After each press the keyboard is on something, also where the press took the
 * control away; and no list is said to be empty where it could not be read.
 * Each Load more puts it on the first of what came, in the window it is in.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { waitFor } from '@testing-library/react';
import { closeApp, moment, openApp, pressWithKey, reachable, standIns, topWindow } from '@/test/pressing';
import { pressedSoFar, sharesOf, wrongAfterEveryPress } from '@/test/everyPress';
import { server } from '@/test/wholeAppServer';

vi.mock('axios', async (importOriginal) => {
  const original = await importOriginal<typeof import('axios')>();
  original.default.defaults.adapter = (await import('@/test/wholeAppServer')).answer(original.AxiosError);
  return original;
});
vi.mock('@/services/socket', async () => ({ default: (await import('@/test/wholeAppServer')).socket }));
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

const SHARES = sharesOf([['/campaigns/c-1', 30, { 0: 4, 2: 2, 3: 5, 4: 2, 24: 2, 29: 3 }]]);

describe.each(['never', 'at first', 'as it is changed'] as const)('every press, with the server refusing %s', (refused) => {
  it.each(SHARES)('leaves nothing wrong on %s, %j', async (path, share) => {
    expect(await wrongAfterEveryPress(path, share, refused)).toEqual([]);
  }, 60_000);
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

it('has pressed what a list, a window and a refusal each have, and every Load more there is', () => {
  for (const name of [/Try again/, /Save notes for session/, /Override Strength/, /^Map Library: /, /^Delete .*: button Delete/, /^Invite Player: /, /^Token Manager: button Edit /]) expect(pressedSoFar).toContainEqual(expect.stringMatching(name));
  const inParts = pressedSoFar.filter((name) => MORE.test(name)).map((name) => /^(.*): button/.exec(name)?.[1] ?? 'the page')
    // Its window has the token's name, which the walk types over.
    .map((window) => (/^(?:Goblin|Lantern)$/.test(window) ? 'the token editor' : window));
  expect([...new Set(inParts)].sort()).toEqual(Object.keys(IN_PARTS).sort());
});
