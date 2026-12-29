/**
 * Long work that waits its turn keeps the map it was read from and what it has
 * done of it so far, so only so many pieces wait with either: any other is
 * begun again, from its read, once there is room.
 */

import { setFlagsFromString } from 'v8';
import { runInNewContext } from 'vm';
import type { Token } from '../../websocket/shared';
import * as inSteps from '../inSteps';
import { inRoom, longWork, piecesWaiting, READING, ROOMS } from '../longWork';
import type * as raycasting from '../raycasting';
import { tokensAndLightsSentTo } from '../spirit-layer';
import { TURN_KEPT } from '../turnQueue';
import { within } from '../within';

// A campaign is named by its owner and a number: ash-1 is of ash.
jest.mock('../campaignOwner', () => ({ ownerOf: async (campaignId: string) => campaignId.split('-')[0] }));

/** The casts begun, none of which is kept for being listed here. A spy would keep each: it notes what it answered. */
const mockCasts: Array<{ cast: WeakRef<object>; isOver: boolean }> = [];
jest.mock('../raycasting', () => {
  const real = jest.requireActual<typeof raycasting>('../raycasting');
  return {
    ...real,
    *visibilityInSteps(...asked: Parameters<typeof real.visibilityInSteps>) {
      const made = real.visibilityInSteps(...asked);
      const known = { cast: new WeakRef(made), isOver: false };
      mockCasts.push(known);
      const cast = yield* made;
      known.isOver = true;
      return cast;
    },
  };
});

/** Every piece waits its turn, however short. */
beforeEach(() => { jest.replaceProperty(inSteps.THREAD_HELD, 'atMostMs', 0); });
afterEach(() => { jest.restoreAllMocks(); });

const wait = (ms = 0) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/** Pieces of a few steps each, which count how many have been read and are not done, of each owner and in all. */
function watched() {
  const now = new Map<string, number>();
  const seen = { most: 0, mostOf: new Map<string, number>(), reads: new Map<string, number>(), done: Array<string>() };
  const ask = (campaignId: string, name = campaignId) => inRoom(campaignId, async (workOut) => {
    const owner = campaignId.split('-')[0];
    seen.reads.set(name, (seen.reads.get(name) ?? 0) + 1);
    now.set(owner, (now.get(owner) ?? 0) + 1);
    try {
      const made = await workOut((function* () {
        for (let step = 0; step < 10; step += 1) {
          yield;
          // Those with no room have let go by the second step.
          seen.mostOf.set(owner, Math.max(seen.mostOf.get(owner) ?? 0, now.get(owner) ?? 0));
          seen.most = Math.max(seen.most, [...now.values()].reduce((sum, theirs) => sum + theirs, 0));
        }
        return `${name} made`;
      })());
      seen.done.push(name);
      return made;
    } finally {
      now.set(owner, (now.get(owner) ?? 0) - 1);
    }
  });
  return { seen, ask };
}

it('waits with what it read for as many of one owner’s as there is room for, whichever campaigns of theirs, and each is done', async () => {
  const { seen, ask } = watched();
  const campaigns = Array.from({ length: 12 }, (_, i) => `ash-${i}`);
  expect(await Promise.all(campaigns.map((id) => ask(id)))).toEqual(campaigns.map((id) => `${id} made`));
  expect(seen.mostOf.get('ash')).toBe(ROOMS.ofOwner);
  // Nothing is read again while there is no room for it.
  expect(Math.max(...seen.reads.values())).toBe(2);
});

it('waits with it for so many in all, and people have room by turns', async () => {
  const { seen, ask } = watched();
  const owners = ['ash', 'elm', 'fir', 'oak', 'yew', 'bay'];
  await Promise.all(owners.flatMap((owner) => [1, 2, 3].map((n) => ask(`${owner}-${n}`))));
  expect(seen.done).toHaveLength(18);
  expect(seen.most).toBe(ROOMS.inAll);
  // Those of the last two there was no room for are done before a third of anybody's.
  const third = Math.min(...owners.map((owner) => seen.done.indexOf(`${owner}-3`)));
  expect(seen.done.slice(0, third)).toEqual(expect.arrayContaining(['yew-1', 'bay-1']));
});

it('does not wait for room where it is done in the time a short piece has', async () => {
  jest.restoreAllMocks();
  const { seen, ask } = watched();
  jest.replaceProperty(ROOMS, 'inAll', 0);
  await Promise.all([1, 2, 3, 4].map((n) => ask(`ash-${n}`)));
  expect([...seen.reads.values()]).toEqual([1, 1, 1, 1]);
});

it('gives the room back when it fails, in its work or in what follows', async () => {
  const failing = (then: boolean) => inRoom('ash-1', async (workOut) => {
    await workOut((function* () { yield; if (!then) throw new Error('no such light'); })());
    throw new Error('no such page');
  });
  for (let i = 0; i < ROOMS.inAll; i += 1) await expect(failing(i % 2 === 0)).rejects.toThrow(i % 2 === 0 ? 'no such page' : 'no such light');
  const { ask } = watched();
  expect(await within(1000, 'It', ask('ash-2'))).toBe('ash-2 made');
});

