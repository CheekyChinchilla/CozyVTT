import { expect, it, vi, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { goOnceAnswered } from '@/services/unsavedWork';
import ShownOnceGuard from '../ShownOnceGuard';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

// The wait for the server's answer ended twice, the second time by a timer
// that could still run once the page was gone.
it('leaves no timer behind once the secret has come', () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const guard = (making: boolean, showing: boolean) => <MemoryRouter><ShownOnceGuard making={making} showing={showing} what="the API key" /></MemoryRouter>;
  const view = render(guard(true, false));
  const go = vi.fn();
  goOnceAnswered(go);
  const before = vi.getTimerCount();
  view.rerender(guard(false, true));
  expect(vi.getTimerCount()).toBe(before);
  expect(go).not.toHaveBeenCalled();
});
