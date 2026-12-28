/**
 * What a page shows is read again once the connection has joined the
 * campaign after that read began, not when the transport comes back: a read
 * made before the socket is in the campaign's room can miss an event sent in
 * between (a pause, say, or a token hidden), and no later event corrects it.
 * That holds for the first join as for each one after it.
 */

import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useOnRejoin } from '../useOnRejoin';

/** Something read from when it is first on the page, as `epoch` joins and with its first read in or not. */
function shown(epoch: number, isRead = true) {
  const catchUp = vi.fn();
  const { rerender } = renderHook((is: { epoch: number; isRead: boolean }) => useOnRejoin(is.epoch, catchUp, is.isRead), { initialProps: { epoch, isRead } });
  return { catchUp, now: (next: number, read = true) => { rerender({ epoch: next, isRead: read }); } };
}

describe('useOnRejoin', () => {
  it('runs on the first join too, where what is shown was read before it', () => {
    const { catchUp, now } = shown(0);
    expect(catchUp).not.toHaveBeenCalled();
    now(1);
    expect(catchUp).toHaveBeenCalledTimes(1);
    now(2);
    expect(catchUp).toHaveBeenCalledTimes(2);
  });

  it.each([1, 3])('does not run for what is first read once join %i is made, and does on the next', (epoch) => {
    const { catchUp, now } = shown(epoch);
    now(epoch);
    expect(catchUp).not.toHaveBeenCalled();
    now(epoch + 1);
    expect(catchUp).toHaveBeenCalledTimes(1);
  });

  it('waits until the first read is in, and runs once then for all the joins meanwhile', () => {
    const { catchUp, now } = shown(0, false);
    now(1, false);
    now(2, false);
    expect(catchUp).not.toHaveBeenCalled();
    now(2);
    expect(catchUp).toHaveBeenCalledTimes(1);
    now(2);
    expect(catchUp).toHaveBeenCalledTimes(1);
  });

  it('runs on the first join of the next campaign, whose joins are counted anew', () => {
    const { catchUp, now } = shown(1);
    now(0, false);
    now(1, false);
    now(1);
    expect(catchUp).toHaveBeenCalledTimes(1);
  });

  it('calls the latest catch-up it was given', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(({ epoch, fn }) => useOnRejoin(epoch, fn), { initialProps: { epoch: 1, fn: first } });
    rerender({ epoch: 2, fn: second });
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
});
