/**
 * What the page draws of an edit of its own is what is stored only once the
 * server has made it. Where one is refused, or gets no answer, what is stored is
 * asked for, once nothing is on its way that the answer might lack, and until it
 * has come.
 */

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ASKED_AGAIN_AFTER_MS, EditsUnderWay } from '../editsUnderWay';

const ask = vi.fn(() => true);
beforeEach(() => { vi.useFakeTimers(); ask.mockReset().mockReturnValue(true); });
afterEach(() => { vi.useRealTimers(); });
const later = (times = 1) => { vi.advanceTimersByTime(times * ASKED_AGAIN_AFTER_MS + 1); };

it('asks for nothing where each edit was made', () => {
  const edits = new EditsUnderWay(ask, false);
  const [one, two] = [edits.sent(), edits.sent()];
  one(true);
  two(true);
  later(3);
  expect(ask).not.toHaveBeenCalled();
});

it('asks once the last on its way is answered, and again until all there is has come', () => {
  const edits = new EditsUnderWay(ask, false);
  const [refused, made] = [edits.sent(), edits.sent()];
  refused(false);
  expect(ask).not.toHaveBeenCalled();
  made(true);
  expect(ask).toHaveBeenCalledTimes(1);
  later(2);
  expect(ask).toHaveBeenCalledTimes(3);
  edits.tookWhole();
  later(2);
  expect(ask).toHaveBeenCalledTimes(3);
});

it('asks once more where what came may be from before an edit drawn meanwhile', () => {
  const edits = new EditsUnderWay(ask, false);
  edits.sent()(false);
  const drawnMeanwhile = edits.sent();
  edits.tookWhole();
  drawnMeanwhile(true);
  expect(ask).toHaveBeenCalledTimes(2);
  edits.tookWhole();
  later();
  expect(ask).toHaveBeenCalledTimes(2);
});

it('and where a whole list of somebody else\'s came while one was on its way', () => {
  const edits = new EditsUnderWay(ask, false);
  const mine = edits.sent();
  edits.tookWhole();
  mine(true);
  expect(ask).toHaveBeenCalledTimes(1);
});

it('and where somebody else changed the same thing meanwhile, and no other', () => {
  const edits = new EditsUnderWay(ask, false);
  const mine = edits.sent(['a wall']);
  edits.heard('another');
  mine(true);
  expect(ask).not.toHaveBeenCalled();
  const again = edits.sent(['a wall']);
  edits.heard('a wall');
  again(true);
  expect(ask).toHaveBeenCalledTimes(1);
});

it('but not of what the page is told of its own edits too', () => {
  const fog = new EditsUnderWay(ask, true);
  const [one, two] = [fog.sent(), fog.sent()];
  one(true);
  fog.tookWhole();
  two(true);
  expect(ask).not.toHaveBeenCalled();
});

it('waits for the next rejoin where it could not ask', () => {
  ask.mockReturnValue(false);
  const edits = new EditsUnderWay(ask, false);
  edits.sent()(false);
  later(3);
  expect(ask).toHaveBeenCalledTimes(1);
});

it('has nothing to do with an answer for a map that was left', () => {
  const edits = new EditsUnderWay(ask, false);
  const [refused, ofTheLast] = [edits.sent(), edits.sent()];
  refused(false);
  edits.reset();
  const onThis = edits.sent();
  ofTheLast(false);
  onThis(true);
  later();
  expect(ask).not.toHaveBeenCalled();
});
