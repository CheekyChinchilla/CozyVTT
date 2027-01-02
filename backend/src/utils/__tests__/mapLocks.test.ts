/**
 * Writers to one map wait their turn before taking a database connection.
 *
 * Every write to a map's tokens, walls, lights or fog runs in a transaction
 * that takes an advisory lock on the map. The lock waits inside the
 * transaction, so every writer queued behind it held a pooled connection
 * while it waited, and a burst of edits to one map could take the whole pool
 * from everyone else. They now queue in this process first, and only the
 * writer whose turn it is opens a transaction.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { prisma } from '../../config/database';
import logger from '../logger';
import { changesWaiting, WaitedTooLong } from '../../services/changeThatWaits';
import { THREAD_HELD, type InSteps } from '../inSteps';
import { MAP_CHANGES_WAITING, MAP_TURN_LIMITS, mapChangesWaiting, tellInMapTurn, withMapsLocked, writersWaitingFor, type MapTurn } from '../mapTokens';
import { TooManyWaiting } from '../waitingRoom';
import { cleanupCampaigns, cleanupUsers, createTestCampaign, createTestUser } from '../../__tests__/helpers/db';
import { soon } from '../../__tests__/helpers/soon';

afterAll(async () => {
  await prisma.$disconnect();
});

/** Counts the transactions open at once while `run` goes. */
async function mostOpenAtOnce(run: () => Promise<unknown>): Promise<number> {
  let open = 0;
  let most = 0;
  const original = prisma.$transaction.bind(prisma) as (...args: unknown[]) => Promise<unknown>;
  const spy = jest.spyOn(prisma, '$transaction').mockImplementation(((...args: unknown[]) => {
    open += 1;
    most = Math.max(most, open);
    return original(...args).finally(() => { open -= 1; });
  }) as never);
  try {
    await run();
  } finally {
    spy.mockRestore();
  }
  return most;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('withMapsLocked', () => {
  it('opens one transaction at a time for writers to the same map', async () => {
    const mapId = randomUUID();
    const order: number[] = [];
    const most = await mostOpenAtOnce(() => Promise.all(
      [0, 1, 2, 3, 4].map((n) => withMapsLocked([mapId], async () => { await pause(20); order.push(n); }))
    ));
    expect(most).toBe(1);
    expect(order).toEqual([0, 1, 2, 3, 4]);
  });

  it('lets writers to different maps run side by side', async () => {
    const most = await mostOpenAtOnce(() => Promise.all(
      [randomUUID(), randomUUID()].map((mapId) => withMapsLocked([mapId], () => pause(40)))
    ));
    expect(most).toBe(2);
  });

  it('lets the next writer go after one fails', async () => {
    const mapId = randomUUID();
    const failed = withMapsLocked([mapId], async () => { throw new Error('refused'); });
    const next = withMapsLocked([mapId], async () => 'ran');
    await expect(failed).rejects.toThrow('refused');
    await expect(next).resolves.toBe('ran');
  });
});

/** A promise, and what settles it. */
function pending<T>() {
  let settle!: (value: T) => void;
  return { promise: new Promise<T>((resolve) => { settle = resolve; }), settle };
}

/** Holds the rows of the given maps, as the update of a game system does, until what it returns is called. */
async function holdRows(mapIds: string[]): Promise<() => Promise<void>> {
  const [held, letGo] = [pending<void>(), pending<void>()];
  const holding = prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Map" WHERE id = ANY(${mapIds}) FOR UPDATE`;
    held.settle();
    await letGo.promise;
  }, { timeout: 15_000 });
  await held.promise;
  return async () => { letGo.settle(); await holding; };
}

