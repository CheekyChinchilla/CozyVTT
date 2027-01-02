/**
 * What many ask for at once is read once, and nobody is answered from a read
 * that had begun before they asked.
 */

import { oneReadAtATime } from '../oneReadAtATime';

/** A read that ends when it is told to, and says how many were begun. */
function reads() {
  const begun: Array<{ end: (answer: string) => void; fail: () => void }> = [];
  const read = () => new Promise<string>((resolve, reject) => { begun.push({ end: resolve, fail: () => reject(new Error('no answer')) }); });
  return { begun, read };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

it('answers all who ask before it begins with one read', async () => {
  const asked = oneReadAtATime<string>();
  const { begun, read } = reads();
  const answers = Promise.all([asked('map', read), asked('map', read), asked('map', read)]);
  await settle();
  expect(begun).toHaveLength(1);
  begun[0].end('first');
  expect(await answers).toEqual(['first', 'first', 'first']);
});

it('gives whoever asks while it runs the next one', async () => {
  const asked = oneReadAtATime<string>();
  const { begun, read } = reads();
  const early = asked('map', read);
  await settle();
  const late = Promise.all([asked('map', read), asked('map', read)]);
  await settle();
  expect(begun).toHaveLength(1);
  begun[0].end('first');
  expect(await early).toBe('first');
  await settle();
  expect(begun).toHaveLength(2);
  begun[1].end('second');
  expect(await late).toEqual(['second', 'second']);
});

it('keeps no answer for whoever asks once it is done', async () => {
  const asked = oneReadAtATime<string>();
  for (const answer of ['first', 'second']) {
    const { begun, read } = reads();
    const got = asked('map', read);
    await settle();
    begun[0].end(answer);
    expect(await got).toBe(answer);
  }
});

it('reads apart what is asked for by another name', async () => {
  const asked = oneReadAtATime<string>();
  const { begun, read } = reads();
  void asked('one', read);
  void asked('two', read);
  await settle();
  expect(begun).toHaveLength(2);
});

it('goes on after a read that failed', async () => {
  const asked = oneReadAtATime<string>();
  const { begun, read } = reads();
  const early = asked('map', read).catch((err: Error) => err.message);
  await settle();
  const late = asked('map', read);
  begun[0].fail();
  expect(await early).toBe('no answer');
  await settle();
  begun[1].end('second');
  expect(await late).toBe('second');
});
