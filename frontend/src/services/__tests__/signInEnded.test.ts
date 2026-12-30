/**
 * Whether the server has said that nobody is signed in, as the API client
 * reports it. A page that stays with its refusal offers the way to sign in by
 * it; what that button does is in everyWayOut.test.tsx. The transport is
 * stubbed: nothing leaves the test.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { AxiosError, type AxiosInstance } from 'axios';
import { api } from '@/services/api';
import { isSignedOut, reportSignedIn, reportSignedOut } from '@/services/signInEnded';
import { holdUnsavedWork } from '@/services/unsavedWork';

const client = (api as unknown as { client: AxiosInstance }).client;
const originalAdapter = client.defaults.adapter;

/** Answers every request with `status`, a refusal called `error`. */
function answerWith(status: number, error = '') {
  client.defaults.adapter = async (config) => {
    const response = { status, statusText: '', data: { error, message: '' }, headers: {}, config };
    if (status !== 200) throw new AxiosError(error, 'ERR_BAD_REQUEST', config, null, response);
    return response;
  };
}

let release: () => void;
beforeEach(() => {
  window.history.pushState({}, '', '/characters/c1/edit');
  release = holdUnsavedWork();
});
afterEach(() => {
  release();
  reportSignedIn();
  client.defaults.adapter = originalAdapter;
  window.history.pushState({}, '', '/');
});

describe('whether the sign-in is over', () => {
  it('is, once a request is refused for want of a session, and the page stays with the work on it', async () => {
    answerWith(401, 'Unauthorized');
    await expect(api.pingSession()).rejects.toBeInstanceOf(AxiosError);
    expect(isSignedOut()).toBe(true);
    expect(window.location.pathname).toBe('/characters/c1/edit');

    answerWith(200);
    await api.pingSession();
    expect(isSignedOut()).toBe(false);
  });

  it('is not, for a wrong password', async () => {
    answerWith(401, 'Authentication Failed');
    await expect(api.deleteAccount('wrong')).rejects.toBeInstanceOf(AxiosError);
    expect(isSignedOut()).toBe(false);
  });

  it.each([
    ['the settings', () => api.getServerConfig()],
    ['the set-up state', () => api.checkSetupStatus()],
    ['the ways to sign in', () => api.getSignInOptions()],
    ['signing out', () => api.logout()],
  ])('goes on being over at an answer anyone gets: %s', async (_what, ask) => {
    reportSignedOut();
    answerWith(200);
    await ask();
    expect(isSignedOut()).toBe(true);
  });
});