describe('maps somebody else has', () => {
  let [ownerId, campaignId]: string[] = [];
  let mapIds: string[];
  beforeAll(async () => {
    ownerId = (await createTestUser({ email: `${randomUUID()}@test.dev` })).id;
    campaignId = (await createTestCampaign(ownerId)).id;
    mapIds = [];
    for (let n = 0; n < 6; n += 1) {
      mapIds.push((await prisma.map.create({ data: { name: `Map ${n}`, campaignId, width: 10, height: 10, gridSize: 50, imageUrl: '', baseLayerUrl: '', annotations: [], tokens: [] } })).id);
    }
  });
  afterAll(async () => {
    await cleanupCampaigns([campaignId]);
    await cleanupUsers([ownerId]);
  });
  afterEach(() => { jest.restoreAllMocks(); });

  it('are waited for with no connection held, and written once, one after another', async () => {
    const letGo = await holdRows(mapIds);
    const written: string[] = [];
    try {
      const writers = mapIds.map((id, n) => withMapsLocked([id], async (tx) => { written.push(id); return tx.map.update({ where: { id }, data: { name: `Written ${n}` } }); }, { sender: `gm-${n}` }));
      // Until each has asked for its map, and gone on waiting without it.
      await soon(() => changesWaiting() === mapIds.length);
      expect(changesWaiting()).toBe(mapIds.length);
      expect(await mostOpenAtOnce(() => pause(300))).toBe(1);
      expect(written).toEqual([]);
      await letGo();
      const names = (await Promise.all(writers)).map(({ name }) => name);
      expect(names).toEqual(mapIds.map((_id, n) => `Written ${n}`));
    } finally {
      await letGo();
    }
    expect([...written].sort()).toEqual([...mapIds].sort());
    expect(changesWaiting()).toBe(0);
  });

  it('are waited for no longer than the change may, whether for its turn or for the map, and nothing is written', async () => {
    const letGo = await holdRows([mapIds[0]]);
    const ran = jest.fn();
    try {
      const until = Date.now() + 300;
      const failures = await Promise.all([0, 1, 2].map(() => withMapsLocked([mapIds[0]], ran, { sender: 'gm', until }).catch((error: unknown) => error)));
      expect(failures.map((failure) => failure instanceof WaitedTooLong)).toEqual([true, true, true]);
      expect(Date.now() - until).toBeLessThan(1000);
    } finally {
      await letGo();
    }
    expect(ran).not.toHaveBeenCalled();
    expect(writersWaitingFor(mapIds[0])).toBe(0);
    await expect(withMapsLocked([mapIds[0]], async () => 'ran')).resolves.toBe('ran');
  });
});

