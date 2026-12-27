/**
 * A member's requests for a map wait for the one before to be answered, and
 * nobody's wait for anyone else's.
 */

import { EventEmitter } from 'events';
import type { Response } from 'express';
import { oneAfterAnother } from '../oneAfterAnother';
import type { AuthenticatedRequest } from '../rbac';

/** A request as far as the line asks of it, sent by `userId`: whether its turn has come, and what ends it. */
function send(method: string, userId: string | undefined, isGone = false) {
  const res = Object.assign(new EventEmitter(), { destroyed: isGone });
  const sent = { isOn: false, close: () => { res.destroyed = true; res.emit('close'); } };
  void oneAfterAnother({ method, session: { userId } } as unknown as AuthenticatedRequest, res as unknown as Response, () => { sent.isOn = true; });
  return sent;
}
const soon = () => new Promise((resolve) => { setImmediate(resolve); });

it('has each go on once the one before is answered or its sender has gone', async () => {
  const [first, second, third] = [send('GET', 'user-a'), send('GET', 'user-a'), send('GET', 'user-a')];
  await soon();
  expect([first, second, third].map((sent) => sent.isOn)).toEqual([true, false, false]);
  first.close();
  await soon();
  expect([second, third].map((sent) => sent.isOn)).toEqual([true, false]);
  second.close();
  await soon();
  expect(third.isOn).toBe(true);
  third.close();
});

it('keeps nobody waiting for another member, or for a request of another method', async () => {
  const sent = [send('GET', 'user-a'), send('GET', 'user-b'), send('PUT', 'user-a')];
  await soon();
  expect(sent.map(({ isOn }) => isOn)).toEqual([true, true, true]);
  for (const { close } of sent) close();
});

it('has one whose sender left as it waited keep nobody waiting', async () => {
  const [first, gone, last] = [send('GET', 'user-a'), send('GET', 'user-a'), send('GET', 'user-a')];
  await soon();
  gone.close();
  first.close();
  await soon();
  expect(last.isOn).toBe(true);
  last.close();
});

it('lets a request with no sign-in go on, to be refused', async () => {
  const sent = [send('GET', undefined), send('GET', undefined)];
  await soon();
  expect(sent.map(({ isOn }) => isOn)).toEqual([true, true]);
});
