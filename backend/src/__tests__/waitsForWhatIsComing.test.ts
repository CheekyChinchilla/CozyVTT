/**
 * The waits of the test helpers outlast what the server lets a change wait
 * for: a test that gives up sooner reads what a page was sent before the
 * server has made the change, and finds a message missing that comes a moment
 * later.
 */

import { EventEmitter } from 'events';
import type { Socket } from 'socket.io-client';
import { MAP_TURN_LIMITS } from '../utils/mapTokens';
import { Listener } from './helpers/foggedTable';
import { ON_ITS_WAY_MS } from './helpers/soon';
import { waitForEvent } from './helpers/websocket-test-server';

/** The longest a change that is still made has waited: for the map, and for a connection. */
const LATEST_MS = MAP_TURN_LIMITS.waitMs + MAP_TURN_LIMITS.connectMs;

/** A page's connection, as far as these waits use one. */
class Page extends EventEmitter {
  private any: Array<(event: string, data: unknown) => void> = [];

  onAny(listener: (event: string, data: unknown) => void): void {
    this.any.push(listener);
  }

  told(event: string, data: unknown): void {
    this.emit(event, data);
    for (const listener of this.any) listener(event, data);
  }
}

let page: Page;
let client: Socket;
beforeEach(() => {
  jest.useFakeTimers();
  page = new Page();
  client = page as unknown as Socket;
});
afterEach(() => { jest.useRealTimers(); });

it('waits for an event that comes as late as a change may be made', async () => {
  const order = waitForEvent(client, 'initiative.state');
  const outcome = order.then(() => 'came', () => 'given up');
  await jest.advanceTimersByTimeAsync(LATEST_MS);
  page.told('initiative.state', {});
  expect(await outcome).toBe('came');
});

it.each<[string, (listener: Listener) => Promise<unknown>]>([
  ['so many events', (listener) => listener.came(2)],
  ['so many of one name', (listener) => listener.came(1, 'initiative.state')],
  ['what is told of a token', (listener) => listener.toldOf('scout', 1)],
])('waits for %s that come as late', async (_what, wait) => {
  const listener = new Listener(client);
  page.told('map.changed', { mapData: { tokens: [] } });
  let isOver = false;
  const over = wait(listener).then(() => { isOver = true; });
  await jest.advanceTimersByTimeAsync(LATEST_MS);
  expect(isOver).toBe(false);
  page.told('initiative.state', {});
  page.told('token.moved', { tokenId: 'scout', x: 1, y: 1 });
  await jest.advanceTimersByTimeAsync(20);
  expect(isOver).toBe(true);
  await over;
});

it('gives up in the end, so that a test says what is missing', async () => {
  const over = new Listener(client).came(1);
  await jest.advanceTimersByTimeAsync(ON_ITS_WAY_MS + 100);
  await expect(over).resolves.toBeUndefined();
});
