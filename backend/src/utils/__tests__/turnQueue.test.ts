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

it('is had by one sender after another, each their own in the order they came', async () => {
  const turns = createTurnQueue();
  expect(await orderOf(turns, ['player', 'player', 'player', 'player', 'gm', 'gm', 'other'])).toEqual([
    'player 0', 'gm 4', 'other 6', 'player 1', 'gm 5', 'player 2', 'player 3',
  ]);
  expect([turns.isTaken('map'), turns.waitingFor('map')]).toEqual([false, 0]);
});

it('comes after one of theirs to a sender who goes on asking, however many one other has waiting', async () => {
  const turns = createTurnQueue();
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
  expect(most).toBeLessThanOrEqual(1);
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
