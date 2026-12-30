/**
 * Whether the server has said that nobody is signed in, which a form or a page
 * that stays with its refusal offers the way to sign in by. What the button
 * does is in everyWayOut.test.tsx.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { heardAnswer, heardRefusal, NOT_SIGNED_IN, signInHasEnded } from '@/services/signInEnded';

describe('whether the sign-in is over', () => {
  afterEach(() => heardAnswer('/api/campaigns'));

  it('is what the server says of it, and a wrong password is not', () => {
    heardRefusal('Authentication Failed');
    heardRefusal(undefined);
    expect(signInHasEnded()).toBe(false);
    heardRefusal(NOT_SIGNED_IN);
    expect(signInHasEnded()).toBe(true);
  });

  it.each(['/api/config', '/api/setup/status', '/api/auth/openid', '/api/auth/logout', undefined])('goes on being over at an answer anyone gets: %s', (url) => {
    heardRefusal(NOT_SIGNED_IN);
    heardAnswer(url);
    expect(signInHasEnded()).toBe(true);
    heardAnswer('/api/auth/me');
    expect(signInHasEnded()).toBe(false);
  });
});
