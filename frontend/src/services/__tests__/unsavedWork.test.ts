/**
 * What a request refused for want of a sign-in does, depending on whether an
 * editor holds unsaved changes.
 *
 * It sent the page to sign-in every time, and an editor open with unsaved
 * changes went with it. While one is open the page now stays where it is and
 * the editors say the browser was signed out, so the changes can be saved
 * once it signs in again.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

let work: typeof import('../unsavedWork');
let signIn: typeof import('../signInEnded');

beforeEach(async () => {
  vi.resetModules();
  work = await import('../unsavedWork');
  signIn = await import('../signInEnded');
});

describe('a refused request', () => {
  it('goes to sign-in when nothing is unsaved', () => {
    const goToSignIn = vi.fn();
    work.handleUnauthorized('/characters/c1/edit', goToSignIn);
    expect(goToSignIn).toHaveBeenCalled();
    expect(signIn.isSignedOut()).toBe(false);
  });

  it('stays, and says the browser was signed out, while changes are unsaved', () => {
    const goToSignIn = vi.fn();
    work.holdUnsavedWork();

    work.handleUnauthorized('/characters/c1/edit', goToSignIn);

    expect(goToSignIn).not.toHaveBeenCalled();
    expect(signIn.isSignedOut()).toBe(true);
  });

  it('does nothing on a page anyone may open', () => {
    const goToSignIn = vi.fn();
    work.holdUnsavedWork();
    work.handleUnauthorized('/auth/login', goToSignIn);
    expect(goToSignIn).not.toHaveBeenCalled();
    expect(signIn.isSignedOut()).toBe(false);
  });

  it('goes to sign-in again once the last unsaved change is let go', () => {
    const goToSignIn = vi.fn();
    const release = work.holdUnsavedWork();
    work.handleUnauthorized('/characters/c1/edit', goToSignIn);

    release();
    work.handleUnauthorized('/characters/c1/edit', goToSignIn);
    expect(goToSignIn).toHaveBeenCalledTimes(1);
  });

  it('counts one release once, however often it is called', () => {
    const goToSignIn = vi.fn();
    const first = work.holdUnsavedWork();
    work.holdUnsavedWork();
    first();
    first();
    work.handleUnauthorized('/characters/c1/edit', goToSignIn);
    expect(goToSignIn).not.toHaveBeenCalled();
  });

  it('goes to sign-in with only a question on the page, which signing out drops', async () => {
    const ask = vi.fn(async () => false);
    const goToSignIn = vi.fn();
    work.registerLeaveGuard(ask);
    work.handleUnauthorized('/documents', goToSignIn);
    expect(goToSignIn).toHaveBeenCalledTimes(1);
    expect(await work.mayLeavePage()).toBe(false);

    work.holdUnsavedWork();
    work.forgetLeaveGuards();
    expect(await work.mayLeavePage()).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(work.hasUnsavedWork()).toBe(true);
  });
});
