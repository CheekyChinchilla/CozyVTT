/**
 * A form that checks the password shows the server's refusal itself and the
 * page stays, so with the sign-in over it has to offer the way to sign in: it
 * said only that one must be logged in. Every such form is found from the API
 * client, through whatever passes the call on, and so is every message on the
 * pages that may hold a secret shown once, which stay too.
 *
 * What the button does is in everyWayOut.test.tsx.
 */

import { describe, it, expect, afterEach } from 'vitest';
import { SOURCES } from '@/test/caughtErrors';
import { heardAnswer, heardRefusal, NOT_SIGNED_IN, signInHasEnded } from '@/services/signInEnded';

const CLIENT = '/src/services/api.ts';

/** The methods of a class or a context, by name: from each one's start to the next one's. */
function methods(src: string): [string, string][] {
  const starts = [...src.matchAll(/^ {2}(?:async (\w+)\(|const (\w+) = useCallback\()/gm)];
  return starts.map((start, i) => [start[1] ?? start[2], src.slice(start.index, starts[i + 1]?.index)]);
}

/** Whether `src` calls `name` with the password it checks. One that checks it only when given (`sometimes`) has to be given it. */
function calls(src: string, name: string, sometimes: boolean): boolean {
  return [...src.matchAll(new RegExp(`(?<!async |\\w)${name}\\(`, 'g'))]
    .some((call) => !sometimes || /^[^;]*currentPassword/.test(src.slice(call.index)));
}

/** The pages and components that make a call whose refusal stays with them, each with the calls. */
function formsThatStay(): Map<string, string[]> {
  const forms = new Map<string, string[]>();
  const queue = methods(SOURCES[CLIENT]).filter(([, body]) => body.includes('CREDENTIAL_CHECK'))
    .map(([name, body]) => ({ name, sometimes: /\? CREDENTIAL_CHECK/.test(body), from: CLIENT }));
  const followed = new Set<string>();
  for (let next = queue.shift(); next; next = queue.shift()) {
    const { name, sometimes, from } = next;
    for (const [path, src] of Object.entries(SOURCES)) {
      if (path === CLIENT || followed.has(`${path} ${name} ${from}`) || !calls(src, name, sometimes)) continue;
      followed.add(`${path} ${name} ${from}`);
      // A service or a context passes it on under a name of its own.
      if (/^\/src\/(?:services|contexts)\//.test(path)) {
        queue.push(...methods(src).filter(([, body]) => calls(body.slice(body.indexOf('{')), name, sometimes))
          .map(([passed]) => ({ name: passed, sometimes: false, from: path })));
      } else {
        forms.set(path, [...(forms.get(path) ?? []), name]);
      }
    }
  }
  return forms;
}

describe('a form that stays with a refusal', () => {
  it('offers the way to sign in, whichever call it makes', () => {
    const forms = formsThatStay();
    // The walk reached the forms behind a service and behind the context.
    expect([...forms.keys()].map((path) => path.slice('/src/'.length))).toEqual(expect.arrayContaining([
      'components/admin/SignInPanel.tsx', 'components/profile/ApiKeysSection.tsx', 'components/profile/ChangeEmailForm.tsx', 'components/profile/MFASection.tsx',
      'components/profile/ProviderSection.tsx', 'pages/MFASetupPage.tsx', 'pages/ProfilePage.tsx', 'pages/auth/ChangePasswordPage.tsx',
    ]));
    const without = [...forms].filter(([path]) => !SOURCES[path].includes('<SignInAgain')).map(([path, names]) => `${path}: ${names.join(', ')}`);
    expect(without).toEqual([]);
  });

  it('leaves no call of the client unread', () => {
    // Every marked request is inside a method the walk starts from.
    const src = SOURCES[CLIENT];
    const marked = (text: string) => text.match(/\bCREDENTIAL_CHECK\b/g)?.length ?? 0;
    const read = methods(src).reduce((sum, [, body]) => sum + marked(body), 0);
    expect(marked(src) - read).toBe(1);
    expect(read).toBeGreaterThan(10);
  });
});

describe('a page that may hold a secret shown once', () => {
  it('offers the way to sign in in every message of the profile and of the set-up, or over the whole page', () => {
    const holds = Object.entries(SOURCES).filter(([, src]) => /import (?:ShownOnceGuard|\{ useShownOnce)/.test(src)).map(([path]) => path);
    // An administrator's page has too many messages for each to say so: one stands over them.
    expect(SOURCES['/src/pages/AdminPage.tsx']).toContain('<SignInAgain notice />');
    const pages = holds.filter((path) => path !== '/src/pages/AdminPage.tsx');
    expect(pages.every((path) => /^\/src\/(?:components\/profile\/|pages\/MFASetupPage)/.test(path)), pages.join(', ')).toBe(true);
    const without = Object.entries(SOURCES)
      .filter(([path]) => /^\/src\/(?:components\/profile\/|pages\/(?:MFASetupPage|ProfilePage)\.)/.test(path))
      .flatMap(([path, src]) => [...src.matchAll(/<(\w+)[^<]*? role="alert"[\s\S]*?<\/\1>/g)].filter(([alert]) => !alert.includes('<SignInAgain')).map(([alert]) => `${path}: ${alert}`));
    expect(without).toEqual([]);
  });
});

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
