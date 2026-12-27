/**
 * Turns by key: who has the next one where many wait, and what becomes of one
 * that is not waited for any more.
 */

import { createTurnQueue, type TurnQueue } from '../turnQueue';

/** Has each of `senders` ask for the turn of a key someone has, and says in what order they had it. */
async function orderOf(turns: TurnQueue, senders: string[]): Promise<string[]> {
  const had: string[] = [];
  const release = await turns.turnFor('map', 'before');
  const all = senders.map((sender, n) => turns.turnFor('map', sender).then((letGo) => { had.push(`${sender} ${n}`); letGo(); }));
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
  expect(await orderOf(turns, ['player', 'player', 'player', 'player', 'player', 'gm', 'player', 'other'])).toEqual([
    'player 0', 'player 1', 'player 2', 'gm 5', 'other 7', 'player 3', 'player 4', 'player 6',
  ]);
  expect([turns.isTaken('map'), turns.waitingFor('map')]).toEqual([false, 0]);
});

it('goes to the next of a sender\'s who has many as one of theirs leaves the line', async () => {
  const turns = createTurnQueue(2);
  const had: number[] = [];
  const release = await turns.turnFor('map', 'gm');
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
  const release = await turns.turnFor('map', 'player');
  let [ahead, most] = [0, 0];
  const flood = Array.from({ length: 100 }, () => turns.turnFor('map', 'player').then((letGo) => { ahead += 1; letGo(); }));
  const gm = (async () => {
    for (let n = 0; n < 20; n += 1) {
      ahead = 0;
      const letGo = await turns.turnFor('map', 'gm');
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
  const release = await turns.turnFor('map', 'gm');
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
