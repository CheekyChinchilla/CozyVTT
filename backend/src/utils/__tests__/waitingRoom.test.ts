/**
 * Who may wait in this process for a row someone has, how many, and in what
 * order they ask again.
 */

import { createWaitingRoom, TooManyWaiting, type Place, type WaitingRoom } from '../waitingRoom';

const soon = () => Date.now() + 1_000;
const settle = () => new Promise((resolve) => { setImmediate(resolve); });

/** A change of `sender`'s that waits. */
function waitingChange(room: WaitingRoom, sender: string, line?: string): Place {
  const place = room.enter(sender, line);
  place.waits();
  return place;
}
const refusal = (asked: () => unknown): TooManyWaiting | null => {
  try {
    asked();
    return null;
  } catch (error) {
    if (error instanceof TooManyWaiting) return error;
    throw error;
  }
};

describe('how many may wait', () => {
  it('counts a change once it waits, and until it leaves', () => {
    const room = createWaitingRoom({ each: 3, all: 5 });
    const place = room.enter('ada');
    expect(room.waiting()).toBe(0);
    place.waits();
    place.waits();
    expect([room.waiting('ada'), room.waiting('bo'), room.waiting()]).toEqual([1, 0, 1]);
    place.leave();
    place.leave();
    expect([room.waiting('ada'), room.waiting()]).toEqual([0, 0]);
  });

  it('refuses one sender past their own limit before anything is tried, and nobody else', () => {
    const room = createWaitingRoom({ each: 3, all: 5 });
    const places = [1, 2, 3].map(() => waitingChange(room, 'ada'));
    for (let n = 0; n < 50; n += 1) expect(refusal(() => room.enter('ada'))).toMatchObject({ limit: 'yours' });
    expect(room.waiting()).toBe(3);
    waitingChange(room, 'bo');
    places[0].leave();
    expect(refusal(() => waitingChange(room, 'ada'))).toBeNull();
  });

  it('refuses one that came in before the limit was reached and finds it reached', () => {
    const room = createWaitingRoom({ each: 2, all: 5 });
    const places = [1, 2, 3].map(() => room.enter('ada'));
    places[0].waits();
    places[1].waits();
    expect(refusal(() => places[2].waits())).toMatchObject({ limit: 'yours' });
    expect(room.waiting('ada')).toBe(2);
    places[2].leave();
    expect(room.waiting('ada')).toBe(2);
  });

  it('refuses one past the limit of all of them where nobody has more waiting, and still lets a change that need not wait be tried', () => {
    const room = createWaitingRoom({ each: 3, all: 4 });
    for (const sender of ['ada', 'bo', 'cy', 'di']) waitingChange(room, sender);
    const place = room.enter('ed');
    expect(refusal(() => place.waits())).toMatchObject({ limit: 'everyones' });
    expect(room.waiting()).toBe(4);
  });

  it('has whoever has the most waiting give up their latest for one who has few, until they are even', async () => {
    const room = createWaitingRoom({ each: 6, all: 12 });
    const flood = ['ada', 'bo'].flatMap((sender) => Array.from({ length: 6 }, () => waitingChange(room, sender)));
    const paused = flood.map((place) => place.pause(300).then(() => 'waited', (error: unknown) => (error instanceof TooManyWaiting ? error.limit : error)));
    const few = Array.from({ length: 6 }, () => refusal(() => waitingChange(room, 'cy')));
    expect(few.map((refused) => refused === null)).toEqual([true, true, true, true, false, false]);
    expect([room.waiting('ada'), room.waiting('bo'), room.waiting('cy'), room.waiting()]).toEqual([4, 4, 4, 12]);
    // Told at once that it was theirs that were too many, and only of the latest.
    expect(await Promise.all(paused)).toEqual([...Array(4).fill('waited'), 'yours', 'yours', ...Array(4).fill('waited'), 'yours', 'yours']);
    for (const place of flood) place.leave();
    expect([room.waiting('ada'), room.waiting('bo'), room.waiting()]).toEqual([0, 0, 4]);
  });

  it('has one give way wherever it waits, and none that may never be refused', async () => {
    const outcome = (work: Promise<unknown>) => work.then(() => 'went on', (error: unknown) => (error instanceof TooManyWaiting ? 'gave way' : error));
    const room = createWaitingRoom({ each: 4, all: 4 });
    const own = room.enter('ada', undefined, true);
    own.waits();
    const [asking, first, second] = [room.enter('ada'), room.enter('ada', 'smith'), room.enter('ada', 'smith')];
    asking.waits();
    first.waits();
    const release = await asking.turn(soon());
    const [turn, behind] = [outcome(first.turn(soon())), outcome(second.first(soon()))];
    await settle();
    expect(room.waiting('ada')).toBe(4);
    waitingChange(room, 'bo');
    expect(await behind).toBe('gave way');
    waitingChange(room, 'bo');
    expect(await turn).toBe('gave way');
    // Two each: nobody gives way to a third, nor would the one that may not be refused.
    expect(refusal(() => waitingChange(room, 'bo'))).toMatchObject({ limit: 'everyones' });
    waitingChange(room, 'cy');
    release?.();
    expect(refusal(() => asking.waits())).toMatchObject({ limit: 'yours' });
    expect([room.waiting('ada'), room.waiting()]).toEqual([1, 4]);
    expect(refusal(() => own.waits())).toBeNull();
  });
});

