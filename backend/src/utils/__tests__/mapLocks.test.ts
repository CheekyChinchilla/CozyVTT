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

  it('is given back when the pages are not told in time, and what is read after that sends nothing', async () => {
    jest.replaceProperty(MAP_TURN_LIMITS, 'tellMs', 100);
    const [mapId, read] = [randomUUID(), pending<void>()];
    const [sent, turns]: [string[], MapTurn[]] = [[], []];
    const refused = pending<unknown>();
    const missed = jest.fn(() => { sent.push('kept'); });
    const first = tellInMapTurn(mapId, {
      tell: async (turn) => {
        turns.push(turn);
        await read.promise;
        try {
          turn.send(() => { sent.push('first'); });
        } catch (error) {
          refused.settle(error);
          throw error;
        }
      },
      missed,
    });
    await tellInMapTurn(mapId, { tell: async (turn) => turn.send(() => { sent.push('second'); }), missed: () => undefined });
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
    const saving = withMapsLocked([mapId], async () => '', { timeout: 50, telling: (saved) => { telling(saved); return { tell, missed }; } });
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
});
