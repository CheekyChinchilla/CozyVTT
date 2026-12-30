/** untilBlockedBy (helpers/lockWaits.ts): what it takes for the wait a test asks about. */

import { prisma } from '../config/database';
import { untilBlockedBy } from './helpers/lockWaits';
import { turnThatIsWaitedFor } from '../services/changeThatWaits';
import { createTurnQueue } from '../utils/turnQueue';

const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/** The id of no session of the database, so that nothing in it waits for this one. */
const NO_SESSION = -1;

afterAll(() => prisma.$disconnect());

it('does not take a change that waited before for the one that was asked for', async () => {
  const turns = createTurnQueue();
  const has = await turns.turnFor('row');
  const waits = () => turnThatIsWaitedFor('someone', turns, 'row', Date.now() + 5_000).then((letGo) => { letGo(); });
  const before = waits();
  let met = false;
  const until = untilBlockedBy(prisma, NO_SESSION, 'the second', 1).then(() => { met = true; });
  await pause(100);
  expect(met).toBe(false);
  const second = waits();
  await until;
  has();
  await Promise.all([before, second]);
});
