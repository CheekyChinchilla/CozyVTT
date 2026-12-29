/**
 * Turns by key: who has the next one where many wait, and what becomes of one
 * that is not waited for any more.
 */

import { createTurnQueue, type TurnQueue } from '../turnQueue';

/** Has each of `senders` ask for the turn of a key someone has, the GM as such, and says in what order they had it. */
async function orderOf(turns: TurnQueue, senders: string[]): Promise<string[]> {
  const had: string[] = [];
  const release = await turns.askFor('map', 'before').turn;
  const all = senders.map((sender, n) => turns.askFor('map', sender, sender === 'gm').turn.then((letGo) => { had.push(`${sender} ${n}`); letGo(); }));
  expect(turns.waitingFor('map')).toBe(senders.length);
  release();
  await Promise.all(all);
  return had;
}

it('is had in the order they came, whoever sent them, while nobody has more than a few waiting', async () => {
  const turns = createTurnQueue(3);
  expect(await orderOf(turns, ['gm', 'gm', 'player', 'gm', 'other', 'player'])).toEqual(['gm 0', 'gm 1', 'player 2', 'gm 3', 'other 4', 'player 5']);
});

it('is had by whoever comes after the few a sender may have ahead, and then by the rest of theirs', async () => {
  const turns = createTurnQueue(3);
  expect(await orderOf(turns, ['player', 'player', 'player', 'player', 'player', 'friend', 'player', 'other'])).toEqual([
    'player 0', 'player 1', 'player 2', 'friend 5', 'other 7', 'player 3', 'player 4', 'player 6',
  ]);
  expect([turns.isTaken('map'), turns.waitingFor('map')]).toEqual([false, 0]);
});

it('is had by the GM after three turns of others at most, however many of them wait, and by them between the GM\'s', async () => {
  const turns = createTurnQueue(3);
  const others = ['ada', 'bo', 'cy', 'di'].flatMap((sender) => [sender, sender, sender]);
  expect(await orderOf(turns, [...others, 'gm', 'gm', 'gm', 'gm', 'gm'])).toEqual([
    // The one that had the turn, and these two.
    'ada 0', 'ada 1', 'gm 12', 'gm 13', 'gm 14',
    'ada 2', 'bo 3', 'bo 4', 'gm 15', 'gm 16', 'bo 5',
    ...others.slice(6).map((sender, n) => `${sender} ${n + 6}`),
  ]);
  expect([turns.isTaken('map'), turns.waitingFor('map')]).toEqual([false, 0]);
});

it('is had by one who goes ahead after any other who does, and with what they sent before as nobody who does', async () => {
  const turns = createTurnQueue(3);
  const had: string[] = [];
  const release = await turns.askFor('map', 'before').turn;
  const all = [['ada', false], ['gm', false], ['ada', false], ['bo', false], ['bo', false], ['gm', false], ['gm', true], ['next gm', true], ['next gm', true]] as const;
  const waiting = all.map(([sender, goesAhead], n) => turns.askFor('map', sender, goesAhead).turn.then((letGo) => { had.push(`${sender} ${n}`); letGo(); }));
  release();
  await Promise.all(waiting);
  expect(had).toEqual(['ada 0', 'gm 1', 'ada 2', 'gm 5', 'gm 6', 'next gm 7', 'next gm 8', 'bo 3', 'bo 4']);
});

it('goes to the next of a sender\'s who has many as one of theirs leaves the line', async () => {
  const turns = createTurnQueue(2);
  const had: number[] = [];
  const release = await turns.askFor('map', 'gm').turn;
  const asked = [0, 1, 2, 3].map((n) => {
    const { turn, giveUp } = turns.askFor('map', 'player');
    void turn.then((letGo) => { had.push(n); letGo(); });
    return giveUp;
  });
  asked[0]();
  asked[3]();
  expect(turns.waitingFor('map')).toBe(2);
  release();
  await new Promise((resolve) => { setImmediate(resolve); });
  expect([had, turns.isTaken('map')]).toEqual([[1, 2], false]);
});

it('is had by one sender after another where each may have one ahead, their own in the order they came', async () => {
  const turns = createTurnQueue(1);
  expect(await orderOf(turns, ['player', 'player', 'player', 'player', 'gm', 'gm', 'other'])).toEqual([
    'player 0', 'gm 4', 'other 6', 'player 1', 'gm 5', 'player 2', 'player 3',
  ]);
  expect([turns.isTaken('map'), turns.waitingFor('map')]).toEqual([false, 0]);
});

it.each([1, 3])('comes after %i of theirs at most to a sender who goes on asking, however many one other has waiting', async (few) => {
  const turns = createTurnQueue(few);
  const release = await turns.askFor('map', 'player').turn;
  let [ahead, most] = [0, 0];
  const flood = Array.from({ length: 100 }, () => turns.askFor('map', 'player').turn.then((letGo) => { ahead += 1; letGo(); }));
  const gm = (async () => {
    for (let n = 0; n < 20; n += 1) {
      ahead = 0;
      const letGo = await turns.askFor('map', 'gm').turn;
      most = Math.max(most, ahead);
      letGo();
    }
  })();
  release();
  await Promise.all([gm, ...flood]);
  expect(most).toBeLessThanOrEqual(few);
});

it('is each key\'s own', async () => {
  const turns = createTurnQueue();
  await turns.turnFor('map');
  const release = await turns.turnFor('other map');
  expect([turns.isTaken('map'), turns.isTaken('other map')]).toEqual([true, true]);
  release();
  expect([turns.isTaken('map'), turns.isTaken('other map')]).toEqual([true, false]);
});

it('goes to the next as one that is not waited for any more leaves the line, or has it', async () => {
  const turns = createTurnQueue();
  const release = await turns.askFor('map', 'gm').turn;
  const [one, two, three] = ['player', 'player', 'other'].map((sender) => turns.askFor('map', sender));
  one.giveUp();
  expect(turns.waitingFor('map')).toBe(2);
  release();
  // Twice hands on no one else's.
  release();
  await two.turn;
  expect(turns.waitingFor('map')).toBe(1);
  two.giveUp();
  two.giveUp();
  (await three.turn)();
  expect([turns.isTaken('map'), turns.waitingFor('map')]).toEqual([false, 0]);
});