it('gives it back where a read never comes back, and goes no further when it does', async () => {
  jest.replaceProperty(TURN_KEPT, 'atMostMs', 50);
  const work = function* () { yield; return 'made'; };
  let comeBack = () => { /* set below */ };
  let late: Promise<string> | undefined;
  const hung = Array.from({ length: ROOMS.ofOwner }, () => inRoom('ash-1', async (workOut) => {
    await workOut(work());
    await new Promise<void>((resolve) => { comeBack = resolve; });
    late = workOut(work());
    return late;
  }));
  for (const piece of hung) await expect(piece).rejects.toThrow('took longer than');
  const { ask } = watched();
  expect(await within(1000, 'It', ask('ash-2'))).toBe('ash-2 made');
  comeBack();
  await wait();
  await expect(late).rejects.toThrow('It took too long');
});

it('gives it back as soon as whoever asked for it waits no more, though its read never comes back', async () => {
  const asked = Array.from({ length: READING.ofOwner }, () => longWork());
  let reads = 0;
  const hung = asked.map(({ inRoom: inItsRoom }) => inItsRoom('ash-1', () => {
    reads += 1;
    return new Promise<never>(() => { /* a connection that hangs */ });
  }));
  hung.forEach((piece) => { piece.catch(() => { /* never told */ }); });
  await wait(20);
  expect(reads).toBe(READING.ofOwner);
  const { ask } = watched();
  const next = ask('ash-2');
  await wait(20);
  expect(piecesWaiting()).toBe(1);
  asked.forEach(({ leaveOff }) => { leaveOff(); });
  expect(await within(1000, 'It', next)).toBe('ash-2 made');
});

it('counts the time it waits for room as spent on the work', async () => {
  let letGo = () => { /* set below */ };
  const held = new Promise<void>((resolve) => { letGo = resolve; });
  const work = function* () { yield; };
  const others = Array.from({ length: ROOMS.ofOwner }, () => inRoom('ash-1', async (workOut) => { await workOut(work()); await held; }));
  await wait(20);
  const { inRoom: inItsRoom, spentMs } = longWork();
  const asked = within(60, 'It', inItsRoom('ash-2', (workOut) => workOut(work())), spentMs);
  await wait(150);
  letGo();
  await Promise.all([asked, ...others]);
  expect(spentMs()).toBeGreaterThan(100);
});

describe('the grids of the casts that are part done', () => {
  const collect = () => { setFlagsFromString('--expose-gc'); runInNewContext('gc()'); };
  /** Enough walls that a ray goes by the grid, and in each map others, so that none is cast already. */
  const map = (i: number) => ({
    id: `map-${i}`, width: 60, height: 60, gridSize: 50, fogEnabled: false, fogData: null, lightingEnabled: true, globalIllumination: true, lights: [],
    wallSegments: Array.from({ length: 300 }, (_, w) => ({ id: `w${w}`, x1: 5 * w, y1: 100 + i, x2: 5 * w + 40, y2: 160 + i, type: 'wall' })),
    tokens: ['mine', 'rat'].map((id, at): Token => ({
      id, name: id, imageUrl: '', position: { x: 10 + at, y: 10 }, size: { width: 1, height: 1 }, layer: 'token', visible: true, controlledBy: at ? null : 'user-a', rotation: 0, conditions: [], metadata: {},
    })),
  });

  /** Twenty players' sight asked for at once, each of another campaign of one owner's: the most half-done casts in memory at any time. */
  async function mostHeld(first: number): Promise<number> {
    // One step, in which its grid is made, and a piece of more than that waits.
    jest.replaceProperty(inSteps.THREAD_HELD, 'atMostMs', 0.001);
    mockCasts.length = 0;
    let [most, going] = [0, true];
    const watching = (async () => {
      for (let begun = 1; going;) {
        await wait();
        // Collecting takes a while, so for every few that are begun.
        if (mockCasts.length < begun) continue;
        begun = mockCasts.length + 5;
        collect();
        most = Math.max(most, mockCasts.filter(({ cast, isOver }) => !isOver && cast.deref() !== undefined).length);
      }
    })();
    const seen = await Promise.all(Array.from({ length: 20 }, (_, i) => inRoom(`ash-${i}`, async (workOut) => {
      const { tokens } = await workOut(tokensAndLightsSentTo(map(first + i), 'PLAYER', false, 'user-a'));
      return tokens.length;
    })));
    going = false;
    await watching;
    expect(seen).toEqual(seen.map(() => 2));
    return most;
  }

  it('are as many as there is room for, and one that is only begun, however many are asked for', async () => {
    expect(await mostHeld(0)).toBeLessThanOrEqual(ROOMS.ofOwner + 1);
    jest.restoreAllMocks();
    // The count is of what is held: with room for all of them, all are.
    for (const what of ['ofOwner', 'inAll'] as const) jest.replaceProperty(ROOMS, what, 100);
    expect(await mostHeld(100)).toBeGreaterThan(10);
  }, 30_000);
});
