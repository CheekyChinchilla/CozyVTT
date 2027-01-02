/**
 * What a member's events have worked out of a whole map is worked out one
 * after another, so many wait at most, and it is not begun for somebody who
 * has gone meanwhile.
 */

import { WAITING_AT_MOST } from '../../utils/turnQueue';
import { isRefused, oneForMember, TOO_MANY_WAITING } from '../mapAccess';

/** Work that goes on until it is ended, and says in `begun` that it was begun. */
function work(begun: string[], what: string) {
  let end = () => { /* set below */ };
  const ended = new Promise<string>((resolve) => { end = () => { resolve(what); }; });
  return { does: () => { begun.push(what); return ended; }, end: () => { end(); } };
}
const settled = () => new Promise((resolve) => { setImmediate(resolve); });

it('past so many that wait, one is refused with nothing done, and nobody else’s is', async () => {
  const begun: string[] = [];
  const first = work(begun, 'first');
  const answers = [oneForMember('ada', first.does)];
  await settled();
  for (let i = 0; i < WAITING_AT_MOST; i += 1) answers.push(oneForMember('ada', async () => { begun.push(`waited ${i}`); return `waited ${i}`; }));
  const more = await oneForMember('ada', async () => { begun.push('one more'); return 'one more'; });
  expect(more).toBe(TOO_MANY_WAITING);
  expect(isRefused(more)).toBe(true);
  expect(await oneForMember('ben', async () => 'ben’s')).toBe('ben’s');
  expect(begun).toEqual(['first']);

  first.end();
  const waited = Array.from({ length: WAITING_AT_MOST }, (_, i) => `waited ${i}`);
  expect(await Promise.all(answers)).toEqual(['first', ...waited]);
  expect(begun).toEqual(['first', ...waited]);
  // There is room again.
  expect(await oneForMember('ada', async () => 'after')).toBe('after');
});

it('is not begun for one who has gone by their turn, and the next is', async () => {
  const begun: string[] = [];
  const first = work(begun, 'first');
  let isGone = false;
  const answers = [
    oneForMember('ada', first.does, () => isGone),
    oneForMember('ada', async () => { begun.push('read'); return 'read'; }, () => isGone),
    oneForMember('ada', async () => { begun.push('change'); return 'change'; }),
  ];
  await settled();
  isGone = true;
  first.end();
  const [began, read, change] = await Promise.all(answers);
  expect([began, isRefused(read), change]).toEqual(['first', true, 'change']);
  expect(begun).toEqual(['first', 'change']);
});