describe('changes that wait for their turn at a map', () => {
  afterEach(() => { jest.restoreAllMocks(); });

  it('are so many of one sender and no more, and leave room for the others', async () => {
    jest.replaceProperty(MAP_CHANGES_WAITING, 'each', 3);
    const [mapId, letGo, ran] = [randomUUID(), pending<void>(), [] as string[]];
    const first = withMapsLocked([mapId], async () => { await letGo.promise; ran.push('first'); }, { sender: 'flooder' });
    const flood = Array.from({ length: 5 }, (_, n) => withMapsLocked([mapId], async () => { ran.push(`flood ${n}`); }, { sender: 'flooder' }).catch((error: unknown) => error));
    const other = withMapsLocked([mapId], async () => { ran.push('other'); }, { sender: 'other' });
    expect(mapChangesWaiting.waiting('flooder')).toBe(3);
    expect(mapChangesWaiting.waiting()).toBe(4);
    letGo.settle();
    const outcomes = await Promise.all(flood);
    await Promise.all([first, other]);
    expect(outcomes.map((outcome) => outcome instanceof TooManyWaiting)).toEqual([false, false, false, true, true]);
    expect(ran).toEqual(['first', 'flood 0', 'flood 1', 'other', 'flood 2']);
    expect(mapChangesWaiting.waiting()).toBe(0);
  });

  it('never cost a table its own because others have all the places there are', async () => {
    const flooders = [1, 2, 3, 4].map((n) => ({ sender: `flooder ${n}`, mapId: randomUUID() }));
    const letGo = pending<void>();
    const holding = flooders.map(({ sender, mapId }) => tellInMapTurn(mapId, { campaignId: 'campaign', tell: () => letGo.promise, missed: () => undefined }).then(() => sender));
    const flood = ({ sender, mapId }: typeof flooders[number]) => withMapsLocked([mapId], async () => 'made', { sender }).catch((error: unknown) => error);
    const flooded = flooders.flatMap((flooder) => Array.from({ length: MAP_CHANGES_WAITING.each }, () => flood(flooder)));
    expect(mapChangesWaiting.waiting()).toBe(MAP_CHANGES_WAITING.all);

    const table = randomUUID();
    let made = 0;
    for (let round = 0; round < 20; round += 1) {
      const three = [1, 2, 3].map(() => withMapsLocked([table], async () => { made += 1; }, { sender: 'gm' }).catch(() => 'refused'));
      // The flood goes on: each takes back any place that came free.
      flooded.push(...flooders.map(flood));
      await Promise.all(three);
    }
    expect(made).toBe(60);
    expect(mapChangesWaiting.waiting()).toBeLessThanOrEqual(MAP_CHANGES_WAITING.all);
    letGo.settle();
    await Promise.all([...holding, ...flooded]);
    expect(mapChangesWaiting.waiting()).toBe(0);
  });

  it('are made in the order they came but for those of one with many, so a GM waits for a few of a player\'s however many the player has ahead', async () => {
    const [mapId, letGo, ran] = [randomUUID(), pending<void>(), [] as string[]];
    const holding = tellInMapTurn(mapId, { campaignId: 'campaign', tell: () => letGo.promise, missed: () => undefined });
    const change = (sender: string) => withMapsLocked([mapId], async () => { ran.push(sender); }, { sender });
    const all = [...Array.from({ length: 40 }, () => change('player')), change('gm'), change('gm')];
    letGo.settle();
    await Promise.all([holding, ...all]);
    expect(ran.slice(0, 6)).toEqual(['player', 'player', 'player', 'gm', 'gm', 'player']);
    expect(ran).toHaveLength(42);
  });

  it('are the GM\'s after three of the others\' at most, however many others there are, told in the map\'s turn or made', async () => {
    const [mapId, letGo, ran] = [randomUUID(), pending<void>(), [] as string[]];
    const holding = tellInMapTurn(mapId, { campaignId: 'campaign', tell: () => letGo.promise, missed: () => undefined });
    const players = Array.from({ length: 30 }, (_, n) => withMapsLocked([mapId], async () => { ran.push('player'); }, { sender: `player ${n % 10}` }));
    const gm = [
      withMapsLocked([mapId], async () => { ran.push('gm'); }, { sender: 'gm', isGm: true }),
      tellInMapTurn(mapId, { campaignId: 'campaign', tell: async () => { ran.push('gm told'); }, missed: () => undefined }, { sender: 'gm', isGm: true }),
    ];
    letGo.settle();
    await Promise.all([holding, ...players, ...gm]);
    expect(ran.slice(0, 5)).toEqual(['player', 'player', 'gm', 'gm told', 'player']);
    expect(ran).toHaveLength(32);
  });

  it('count what a member has told in the map\'s turn, which is kept for later past the limit and once it has waited so long', async () => {
    jest.replaceProperty(MAP_CHANGES_WAITING, 'each', 3);
    jest.replaceProperty(MAP_TURN_LIMITS, 'waitMs', 200);
    const [mapId, letGo, went] = [randomUUID(), pending<void>(), [] as string[]];
    const holding = tellInMapTurn(mapId, { campaignId: 'campaign', tell: () => letGo.promise, missed: () => undefined });
    const telling = (n: number) => tellInMapTurn(mapId, { campaignId: 'campaign', tell: async () => { went.push(`told ${n}`); }, missed: () => { went.push(`kept ${n}`); } }, { sender: 'player' });
    const all = [0, 1, 2, 3, 4].map(telling);
    expect([writersWaitingFor(mapId), mapChangesWaiting.waiting('player')]).toEqual([3, 3]);
    await Promise.all(all.slice(3));
    expect(went).toEqual(['kept 3', 'kept 4']);
    await Promise.all(all);
    expect(went).toEqual(['kept 3', 'kept 4', 'kept 0', 'kept 1', 'kept 2']);
    expect([writersWaitingFor(mapId), mapChangesWaiting.waiting()]).toEqual([0, 0]);
    letGo.settle();
    await holding;
  });

  it('give back the turn they had at one map where they may not wait for another', async () => {
    const [one, two] = [randomUUID(), randomUUID()].sort();
    const letGo = pending<void>();
    const holding = withMapsLocked([two], () => letGo.promise, { sender: 'gm' });
    await expect(withMapsLocked([one, two], async () => 'never', { sender: 'gm', until: Date.now() + 50 })).rejects.toBeInstanceOf(WaitedTooLong);
    await expect(withMapsLocked([one], async () => 'ran', { sender: 'gm' })).resolves.toBe('ran');
    letGo.settle();
    await holding;
  });
});

