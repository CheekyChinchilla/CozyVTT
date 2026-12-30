/**
 * What is worked out for each member of a campaign is worked out once,
 * however many pages they have and whether or not it was begun ahead.
 */

import type { InSteps } from '../../utils/inSteps';
import { oncePerMemberInSteps } from '../utils';

const page = (userId: string, role = 'PLAYER') => ({ userId, role });

it('is worked out once for a member, however many pages they have, and again in another role', () => {
  const work = jest.fn((role: string | undefined, userId: string | undefined) => `${role} ${userId}`);
  // eslint-disable-next-line require-yield -- all of it is one step
  const sentTo = oncePerMemberInSteps(function* (role, userId) { return work(role, userId); });
  expect([page('a'), page('a'), page('b'), page('a', 'SPECTATOR')].map(sentTo)).toEqual(['PLAYER a', 'PLAYER a', 'PLAYER b', 'SPECTATOR a']);
  expect(work).toHaveBeenCalledTimes(3);
});

describe('in steps', () => {
  /** What it comes to, and each step written down as it is done. */
  function threeSteps() {
    const done: string[] = [];
    const sentTo = oncePerMemberInSteps(function* (_role, userId): InSteps<string> {
      for (const step of [1, 2, 3]) {
        done.push(`${userId}${step}`);
        yield;
      }
      return `all of ${userId}`;
    });
    return { done, sentTo };
  }

  it('is not done again where it was done ahead', () => {
    const { done, sentTo } = threeSteps();
    for (const _step of sentTo.ahead(page('a'))) { /* one after another */ }
    expect(done).toEqual(['a1', 'a2', 'a3']);
    expect([sentTo(page('a')), sentTo(page('b'))]).toEqual(['all of a', 'all of b']);
    expect(done).toEqual(['a1', 'a2', 'a3', 'b1', 'b2', 'b3']);
  });

  it('has only what is left of it done by whoever asks before the end', () => {
    const { done, sentTo } = threeSteps();
    const ahead = sentTo.ahead(page('a'));
    ahead.next();
    expect(done).toEqual(['a1']);
    expect(sentTo(page('a'))).toBe('all of a');
    expect(ahead.next().done).toBe(true);
    expect(done).toEqual(['a1', 'a2', 'a3']);
  });

  it('fails for whoever asks, though it failed ahead', () => {
    let tries = 0;
    // eslint-disable-next-line require-yield -- it fails in its first step
    const sentTo = oncePerMemberInSteps(function* (): InSteps<string> {
      tries += 1;
      throw new Error('stored as nothing it can be');
    });
    expect(() => sentTo.ahead(page('a')).next()).toThrow('stored as nothing it can be');
    expect(() => sentTo(page('a'))).toThrow('stored as nothing it can be');
    expect(tries).toBe(2);
  });
});
