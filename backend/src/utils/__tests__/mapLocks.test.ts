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
import { lockWaitRanOut } from '../errors';
import logger from '../logger';
import { THREAD_HELD, type InSteps } from '../inSteps';
import { MAP_TURN_LIMITS, tellInMapTurn, withMapsLocked, type MapTurn } from '../mapTokens';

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

describe("a map's turn", () => {
  afterEach(() => { jest.restoreAllMocks(); });
  /** A promise, and what settles it. */
  function pending<T>() {
    let settle!: (value: T) => void;
    return { promise: new Promise<T>((resolve) => { settle = resolve; }), settle };
  }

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
    jest.replaceProperty(MAP_TURN_LIMITS, 'saveMs', 50);
    const [mapId, save] = [randomUUID(), pending<string>()];
    jest.spyOn(prisma, '$transaction').mockImplementationOnce((() => save.promise) as never);
    const [tell, missed, telling] = [jest.fn(), jest.fn(), jest.fn()];
    const saving = withMapsLocked([mapId], async () => '', { timeout: 50, telling: (saved) => { telling(saved); return { campaignId: 'campaign', tell, missed }; } });
    const next = withMapsLocked([mapId], async () => 'ran');
    await expect(saving).rejects.toThrow('Saving a change of a map took longer than 0.1 seconds');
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
      jest.replaceProperty(MAP_TURN_LIMITS, 'saveMs', 700);
      const failures = [0, 1, 2].map(() => withMapsLocked([mapId], async () => 'never', { timeout: 300 }).catch((error: unknown) => error));
      for (const failure of failures) expect(lockWaitRanOut(await failure)).toBe(true);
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
    jest.spyOn(prisma, '$transaction').mockImplementationOnce((async (run: (tx: unknown) => Promise<unknown>) => { await run({ $executeRaw: async () => 0, $executeRawUnsafe: async () => 0 }); throw new Error('gone'); }) as never);
    await expect(withMapsLocked([mapId], async () => 'lost', change)).rejects.toThrow('gone');
    expect(order).toEqual(['saved wall', 'told', 'kept']);
  });
});