describe("a map's turn", () => {
  afterEach(() => { jest.restoreAllMocks(); });

  /** A change then has only the time a connection and its transaction are given. */
  const noTimeToWait = () => {
    jest.replaceProperty(MAP_TURN_LIMITS, 'waitMs', 0);
    jest.replaceProperty(MAP_TURN_LIMITS, 'connectMs', 500);
  };

  /** Work of ten steps, which waits for nothing and takes so long in all. */
  function* lasting(ms: number): InSteps<string> {
    for (let i = 0; i < 10; i += 1) {
      const until = performance.now() + ms / 10;
      while (performance.now() < until) { /* the thread is held */ }
      yield;
    }
    return 'worked out';
  }

  it('is held for as long as it takes to work out what the pages are sent, with others seen to meanwhile', async () => {
    jest.replaceProperty(MAP_TURN_LIMITS, 'tellMs', 100);
    jest.replaceProperty(THREAD_HELD, 'atMostMs', 20);
    const [sent, missed]: [string[], jest.Mock] = [[], jest.fn()];
    let others = 0;
    const seenTo = setInterval(() => { others += 1; }, 1);
    await tellInMapTurn(randomUUID(), {
      campaignId: 'campaign',
      tell: async (turn) => {
        const read = await turn.workOut(lasting(400));
        turn.send(() => { sent.push(read); return 'everyone'; });
      },
      missed,
    });
    clearInterval(seenTo);
    expect(sent).toEqual(['worked out']);
    expect(missed).not.toHaveBeenCalled();
    expect(others).toBeGreaterThanOrEqual(5);
  });

  it('is given back all the same where a read after that work never comes back', async () => {
    jest.replaceProperty(MAP_TURN_LIMITS, 'tellMs', 100);
    const missed = jest.fn();
    const began = performance.now();
    await tellInMapTurn(randomUUID(), {
      campaignId: 'campaign',
      tell: async (turn) => {
        await turn.workOut(lasting(200));
        await new Promise(() => undefined);
      },
      missed,
    });
    expect(missed).toHaveBeenCalledTimes(1);
    expect(performance.now() - began).toBeGreaterThanOrEqual(290);
    expect(performance.now() - began).toBeLessThan(900);
  });

  it('is given back when the pages are not told in time, and what is read after that sends nothing', async () => {
    jest.replaceProperty(MAP_TURN_LIMITS, 'tellMs', 100);
    const [mapId, read] = [randomUUID(), pending<void>()];
    const [sent, turns]: [string[], MapTurn[]] = [[], []];
    const refused = pending<unknown>();
    const missed = jest.fn(() => { sent.push('kept'); });
    const first = tellInMapTurn(mapId, {
      campaignId: 'campaign',
      tell: async (turn) => {
        turns.push(turn);
        await read.promise;
        try {
          turn.send(() => { sent.push('first'); return 'everyone'; });
        } catch (error) {
          refused.settle(error);
          throw error;
        }
      },
      missed,
    });
    await tellInMapTurn(mapId, { campaignId: 'campaign', tell: async (turn) => turn.send(() => { sent.push('second'); return 'everyone'; }), missed: () => undefined });
    await first;
    // Kept before anyone else has the turn.
    expect(sent).toEqual(['kept', 'second']);
    read.settle();
    expect(await refused.promise).toEqual(new Error("The map's turn is over, so nothing is sent"));
    expect(sent).toEqual(['kept', 'second']);
    expect(missed).toHaveBeenCalledTimes(1);
    expect(turns.map(({ over }) => over)).toEqual([true]);
  });

  it('is given back when a save does not end, and the pages are told later of one that ends after all', async () => {
    noTimeToWait();
    jest.replaceProperty(MAP_TURN_LIMITS, 'saveMs', 50);
    const [mapId, save] = [randomUUID(), pending<string>()];
    jest.spyOn(prisma, '$transaction').mockImplementationOnce((() => save.promise) as never);
    const [tell, missed, telling] = [jest.fn(), jest.fn(), jest.fn()];
    const saving = withMapsLocked([mapId], async () => '', { timeout: 50, telling: (saved) => { telling(saved); return { campaignId: 'campaign', tell, missed }; } });
    const next = withMapsLocked([mapId], async () => 'ran', { until: Date.now() + 2000 });
    await expect(saving).rejects.toThrow('Saving a change of a map took longer than 0.6 seconds');
    await expect(next).resolves.toBe('ran');
    expect(telling).not.toHaveBeenCalled();
    save.settle('late');
    await pause(0);
    expect(telling).toHaveBeenCalledWith('late');
    expect(missed).toHaveBeenCalledTimes(1);
    expect(tell).not.toHaveBeenCalled();
  });

  it('is given back when a save waits for a lock another process holds, and so is its connection', async () => {
    const [mapId, held, letGo] = [randomUUID(), pending<void>(), pending<void>()];
    const holding = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${mapId}))`;
      held.settle();
      await letGo.promise;
    }, { timeout: 15_000 });
    await held.promise;
    const waitingNow = async () => Number((await prisma.$queryRaw<{ n: bigint }[]>`
      SELECT COUNT(*) AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND objid = (hashtext(${mapId})::bigint & 4294967295)`)[0].n);
    try {
      const until = Date.now() + 300;
      const failures = [0, 1, 2].map(() => withMapsLocked([mapId], async () => 'never', { until }).catch((error: unknown) => error));
      for (const failure of failures) expect(await failure).toBeInstanceOf(WaitedTooLong);
      expect(await waitingNow()).toBe(0);
    } finally {
      letGo.settle();
      await holding;
    }
  });

  it('is told later of a change that is saved though the answer to its save was lost', async () => {
    const mapId = randomUUID();
    const commit = prisma.$transaction.bind(prisma) as (...args: unknown[]) => Promise<unknown>;
    jest.spyOn(prisma, '$transaction').mockImplementationOnce((async (...args: unknown[]) => {
      await commit(...args);
      throw new Error('Connection terminated unexpectedly');
    }) as never);
    const order: string[] = [];
    const saving = withMapsLocked([mapId], async () => 'saved', {
      telling: (saved) => ({ campaignId: 'campaign', tell: async () => { order.push('told'); }, missed: () => { order.push(`kept ${saved}`); } }),
    });
    const next = withMapsLocked([mapId], async () => { order.push('next'); });
    await expect(saving).rejects.toThrow('Connection terminated unexpectedly');
    await next;
    // Before anyone else has the turn.
    expect(order).toEqual(['kept saved', 'next']);
  });

  it('is told nothing of a change that was undone', async () => {
    const telling = jest.fn(() => null);
    await expect(withMapsLocked([randomUUID()], async () => { throw new Error('refused'); }, { telling })).rejects.toThrow('refused');
    expect(telling).not.toHaveBeenCalled();
  });

  it('is not the end of the server where what is told of a late save cannot be worked out', async () => {
    noTimeToWait();
    jest.replaceProperty(MAP_TURN_LIMITS, 'saveMs', 50);
    const save = pending<string>();
    jest.spyOn(prisma, '$transaction').mockImplementationOnce((() => save.promise) as never);
    const logged = jest.spyOn(logger, 'error').mockImplementation(() => logger);
    const unhandled = jest.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const saving = withMapsLocked([randomUUID()], async () => '', { timeout: 50, telling: () => { throw new Error('no such token'); } });
      await expect(saving).rejects.toThrow('took longer');
      save.settle('late');
      await pause(20);
      expect(logged).toHaveBeenCalledWith(expect.stringContaining('could not be worked out'), expect.anything());
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.removeListener('unhandledRejection', unhandled);
    }
  });

  it('says a change is saved once it is, before the pages are told, and not of one whose save was given up on', async () => {
    const [mapId, order]: [string, string[]] = [randomUUID(), []];
    const change = { saved: (what: string) => { order.push(`saved ${what}`); }, telling: () => ({ campaignId: 'campaign', tell: async () => { order.push('told'); }, missed: () => { order.push('kept'); } }) };
    await withMapsLocked([mapId], async () => 'wall', change);
    expect(order).toEqual(['saved wall', 'told']);
    jest.spyOn(prisma, '$transaction').mockImplementationOnce((async (run: (tx: unknown) => Promise<unknown>) => { await run({ $executeRaw: async () => 0, $executeRawUnsafe: async () => 0, $queryRaw: async () => [] }); throw new Error('gone'); }) as never);
    await expect(withMapsLocked([mapId], async () => 'lost', change)).rejects.toThrow('gone');
    expect(order).toEqual(['saved wall', 'told', 'kept']);
  });
});