describe('whose turn it is to ask', () => {
  /** Those that wait ask one after another: who asked, in order. */
  async function asked(room: WaitingRoom, senders: string[]): Promise<string[]> {
    const order: string[] = [];
    const places = senders.map((sender) => waitingChange(room, sender));
    const giveBack = await places[0].turn(soon());
    const rest = places.slice(1).map(async (place, n) => {
      const release = await place.turn(soon());
      order.push(senders[n + 1]);
      await settle();
      release?.();
    });
    await settle();
    expect(order).toEqual([]);
    giveBack?.();
    await Promise.all(rest);
    return order;
  }

  it('goes round the senders, however many changes one of them has', async () => {
    const room = createWaitingRoom({ each: 20, all: 50 });
    const flood = Array.from({ length: 12 }, () => 'ada');
    expect(await asked(room, [...flood, 'bo', 'cy', 'bo'])).toEqual(['bo', 'cy', 'ada', 'bo', ...flood.slice(2)]);
  });

  it('is one at a time, and given back only once', async () => {
    const room = createWaitingRoom({ each: 5, all: 5 });
    const [first, second, third] = ['ada', 'bo', 'cy'].map((sender) => waitingChange(room, sender));
    const release = await first.turn(soon());
    let turns = 0;
    const others = [second, third].map((place) => place.turn(soon()).then((given) => { turns += 1; return given; }));
    release?.();
    release?.();
    await settle();
    expect(turns).toBe(1);
    (await others[0])?.();
    (await others[1])?.();
    expect(turns).toBe(2);
  });

  it('is not waited for longer than the change may wait, and goes to the next one then', async () => {
    const room = createWaitingRoom({ each: 5, all: 5 });
    const [first, second, third] = ['ada', 'bo', 'cy'].map((sender) => waitingChange(room, sender));
    const release = await first.turn(soon());
    const late = second.turn(Date.now() + 20);
    const next = third.turn(soon());
    expect(await late).toBeNull();
    release?.();
    expect(await next).toEqual(expect.any(Function));
  });
});

describe('a line of changes', () => {
  it('is made in the order it came in, each once the one before it has left', async () => {
    const room = createWaitingRoom({ each: 5, all: 5 });
    const places = [1, 2, 3].map(() => room.enter('ada', 'smith'));
    const order: number[] = [];
    const firsts = places.map((place, n) => place.first(soon()).then((given) => { order.push(n); return given; }));
    await settle();
    expect(order).toEqual([0]);
    places[0].leave();
    await settle();
    expect(order).toEqual([0, 1]);
    places[1].leave();
    expect(await Promise.all(firsts)).toEqual([true, true, true]);
    expect(room.waiting()).toBe(0);
  });

  it('keeps no other line, and nobody else, waiting', async () => {
    const room = createWaitingRoom({ each: 5, all: 5 });
    waitingChange(room, 'ada', 'smith');
    expect(await room.enter('ada', 'baker').first(Date.now())).toBe(true);
    expect(await room.enter('bo', 'smith').first(Date.now())).toBe(true);
    expect(await room.enter('ada').first(Date.now())).toBe(true);
  });

  it('counts those behind one that waits, and refuses the newest past the limit', async () => {
    const room = createWaitingRoom({ each: 3, all: 5 });
    const places = Array.from({ length: 6 }, () => room.enter('ada', 'smith'));
    const answers = places.map((place) => place.first(soon()).then((given) => given, (error: unknown) => (error instanceof TooManyWaiting ? 'refused' : error)));
    places[0].waits();
    expect(await Promise.all(answers.slice(3))).toEqual(['refused', 'refused', 'refused']);
    expect(room.waiting('ada')).toBe(3);
    for (const place of places.slice(3)) place.leave();
    // One refused has not let those after it past the first.
    places[0].leave();
    expect(await answers[1]).toBe(true);
    places[1].leave();
    expect(await answers[2]).toBe(true);
    places[2].leave();
    expect(room.waiting()).toBe(0);
  });

  it('does not let a change past the first where the one between them gave up', async () => {
    const room = createWaitingRoom({ each: 5, all: 5 });
    const [first, second, third] = [1, 2, 3].map(() => room.enter('ada', 'smith'));
    first.waits();
    expect(await second.first(Date.now() + 20)).toBe(false);
    second.leave();
    expect(await third.first(Date.now() + 20)).toBe(false);
  });
});
