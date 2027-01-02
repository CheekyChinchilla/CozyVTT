/**
 * A map the server could not read for its changes (503) is asked for again, a
 * few times, before the page takes it as a load that failed.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InternalAxiosRequestConfig } from 'axios';
import { api } from '@/services/api';

const answers = vi.hoisted(() => ({ next: [] as Array<number | 'no answer'>, asked: [] as string[] }));
vi.mock('axios', async (original) => {
  const { default: axios, ...rest } = await original<typeof import('axios')>();
  const { AxiosError } = rest;
  const adapter = (config: InternalAxiosRequestConfig) => {
    answers.asked.push(config.url ?? '');
    const status = answers.next.shift() ?? 200;
    if (status === 'no answer') return Promise.reject(new AxiosError('Network Error', 'ERR_NETWORK', config, {}));
    const response = { status, statusText: '', headers: {}, config, data: status === 200 ? { map: { id: 'crypt' }, spiritVisible: true } : { message: 'Try again in a moment.' } };
    return status === 200 ? Promise.resolve(response) : Promise.reject(new AxiosError(`Status ${status}`, undefined, config, {}, response));
  };
  return { ...rest, default: Object.assign(Object.create(axios) as typeof axios, { create: (config: object) => axios.create({ ...config, adapter }) }) };
});

beforeEach(() => {
  vi.useFakeTimers();
  answers.next = [];
  answers.asked = [];
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Ask for a map, and what came of it once nothing is left to wait for. */
async function load() {
  const loaded = api.getMap('table', 'crypt').then(({ map }) => map.id, (err: { response?: { status: number } }) => err.response?.status ?? 'no answer');
  await vi.runAllTimersAsync();
  return loaded;
}

describe('a map that kept changing while the server read it', () => {
  it('is asked for again until it is answered', async () => {
    answers.next = [503, 503, 200];
    expect(await load()).toBe('crypt');
    expect(answers.asked).toEqual(Array(3).fill('/api/campaigns/table/maps/crypt'));
  });

  it('is asked for after a pause, longer each time', async () => {
    answers.next = [503, 503, 503, 200];
    const loaded = api.getMap('table', 'crypt');
    const asked: number[] = [];
    for (const ms of [0, 999, 1, 1999, 1, 3999, 1]) {
      await vi.advanceTimersByTimeAsync(ms);
      asked.push(answers.asked.length);
    }
    expect(asked).toEqual([1, 1, 2, 2, 3, 3, 4]);
    expect((await loaded).map.id).toBe('crypt');
  });

  it('is given up on after the third time', async () => {
    answers.next = [503, 503, 503, 503, 200];
    expect(await load()).toBe(503);
    expect(answers.asked).toHaveLength(4);
  });

  it.each([404, 429, 500, 'no answer'] as const)('is not asked for again after %s', async (status) => {
    answers.next = [status, 200];
    expect(await load()).toBe(status);
    expect(answers.asked).toHaveLength(1);
  });
});
