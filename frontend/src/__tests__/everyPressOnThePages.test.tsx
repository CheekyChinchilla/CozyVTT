/**
 * Presses every control of the pages beside the campaign's, in every window it
 * opens, as the whole app draws them: with every list read, and with each
 * refused until its Try again is pressed, or in the windows only. What there is
 * to press is read off the screen, so a control added later is pressed with
 * nothing added here.
 *
 * After each press the keyboard is on something, also where the press took the
 * control away; and no list is said to be empty where it could not be read.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { closeApp, standIns } from '@/test/pressing';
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

const SHARES = sharesOf([['/dashboard', 4], ['/characters', 4], ['/documents', 4], ['/assets', 4], ['/character-templates', 3], ['/profile', 6], ['/admin', 8]]);

describe.each(['never', 'at first', 'in windows', 'as it is changed'] as const)('every press, with the server refusing %s', (refused) => {
  it.each(SHARES)('leaves nothing wrong on %s, %j', async (path, share) => {
    expect(await wrongAfterEveryPress(path, share, refused)).toEqual([]);
  }, 60_000);
});

it('has pressed what a list, a window and a refusal each have', () => {
  for (const name of [/Try again/i, /Delete Backup/, /Discard/, /Decline/, /Edit name|Edit/, /Dismiss notification/, /button Read/, /^Assign to Campaign: |^Reassign Character: /]) expect(pressedSoFar).toContainEqual(expect.stringMatching(name));
});
