/**
 * Who may wait in this process for a row someone has, how many, and in what
 * order they ask again.
 */

import { createWaitingRoom, TooManyWaiting, type Place, type WaitingRoom } from '../waitingRoom';

/** Limits on what is kept that no test meets but those of them. */
const ROOMY = { eachBytes: Infinity, allBytes: Infinity };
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
    const room = createWaitingRoom({ each: 3, all: 5, ...ROOMY });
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
    const room = createWaitingRoom({ each: 3, all: 5, ...ROOMY });
    const places = [1, 2, 3].map(() => waitingChange(room, 'ada'));
    for (let n = 0; n < 50; n += 1) expect(refusal(() => room.enter('ada'))).toMatchObject({ limit: 'yours' });
    expect(room.waiting()).toBe(3);
    waitingChange(room, 'bo');
    places[0].leave();
    expect(refusal(() => waitingChange(room, 'ada'))).toBeNull();
  });

  it('refuses one that came in before the limit was reached and finds it reached', () => {
    const room = createWaitingRoom({ each: 2, all: 5, ...ROOMY });
    const places = [1, 2, 3].map(() => room.enter('ada'));
    places[0].waits();
    places[1].waits();
    expect(refusal(() => places[2].waits())).toMatchObject({ limit: 'yours' });
    expect(room.waiting('ada')).toBe(2);
    places[2].leave();
    expect(room.waiting('ada')).toBe(2);
  });

  it('refuses one past the limit of all of them where nobody has more waiting, and still lets a change that need not wait be tried', () => {
    const room = createWaitingRoom({ each: 3, all: 4, ...ROOMY });
    for (const sender of ['ada', 'bo', 'cy', 'di']) waitingChange(room, sender);
    const place = room.enter('ed');
    expect(refusal(() => place.waits())).toMatchObject({ limit: 'everyones' });
    expect(room.waiting()).toBe(4);
  });

  it('has whoever has the most waiting give up their latest for one who has few, until they are even', async () => {
    const room = createWaitingRoom({ each: 6, all: 12, ...ROOMY });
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
    const room = createWaitingRoom({ each: 4, all: 4, ...ROOMY });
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

describe('how much may be kept while it waits', () => {
  const LIMITS = { each: 20, all: 100, eachBytes: 100, allBytes: 250 };
  /** A change of `sender`'s that waits and keeps `bytes`. */
  const keeper = (room: WaitingRoom, sender: string, bytes: number): Place => {
    const place = room.enter(sender, undefined, false, bytes);
    place.waits();
    return place;
  };

  it('refuses one sender past what they may keep, but never their only one', () => {
    const room = createWaitingRoom(LIMITS);
    const large = keeper(room, 'ada', 200);
    expect(refusal(() => keeper(room, 'ada', 1))).toMatchObject({ limit: 'tooLarge' });
    large.leave();
    keeper(room, 'ada', 60);
    keeper(room, 'ada', 40);
    expect(refusal(() => keeper(room, 'ada', 1))).toMatchObject({ limit: 'tooLarge' });
    expect([room.waiting('ada'), room.bytes('ada'), room.bytes()]).toEqual([2, 100, 100]);
  });

  it('gives back what a change kept as it leaves, once', () => {
    const room = createWaitingRoom(LIMITS);
    const [first, second] = [keeper(room, 'ada', 60), keeper(room, 'ada', 40)];
    first.leave();
    first.leave();
    expect([room.bytes('ada'), room.bytes()]).toEqual([40, 40]);
    second.leave();
    expect([room.bytes('ada'), room.bytes(), room.waiting()]).toEqual([0, 0, 0]);
  });

  it('refuses one past what all of them may keep where nobody keeps more', () => {
    const room = createWaitingRoom(LIMITS);
    for (const sender of ['ada', 'bo']) keeper(room, sender, 100);
    expect(refusal(() => keeper(room, 'cy', 100))).toMatchObject({ limit: 'tooLarge' });
    expect([room.waiting(), room.bytes()]).toEqual([2, 200]);
    expect(refusal(() => keeper(room, 'cy', 50))).toBeNull();
  });

  it('has whoever keeps the most give up their largest for one who keeps less', async () => {
    const room = createWaitingRoom(LIMITS);
    const given = (place: Place) => place.pause(100).then(() => 'waited', (error: unknown) => (error instanceof TooManyWaiting ? error.limit : error));
    const ada = [keeper(room, 'ada', 70), keeper(room, 'ada', 20)].map(given);
    const bo = [keeper(room, 'bo', 80), keeper(room, 'bo', 20)].map(given);
    expect(refusal(() => keeper(room, 'cy', 65))).toBeNull();
    expect(await Promise.all([...ada, ...bo])).toEqual(['waited', 'waited', 'tooLarge', 'waited']);
    expect([room.bytes('ada'), room.bytes('bo'), room.bytes('cy'), room.bytes()]).toEqual([90, 20, 65, 175]);
  });

  it('has one give way only to a sender who would keep less, and only where all of it is taken', async () => {
    const room = createWaitingRoom(LIMITS);
    const given = (place: Place) => place.pause(50).then(() => 'waited', (error: unknown) => (error instanceof TooManyWaiting ? error.limit : error));
    const [ada, bo] = [given(keeper(room, 'ada', 100)), given(keeper(room, 'bo', 90))];
    // As much as Ada keeps, and more than there is.
    expect(refusal(() => keeper(room, 'cy', 100))).toMatchObject({ limit: 'tooLarge' });
    const cy = [given(keeper(room, 'cy', 30)), given(keeper(room, 'cy', 30))];
    expect(room.bytes()).toBe(LIMITS.allBytes);
    const di = given(keeper(room, 'di', 1));
    expect(await Promise.all([ada, bo, ...cy, di])).toEqual(['tooLarge', 'waited', 'waited', 'waited', 'waited']);
  });

  it('says that there are too many where there are, however much they keep', () => {
    const room = createWaitingRoom({ ...LIMITS, all: 2 });
    for (const sender of ['ada', 'bo']) keeper(room, sender, 100);
    expect(refusal(() => keeper(room, 'cy', 100))).toMatchObject({ limit: 'everyones' });
  });

  it('has nobody give way for one that would not fit all the same', () => {
    const room = createWaitingRoom({ ...LIMITS, allBytes: 100 });
    for (const [sender, bytes] of [['ada', 13], ['ada', 13], ['bo', 22], ['di', 21], ['ed', 21], ['cy', 10]] as const) keeper(room, sender, bytes);
    // Ada keeps 26 to the 25 Cy would, and giving up 13 of them would leave no room for 15.
    expect(refusal(() => keeper(room, 'cy', 15))).toMatchObject({ limit: 'tooLarge' });
    expect([room.bytes('ada'), room.waiting(), room.bytes()]).toEqual([26, 6, 100]);
  });

  it('counts what one that may never be refused keeps, and has it give way to nobody', () => {
    const room = createWaitingRoom(LIMITS);
    const own = room.enter('ada', undefined, true, 200);
    own.waits();
    expect(room.bytes()).toBe(200);
    expect(refusal(() => keeper(room, 'bo', 60))).toMatchObject({ limit: 'tooLarge' });
    expect(refusal(() => own.waits())).toBeNull();
  });

  it('takes one that is larger than all may keep where nothing else waits', () => {
    const room = createWaitingRoom(LIMITS);
    expect(refusal(() => keeper(room, 'ada', 1_000))).toBeNull();
    expect(refusal(() => keeper(room, 'bo', 10))).toBeNull();
    expect(room.waiting('ada')).toBe(0);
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
    const room = createWaitingRoom({ each: 20, all: 50, ...ROOMY });
    const flood = Array.from({ length: 12 }, () => 'ada');
    expect(await asked(room, [...flood, 'bo', 'cy', 'bo'])).toEqual(['bo', 'cy', 'ada', 'bo', ...flood.slice(2)]);
  });

  it('is one at a time, and given back only once', async () => {
    const room = createWaitingRoom({ each: 5, all: 5, ...ROOMY });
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
    const room = createWaitingRoom({ each: 5, all: 5, ...ROOMY });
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
    const room = createWaitingRoom({ each: 5, all: 5, ...ROOMY });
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
    const room = createWaitingRoom({ each: 5, all: 5, ...ROOMY });
    waitingChange(room, 'ada', 'smith');
    expect(await room.enter('ada', 'baker').first(Date.now())).toBe(true);
    expect(await room.enter('bo', 'smith').first(Date.now())).toBe(true);
    expect(await room.enter('ada').first(Date.now())).toBe(true);
  });

  it('counts those behind one that waits, and refuses the newest past the limit', async () => {
    const room = createWaitingRoom({ each: 3, all: 5, ...ROOMY });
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
    const room = createWaitingRoom({ each: 5, all: 5, ...ROOMY });
    const [first, second, third] = [1, 2, 3].map(() => room.enter('ada', 'smith'));
    first.waits();
    expect(await second.first(Date.now() + 20)).toBe(false);
    second.leave();
    expect(await third.first(Date.now() + 20)).toBe(false);
  });
});
