/**
 * A token whose add got no answer may be on the map all the same, or come there
 * yet. Adding it again is then the same wish and is sent under the same name, by
 * which the server adds it once; any other add is a wish of its own.
 */

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '@/services/api';
import type { CreateTokenRequest } from '@/types';

/** What each request is answered, in the order they are sent: a status, or null for no answer. */
let answers: Array<number | null> = [];
let sent: CreateTokenRequest[] = [];

class Answered {
  timeout = 0;
  withCredentials = false;
  readyState = 4;
  status = 0;
  statusText = '';
  responseURL = '';
  response = '{"token":{"id":"t1"}}';
  responseText = this.response;
  upload = { addEventListener: () => {} };
  ontimeout: (() => void) | null = null;
  onloadend: (() => void) | null = null;
  open(): void {}
  setRequestHeader(): void {}
  getAllResponseHeaders(): string { return 'content-type: application/json'; }
  addEventListener(): void {}
  abort(): void {}
  send(body: string): void {
    sent.push(JSON.parse(body) as CreateTokenRequest);
    const status = answers.shift() ?? null;
    queueMicrotask(() => {
      if (status === null) { this.ontimeout?.(); return; }
      this.status = status;
      this.onloadend?.();
    });
  }
}

const GOBLIN: CreateTokenRequest = { name: 'Goblin', imageUrl: '', position: { x: 3, y: 3 }, autoPlace: true };
/** Adds a token to a map; what it is told does not matter here. */
const add = (changes: Partial<CreateTokenRequest> = {}, mapId = 'm1') => api.addToken('c1', mapId, { ...GOBLIN, ...changes }).catch(() => null);
const names = () => sent.map(({ clientId }) => clientId);

beforeEach(() => {
  vi.stubGlobal('XMLHttpRequest', Answered);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  [answers, sent] = [[], []];
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([['no answer', null], ['a proxy that gave up', 504], ['a failure', 500]])('an add that got %s is sent again under its name, wherever it is put this time', async (_what, status) => {
  answers = [status, 201, 201];
  await add();
  await add({ position: { x: 7, y: 1 } });
  await add();
  const [first, again, next] = names();
  expect(first).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
  expect(again).toBe(first);
  expect(next).not.toBe(first);
});

it('and so on until it is answered', async () => {
  answers = [null, null, null, 201];
  for (let tries = 0; tries < 4; tries += 1) await add();
  expect(names()[0]).toBeDefined();
  expect(new Set(names()).size).toBe(1);
});

it('one that was made or refused is over, and the next is another', async () => {
  answers = [201, 400, 201];
  for (let adds = 0; adds < 3; adds += 1) await add();
  expect(new Set(names()).size).toBe(3);
});

it('another token, or the same on another map, is another wish', async () => {
  answers = [null, null, null, 201, 201, 201];
  await add();
  await add({ name: 'Ogre' });
  await add({}, 'm2');
  expect(new Set(names()).size).toBe(3);
  const [goblin, ogre, elsewhere] = names();
  await add({}, 'm2');
  await add({ name: 'Ogre' });
  await add();
  expect(names().slice(3)).toEqual([elsewhere, ogre, goblin]);
});

it('two of one token sent together, and both lost, are two still when they are sent again', async () => {
  answers = [null, null, 201, 201];
  await Promise.all([add(), add()]);
  await Promise.all([add(), add()]);
  const [one, two, ...again] = names();
  expect(one).not.toBe(two);
  expect([...again].sort()).toEqual([one, two].sort());
});

it('one from minutes ago, which the server has made by now or never will, is not taken up', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  answers = [null, 201];
  await add();
  vi.setSystemTime(Date.now() + 6 * 60_000);
  await add();
  expect(names()[1]).not.toBe(names()[0]);
});
