/**
 * A request the server does not answer in time says so in words a person can
 * use. The HTTP library's own message ("timeout of 30000ms exceeded") was shown
 * as it is wherever a page shows the error of a request that got no answer.
 */

import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/services/api';
import { errorMessage } from '@/utils/errors';

/** A request that is sent and never answered, until the time it was given is over. */
class NeverAnswered {
  static given: number[] = [];
  timeout = 0;
  withCredentials = false;
  readyState = 1;
  status = 0;
  upload = { addEventListener: () => {} };
  ontimeout: (() => void) | null = null;
  open(): void {}
  setRequestHeader(): void {}
  addEventListener(): void {}
  abort(): void {}
  send(): void {
    NeverAnswered.given.push(this.timeout);
    queueMicrotask(() => this.ontimeout?.());
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('a request that got no answer in time says so, and what to do', async () => {
  vi.stubGlobal('XMLHttpRequest', NeverAnswered);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const failure: unknown = await api.updateCharacter('char-1', { data: {} }).then(() => null, (error: unknown) => error);
  expect(NeverAnswered.given).toEqual([30_000]);
  expect(errorMessage(failure)).toBe('The server did not answer in time. Check your connection, then try again.');
});
