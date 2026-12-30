/**
 * Signing in through an OpenID Connect provider — End-to-End Tests
 *
 * The settings (/api/admin/sign-in), the sign-in itself against a provider
 * running here, which account it reaches, and confirming a change without a
 * password. How people sign in is one row for the whole instance, so this runs
 * on a schema of its own.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import request from 'supertest';
import type express from 'express';
import type { Prisma, PrismaClient, User } from '@prisma/client';
import { createPrismaClient } from '../../config/prismaClient';
import { createIsolatedSchema, type IsolatedSchema } from '../../__tests__/helpers/isolatedSchema';
import { CLIENT_ID, CLIENT_SECRET, startOpenidProvider, type Person, type TestProvider } from '../../__tests__/helpers/openidProvider';
import { restored } from '../../__tests__/helpers/restored';

jest.setTimeout(60000);

const PASSWORD = 'OpenIdTest1!Cozy';
const sharedUrl = process.env.DATABASE_URL;

let schema: IsolatedSchema;
let db: PrismaClient;
let app: express.Express;
let provider: TestProvider;
let admin: ReturnType<typeof request.agent>;
let passwordHash = '';

type Agent = ReturnType<typeof request.agent>;

let addresses = 0;
/** A browser at an address of its own, so the suite is not held to one address's limit. */
function browser(): Agent {
  addresses += 1;
  return request.agent(app).set('X-Forwarded-For', `10.1.${addresses >> 8}.${addresses & 255}`) as Agent;
}

async function set(fields: Record<string, unknown>) {
  const res = await admin.put('/api/admin/sign-in').send({ ...fields, currentPassword: PASSWORD });
  expect([res.status, res.body.message]).toEqual([200, undefined]);
  return res.body;
}

/** Sign `person` in and answer where the browser ends up. */
async function signIn(person: Person, agent = browser(), path = '/api/auth/openid/login') {
  provider.next = { ...provider.next, person };
  const start = await agent.get(path);
  expect(start.status).toBe(302);
  const { code, state } = provider.authorize(start.headers.location);
  const end = await agent.get('/api/auth/openid/callback').query({ code, state });
  expect(end.status).toBe(302);
  return { agent, to: end.headers.location as string };
}

/** What the provider sends back for a sign-in started at `url`. */
const flowAt = (url: string) => {
  const { code, state } = provider.authorize(url);
  return { code, state };
};

const account = (email: string, data: Partial<User> = {}) =>
  db.user.create({ data: { email, displayName: email.split('@')[0], passwordHash, ...data } as never });

const refused = (code: string) => `/auth/login?openid_error=${code}`;

beforeAll(async () => {
  schema = createIsolatedSchema('openid_sign_in_test');
  process.env.DATABASE_URL = schema.url;
  db = createPrismaClient(schema.url);
  provider = await startOpenidProvider();

  const { hashPassword } = require('../../services/auth') as typeof import('../../services/auth');
  const { createTestApp } = require('../../__tests__/helpers/test-app') as typeof import('../../__tests__/helpers/test-app');
  app = createTestApp();
  passwordHash = await hashPassword(PASSWORD);
  await account('admin@test.invalid', { platformRole: 'ADMIN' });
  await db.systemSettings.create({ data: { setupCompleted: true, requireAdminApproval: false } });
  admin = browser();
  expect((await admin.post('/api/auth/login').send({ email: 'admin@test.invalid', password: PASSWORD })).status).toBe(200);
});

beforeEach(async () => {
  provider.next = { person: { sub: 'nobody' } };
  await db.signInSettings.deleteMany();
  await set({ openidEnabled: true, issuerUrl: provider.issuer, clientId: CLIENT_ID, clientSecret: CLIENT_SECRET, autoRegister: true });
});

afterAll(async () => {
  await provider.close();
  await db.$disconnect();
  const appDb = (global as unknown as { prisma?: PrismaClient }).prisma;
  if (appDb) await appDb.$disconnect();
  schema.drop();
  process.env.DATABASE_URL = sharedUrl;
});

describe('the settings', () => {
  it('start with a password alone, and offer the provider once it is complete', async () => {
    await db.signInSettings.deleteMany();
    // Many at once, since the first request makes the row.
    const first = await Promise.all(Array.from({ length: 10 }, () => browser().get('/api/auth/openid')));
    for (const { body } of first) expect(body).toEqual({ passwordSignIn: true, openid: null });
    await set({ openidEnabled: true, issuerUrl: provider.issuer, clientId: CLIENT_ID });
    expect((await browser().get('/api/auth/openid')).body.openid).toBeNull();
    expect((await browser().get('/api/auth/openid/login')).headers.location).toBe(refused('off'));
    await set({ clientSecret: CLIENT_SECRET });
    expect((await browser().get('/api/auth/openid')).body.openid).toEqual({ autoLaunch: false, buttonText: '' });
    await set({ buttonText: 'Sign in with Hearth' });
    expect((await browser().get('/api/auth/openid')).body.openid.buttonText).toBe('Sign in with Hearth');
  });

  it('never answer the client secret, and store it encrypted', async () => {
    const res = await admin.get('/api/admin/sign-in');
    expect(res.body).toMatchObject({ clientSecretSet: true, openidReady: true, redirectUri: expect.stringMatching(/\/api\/auth\/openid\/callback$/) });
    expect(JSON.stringify(res.body)).not.toContain(CLIENT_SECRET);
    expect((await db.signInSettings.findFirstOrThrow()).clientSecret).not.toContain(CLIENT_SECRET);
  });

  it('ask for the password to change, and refuse what is not valid', async () => {
    expect((await admin.put('/api/admin/sign-in').send({ autoRegister: false })).status).toBe(400);
    expect((await admin.put('/api/admin/sign-in').send({ autoRegister: false, currentPassword: 'wrong' })).status).toBe(401);
    for (const bad of [{ matchBy: 'username' }, { issuerUrl: 'javascript:alert(1)' }, { nonsense: 1 }]) {
      expect((await admin.put('/api/admin/sign-in').send({ ...bad, currentPassword: PASSWORD })).status).toBe(400);
    }
  });

  it('allow ten wrong passwords in fifteen minutes', async () => {
    await account('guesser@test.invalid', { platformRole: 'ADMIN' });
    const guesser = browser();
    await guesser.post('/api/auth/login').send({ email: 'guesser@test.invalid', password: PASSWORD });
    const guess = async () => (await guesser.put('/api/admin/sign-in').send({ autoRegister: false, currentPassword: 'wrong' })).status;
    for (let i = 0; i < 10; i++) expect(await guess()).toBe(401);
    expect(await guess()).toBe(429);
  });

  it('are for administrators alone', async () => {
    await account('player@test.invalid');
    const player = browser();
    await player.post('/api/auth/login').send({ email: 'player@test.invalid', password: PASSWORD });
    expect((await player.get('/api/admin/sign-in')).status).toBe(403);
    expect((await player.put('/api/admin/sign-in').send({})).status).toBe(403);
    expect((await player.post('/api/admin/sign-in/discover').send({ issuerUrl: provider.issuer })).status).toBe(403);
  });

  it('read the endpoints from the issuer or its whole discovery address', async () => {
    for (const issuerUrl of [provider.issuer, `${provider.issuer}/`, `${provider.issuer}/.well-known/openid-configuration`]) {
      const res = await admin.post('/api/admin/sign-in/discover').send({ issuerUrl });
      expect(res.body).toMatchObject({ tokenIssuer: provider.issuer, tokenEndpoint: `${provider.issuer}/token` });
    }
    expect((await admin.post('/api/admin/sign-in/discover').send({ issuerUrl: `${provider.issuer}/elsewhere` })).status).toBe(502);
  });

  it('give way to the environment, whose fields cannot be saved', async () => {
    process.env.OIDC_AUTO_LAUNCH = 'true';
    process.env.OIDC_MATCH_BY = 'username';
    process.env.OIDC_GROUPS_CLAIM = '';
    try {
      const res = await admin.get('/api/admin/sign-in');
      expect(res.body.pinned).toEqual(['autoLaunch']);
      expect(res.body.settings.autoLaunch).toBe(true);
      expect((await admin.put('/api/admin/sign-in').send({ autoLaunch: false, currentPassword: PASSWORD })).body.message).toMatch(/environment variable/);
    } finally {
      delete process.env.OIDC_AUTO_LAUNCH;
      delete process.env.OIDC_MATCH_BY;
      delete process.env.OIDC_GROUPS_CLAIM;
    }
  });

  it('let an administrator press Autopopulate twenty times in fifteen minutes', async () => {
    await account('scout@test.invalid', { platformRole: 'ADMIN' });
    const scout = browser();
    await scout.post('/api/auth/login').send({ email: 'scout@test.invalid', password: PASSWORD });
    const discover = async () => (await scout.post('/api/admin/sign-in/discover').send({ issuerUrl: provider.issuer })).status;
    for (let i = 0; i < 20; i++) expect(await discover()).toBe(200);
    expect(await discover()).toBe(429);
  });
});

describe('addresses that are not http:// or https://', () => {
  /** Read the discovery document again, as the server would after ten minutes. */
  const rediscover = () => (require('../../services/openid/provider') as typeof import('../../services/openid/provider')).discover(provider.issuer, true);
  afterEach(async () => {
    delete process.env.OIDC_JWKS_URI;
    provider.discovery = undefined;
    await rediscover();
  });

  it('are refused when the discovery document names them, by Autopopulate and at sign-in', async () => {
    const cases: [Record<string, string>, string][] = [
      [{ authorization_endpoint: 'javascript:alert(1)' }, 'Authorization endpoint'],
      [{ token_endpoint: 'file:///etc/passwd' }, 'Token endpoint'],
    ];
    for (const [discovery, label] of cases) {
      provider.discovery = discovery;
      const res = await admin.post('/api/admin/sign-in/discover').send({ issuerUrl: provider.issuer });
      expect([label, res.status, res.body.message]).toEqual([
        label,
        502,
        `The provider's discovery document gives the ${label} as an address this server cannot use: it must be an http:// or https:// address.`,
      ]);
      expect([label, (await browser().get('/api/auth/openid/login')).headers.location]).toEqual([label, refused('provider')]);
    }
  });

  it('are not used however they were stored', async () => {
    await db.signInSettings.updateMany({ data: { authorizationEndpoint: 'javascript:alert(1)' } });
    expect((await browser().get('/api/auth/openid/login')).headers.location).toBe(refused('provider'));
  });

  it('are refused when saved, and ignored in an environment variable', async () => {
    for (const [fields, named] of [[{ tokenEndpoint: 'ftp://id.example.com/token' }, 'Token endpoint'], [{ jwksUri: 'id.example.com/keys' }, 'Jwks uri']] as const) {
      const res = await admin.put('/api/admin/sign-in').send({ ...fields, currentPassword: PASSWORD });
      expect([fields, res.status, res.body.message]).toEqual([fields, 400, `${named} must be an http:// or https:// address`]);
    }
    const logger = (require('../../utils/logger') as typeof import('../../utils/logger')).default;
    const warn = jest.spyOn(logger, 'warn');
    try {
      process.env.OIDC_JWKS_URI = 'data:application/json,{"keys":[]}';
      const res = await admin.get('/api/admin/sign-in');
      expect(res.body.pinned).toEqual([]);
      expect(res.body.settings.jwksUri).toBe('');
      expect(warn).toHaveBeenCalledWith('The environment variable OIDC_JWKS_URI is not valid and is ignored: must be an http:// or https:// address');
    } finally {
      warn.mockRestore();
    }
  });
});

describe('plain http:// addresses in production', () => {
  const nodeEnv = process.env.NODE_ENV;
  beforeEach(() => {
    process.env.NODE_ENV = 'production';
  });
  afterEach(async () => {
    process.env.NODE_ENV = nodeEnv;
    delete process.env.OIDC_TOKEN_ENDPOINT;
    delete process.env.OIDC_AUTHORIZATION_ENDPOINT;
    if (provider.discovery) {
      provider.discovery = undefined;
      await admin.post('/api/admin/sign-in/discover').send({ issuerUrl: provider.issuer });
    }
  });

  const save = async (fields: Record<string, unknown>) => {
    const res = await admin.put('/api/admin/sign-in').send({ ...fields, currentPassword: PASSWORD });
    return [res.status, res.body.message];
  };

  it('are saved only for a provider on this machine or the private network', async () => {
    for (const tokenEndpoint of ['http://keycloak:8080/token', 'http://10.0.0.5/token', 'http://192.168.1.20/token', 'http://localhost:8080/token']) {
      expect([tokenEndpoint, ...(await save({ tokenEndpoint }))]).toEqual([tokenEndpoint, 200, undefined]);
    }
    for (const fields of [{ tokenEndpoint: 'http://id.example.com/token' }, { jwksUri: 'http://169.254.169.254/keys' }, { issuerUrl: 'http://id.example.com' }]) {
      const [status, message] = await save(fields);
      expect([fields, status]).toEqual([fields, 400]);
      expect(message).toMatch(/^[A-Z][\w ]+ must be an https:\/\/ address\. Put the provider behind HTTPS\./);
    }
    // Each person's browser opens this one.
    expect(await save({ authorizationEndpoint: 'http://localhost:8080/authorize' })).toEqual([200, undefined]);
    const [status, message] = await save({ authorizationEndpoint: 'http://keycloak:8080/authorize' });
    expect(status).toBe(400);
    expect(message).toMatch(/^Authorization endpoint must be an https:\/\/ address\..*only for localhost/);
  });

  it('are refused for Autopopulate, and in what the provider\'s discovery document names', async () => {
    const res = await admin.post('/api/admin/sign-in/discover').send({ issuerUrl: 'http://id.example.com' });
    expect([res.status, res.body.message]).toEqual([400, expect.stringMatching(/^Issuer URL must be an https:\/\/ address\./)]);

    provider.discovery = { authorization_endpoint: 'http://10.0.0.5/authorize' };
    const named = await admin.post('/api/admin/sign-in/discover').send({ issuerUrl: provider.issuer });
    expect([named.status, named.body.message]).toEqual([502, expect.stringMatching(/^The provider's discovery document gives the Authorization endpoint as an address this server cannot use: it must be an https:\/\/ address\. Put the provider behind HTTPS\./)]);
    // Nor is it used when the field is left to the discovery document.
    expect((await browser().get('/api/auth/openid/login')).headers.location).toBe(refused('provider'));
  });

  it('are not used however they were stored', async () => {
    await db.signInSettings.updateMany({ data: { tokenEndpoint: 'http://id.example.com/token' } });
    expect((await browser().get('/api/auth/openid/login')).headers.location).toBe(refused('provider'));
  });

  it('in an environment variable are ignored, with a warning naming it', async () => {
    const logger = (require('../../utils/logger') as typeof import('../../utils/logger')).default;
    const warn = jest.spyOn(logger, 'warn');
    try {
      process.env.OIDC_TOKEN_ENDPOINT = 'http://id.example.com/token';
      process.env.OIDC_AUTHORIZATION_ENDPOINT = 'http://localhost:8080/authorize';
      const res = await admin.get('/api/admin/sign-in');
      expect(res.body.pinned).toEqual(['authorizationEndpoint']);
      expect(res.body.settings.tokenEndpoint).toBe('');
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^The environment variable OIDC_TOKEN_ENDPOINT is not valid and is ignored: must be an https:\/\/ address\./));
    } finally {
      warn.mockRestore();
    }
  });
});

describe('signing in', () => {
  it('makes an account with no password, and finds it again by the provider\'s id alone', async () => {
    const first = await signIn({ sub: 'wren', email: 'Wren@test.invalid', email_verified: true, name: 'Wren' }, undefined, '/api/auth/openid/login?next=/campaigns/7%3Ftab%3Dmaps');
    expect(first.to).toBe('/campaigns/7?tab=maps');
    const me = (await first.agent.get('/api/auth/me')).body.user;
    expect(me).toMatchObject({ email: 'wren@test.invalid', displayName: 'Wren', platformRole: 'USER', hasPassword: false });
    expect(me).not.toHaveProperty('oidcSubject');

    const again = await signIn({ sub: 'wren', email: 'moved@test.invalid' });
    expect((await again.agent.get('/api/auth/me')).body.user.id).toBe(me.id);
  });

  it('asks the provider with PKCE, a nonce and the exact scopes', async () => {
    await set({ groupsClaim: 'teams' });
    const { location } = (await browser().get('/api/auth/openid/login')).headers;
    const params = Object.fromEntries(new URL(location).searchParams);
    expect(params).toMatchObject({ response_type: 'code', client_id: CLIENT_ID, code_challenge_method: 'S256', scope: 'openid email profile groups teams' });
    expect(params.nonce).toBeTruthy();
    expect(location).not.toContain(CLIENT_SECRET);

    // A provider that lists its scopes is asked only for those.
    provider.scopes = ['openid', 'email', 'profile', 'teams'];
    await admin.post('/api/admin/sign-in/discover').send({ issuerUrl: provider.issuer });
    const listed = (await browser().get('/api/auth/openid/login')).headers.location;
    expect(new URL(listed).searchParams.get('scope')).toBe('openid email profile teams');
    provider.scopes = undefined;
    await admin.post('/api/admin/sign-in/discover').send({ issuerUrl: provider.issuer });
  });

  it('finishes only in the browser that started it, and only once', async () => {
    provider.next.person = { sub: 'finch', email: 'finch@test.invalid' };
    const starter = browser();
    const { code, state } = provider.authorize((await starter.get('/api/auth/openid/login')).headers.location);
    const callback = (agent: Agent, query: object) => agent.get('/api/auth/openid/callback').query(query);
    expect((await callback(browser(), { code, state })).headers.location).toBe(refused('expired'));
    expect((await callback(starter, { code, state: 'another' })).headers.location).toBe(refused('expired'));
    // The wrong state spent it.
    expect((await callback(starter, { code, state })).headers.location).toBe(refused('expired'));
  });

  it('never goes on to another site', async () => {
    for (const next of ['https://evil.example', '//evil.example', '/\\evil.example', '/.//evil.example', '/\t/evil.example']) {
      const { to } = await signIn({ sub: 'wren' }, undefined, `/api/auth/openid/login?next=${encodeURIComponent(next)}`);
      expect([next, to]).toEqual([next, '/dashboard']);
    }
  });

  it('refuses a token that is forged, expired, or for someone else', async () => {
    const wrong = [
      { forged: true },
      { override: { nonce: 'another' } },
      { override: { aud: 'another-client' } },
      { override: { aud: [CLIENT_ID, 'another-client'] } },
      { override: { azp: 'another-client' } },
      { override: { iss: 'https://id.example.com' } },
      { override: { exp: Math.floor(Date.now() / 1000) - 120 } },
    ];
    for (const how of wrong) {
      provider.next = { person: { sub: 'wren' }, ...how };
      expect([how, (await signIn({ sub: 'wren' })).to]).toEqual([how, refused('provider')]);
    }
  });

  it('says the provider failed when it answers with a page, or refuses', async () => {
    provider.next.page = '<html>Bad gateway</html>';
    expect((await signIn({ sub: 'wren' })).to).toBe(refused('provider'));
    const agent = browser();
    const { state } = provider.authorize((await agent.get('/api/auth/openid/login')).headers.location);
    const res = await agent.get('/api/auth/openid/callback').query({ state, error: 'access_denied', error_description: 'Call this number' });
    expect(res.headers.location).toBe(refused('cancelled'));
  });

  it('holds a new account for approval, and makes none when that is off', async () => {
    await db.systemSettings.updateMany({ data: { requireAdminApproval: true } });
    const person = { sub: 'heron', email: 'heron@test.invalid', email_verified: true };
    expect((await signIn(person)).to).toBe(refused('pending'));
    expect((await signIn(person)).to).toBe(refused('pending'));
    await db.systemSettings.updateMany({ data: { requireAdminApproval: false } });

    await set({ autoRegister: false });
    expect((await signIn({ sub: 'stork', email: 'stork@test.invalid' })).to).toBe(refused('no_account'));
    expect(await db.user.count({ where: { email: 'stork@test.invalid' } })).toBe(0);
    await set({ autoRegister: true });
    expect((await signIn({ sub: 'stork' })).to).toBe(refused('no_email'));
  });

  it('makes an account only for an address the provider says is verified', async () => {
    const person = { sub: 'plover', email: 'plover@test.invalid' };
    for (const emailVerified of [undefined, false, 'true', 1]) {
      expect([emailVerified, (await signIn({ ...person, email_verified: emailVerified })).to]).toEqual([emailVerified, refused('no_email')]);
    }
    // Nor with an address from userinfo paired with the ID token's word for it.
    provider.next.userinfo = { sub: 'plover', email: 'plover@test.invalid' };
    expect((await signIn({ sub: 'plover', email_verified: true })).to).toBe(refused('no_email'));
    provider.next.userinfo = undefined;
    expect(await db.user.count({ where: { email: 'plover@test.invalid' } })).toBe(0);
    expect((await signIn({ ...person, email_verified: true })).to).toBe('/dashboard');
    expect(await db.user.count({ where: { email: 'plover@test.invalid', oidcSubject: 'plover' } })).toBe(1);
  });
});

describe('an account that already exists', () => {
  it('is linked by a verified email only when an administrator turned that on', async () => {
    const robin = await account('robin@test.invalid', { mfaEnabled: true, mfaSecret: 'JBSWY3DPEHPK3PXP', apiKeysEnabled: true });
    await db.apiKey.create({ data: { userId: robin.id, name: 'Squatter', prefix: 'cozy_x', keyHash: 'x'.repeat(64) } });
    const person = { sub: 'robin', email: 'robin@test.invalid', email_verified: true };
    expect((await signIn(person)).to).toBe(refused('email_taken'));

    await set({ matchBy: 'email' });
    expect((await signIn({ ...person, email_verified: false })).to).toBe(refused('email_taken'));
    expect((await signIn({ ...person, email_verified: undefined })).to).toBe(refused('email_taken'));
    // An address from userinfo is never paired with the ID token's word for it.
    provider.next.userinfo = { sub: 'robin', email: 'robin@test.invalid' };
    expect((await signIn({ sub: 'robin', email_verified: true })).to).toBe(refused('email_taken'));

    const { agent } = await signIn(person);
    expect((await agent.get('/api/auth/me')).body.user).toMatchObject({ id: robin.id, hasPassword: false });
    // Whoever made the account with that address cannot still get in, nor keep its owner out.
    expect(await db.apiKey.count({ where: { userId: robin.id } })).toBe(0);
    expect((await browser().post('/api/auth/login').send({ email: 'robin@test.invalid', password: PASSWORD })).status).toBe(401);
    // Nor may its owner move the address while it decides who is who.
    expect((await agent.put(`/api/users/${robin.id}`).send({ email: 'other@test.invalid' })).status).toBe(403);
    // Someone else with the same address is not given the account.
    expect((await signIn({ ...person, sub: 'another' })).to).toBe(refused('email_taken'));
  });

  it('is connected by its owner, with no word on their email', async () => {
    const wren = await account('finch@test.invalid');
    const person = { sub: 'finch', email: 'finch@test.invalid', email_verified: false };
    await set({ autoRegister: false, matchBy: 'email' });
    expect((await signIn(person)).to).toBe(refused('no_account'));

    const agent = browser();
    await agent.post('/api/auth/login').send({ email: 'finch@test.invalid', password: PASSWORD });
    const connect = async (who: Agent, as: Person, currentPassword?: string) => {
      const start = await who.post('/api/auth/openid/connect').send({ currentPassword });
      if (start.status !== 200) return start.status;
      provider.next = { person: as };
      return (await who.get('/api/auth/openid/callback').query(flowAt(start.body.url))).headers.location;
    };
    expect(await connect(browser(), person, PASSWORD)).toBe(401);
    expect(await connect(agent, person)).toBe(400);
    expect(await connect(agent, person, 'wrong')).toBe(401);
    expect((await agent.get('/api/auth/me')).body.user.providerConnected).toBe(false);
    // Whoever was already signed in at the provider in this browser is not connected by a press here.
    const earlier = Math.floor(Date.now() / 1000) - 600;
    expect(await connect(agent, { ...person, auth_time: earlier }, PASSWORD)).toBe('/profile?openid_error=not_confirmed');
    expect((await agent.get('/api/auth/me')).body.user.providerConnected).toBe(false);
    expect(await connect(agent, person, PASSWORD)).toBe('/profile');
    expect((await agent.get('/api/auth/me')).body.user).toMatchObject({ providerConnected: true, hasPassword: true });

    const { agent: signedIn, to } = await signIn(person);
    expect(to).toBe('/dashboard');
    expect((await signedIn.get('/api/auth/me')).body.user.id).toBe(wren.id);

    // One person at the provider signs in to one account.
    await account('siskin@test.invalid');
    const other = browser();
    await other.post('/api/auth/login').send({ email: 'siskin@test.invalid', password: PASSWORD });
    expect(await connect(other, person, PASSWORD)).toBe('/profile?openid_error=connected_elsewhere');

    // Whoever started it must still be the one signed in when it ends.
    const start = await other.post('/api/auth/openid/connect').send({ currentPassword: PASSWORD });
    provider.next = { person: { sub: 'siskin' } };
    const end = flowAt(start.body.url);
    await other.post('/api/auth/logout');
    expect((await other.get('/api/auth/openid/callback').query(end)).headers.location).toBe('/profile?openid_error=expired');
    expect(await db.user.count({ where: { oidcSubject: 'siskin' } })).toBe(0);
  });

  it('is never linked by email when it is an administrator\'s', async () => {
    const owl = await account('owl@test.invalid', { platformRole: 'ADMIN' });
    const person = { sub: 'owl', email: 'owl@test.invalid', email_verified: true };
    for (const autoRegister of [true, false]) {
      await set({ matchBy: 'email', autoRegister });
      expect([autoRegister, (await signIn(person)).to]).toEqual([autoRegister, refused('email_taken')]);
    }
    expect(await db.user.findUniqueOrThrow({ where: { id: owl.id } })).toMatchObject({ oidcIssuer: null, oidcSubject: null, passwordHash });
    expect((await browser().post('/api/auth/login').send({ email: 'owl@test.invalid', password: PASSWORD })).status).toBe(200);
  });

  it('is sent no reset link while the provider signs it in, and one when the provider is off', async () => {
    const { id } = await account('lark@test.invalid', { passwordHash: null });
    const links = async () => {
      await browser().post('/api/auth/forgot-password').send({ email: 'lark@test.invalid' });
      await new Promise((resolve) => setTimeout(resolve, 300));
      return db.passwordResetToken.count({ where: { userId: id } });
    };
    expect(await links()).toBe(0);
    await set({ openidEnabled: false });
    expect(await links()).toBe(1);
  });
});

// Profile shows the server's sentence in place of Change Email where the
// server would refuse the change, so the signed-in person's own account says
// whether they may change their address, by the rule the refusal uses.
describe('whether someone may change their own email address', () => {
  const HELD = 'Your email address identifies you to the sign-in provider. Ask an administrator to change it.';

  async function signedIn(email: string) {
    const person = await account(email);
    const agent = browser();
    const login = await agent.post('/api/auth/login').send({ email, password: PASSWORD });
    expect(login.status).toBe(200);
    return { person, agent, login };
  }

  it('is no while accounts are linked by email, on sign-in and on every page load, as the change is refused', async () => {
    await set({ matchBy: 'email' });
    const { person, agent, login } = await signedIn('bittern@test.invalid');

    expect(login.body.user.emailChangeAllowed).toBe(false);
    expect((await agent.get('/api/auth/me')).body.user.emailChangeAllowed).toBe(false);
    const change = await agent.put(`/api/users/${person.id}`).send({ email: 'egret@test.invalid', currentPassword: PASSWORD });
    expect([change.status, change.body.message]).toEqual([403, HELD]);
  });

  it('is yes for an administrator while accounts are linked by email', async () => {
    await set({ matchBy: 'email' });

    expect((await admin.get('/api/auth/me')).body.user.emailChangeAllowed).toBe(true);
  });

  it('is yes while accounts are not linked by email', async () => {
    await set({ matchBy: 'none' });
    const { agent } = await signedIn('stilt@test.invalid');

    expect((await agent.get('/api/auth/me')).body.user.emailChangeAllowed).toBe(true);
  });

  it('is yes with the provider off, whatever the linking says', async () => {
    await set({ matchBy: 'email', openidEnabled: false });
    const { person, agent } = await signedIn('curlew@test.invalid');

    expect((await agent.get('/api/auth/me')).body.user.emailChangeAllowed).toBe(true);
    const change = await agent.put(`/api/users/${person.id}`).send({ email: 'whimbrel@test.invalid', currentPassword: PASSWORD });
    expect(change.status).toBe(200);
  });

  it('is never told to someone signed out, nor sent with another account', async () => {
    await set({ matchBy: 'email' });
    const { person } = await signedIn('dunlin@test.invalid');
    const visitor = browser();
    for (const path of ['/api/config', '/api/auth/openid', '/api/auth/registration-status', '/api/auth/appearance', '/api/setup/status']) {
      const res = await visitor.get(path);
      expect([path, res.status]).toEqual([path, 200]);
      expect([path, JSON.stringify(res.body)]).not.toEqual([path, expect.stringContaining('emailChangeAllowed')]);
    }
    expect((await visitor.get('/api/auth/me')).body).not.toHaveProperty('user');

    expect((await admin.get(`/api/users/${person.id}`)).body.user).not.toHaveProperty('emailChangeAllowed');
    const listed = (await admin.get('/api/users')).body.users as Record<string, unknown>[];
    expect(listed.length).toBeGreaterThan(1);
    for (const user of listed) expect(user).not.toHaveProperty('emailChangeAllowed');
  });

  describe('on registering, which signs the person in', () => {
    beforeEach(() => db.systemSettings.updateMany({ data: { allowRegistration: true, requireAdminApproval: false } }));
    afterEach(() => db.systemSettings.updateMany({ data: { allowRegistration: false } }));

    const register = (email: string) =>
      browser().post('/api/auth/register').send({ email, password: PASSWORD, displayName: email.split('@')[0] });

    it('is no while accounts are linked by email, as on sign-in, with no API keys for an account not given them', async () => {
      await set({ matchBy: 'email' });
      const res = await register('registrant-linked@test.invalid');

      expect(res.status).toBe(201);
      expect(res.body.user).toMatchObject({ emailChangeAllowed: false, apiKeysAllowed: false, hasPassword: true, providerConnected: false });
    });

    it('is yes with the provider off', async () => {
      await set({ matchBy: 'email', openidEnabled: false });
      const res = await register('registrant-off@test.invalid');

      expect(res.status).toBe(201);
      expect(res.body.user).toMatchObject({ emailChangeAllowed: true, apiKeysAllowed: false });
    });
  });
});

describe('roles and permissions', () => {
  it('come from groups named exactly, at every sign-in', async () => {
    await set({ groupsClaim: 'groups', adminGroup: 'Cozy-Admin' });
    const person = { sub: 'crow', email: 'crow@test.invalid', email_verified: true };
    for (const groups of [undefined, [], ['jellyfin-admin'], ['/media/cozy-admin'], ['admin']]) {
      expect([groups, (await signIn({ ...person, groups })).to]).toEqual([groups, refused('no_group')]);
    }
    const role = async (groups: unknown) => (await (await signIn({ ...person, groups })).agent.get('/api/auth/me')).body.user.platformRole;
    expect(await role(['user'])).toBe('USER');
    expect(await role(['user', '/cozy-admin'])).toBe('ADMIN');
    expect(await role('user, other')).toBe('USER');
    // Some providers name the groups only in userinfo.
    provider.next.userinfo = { sub: 'crow', groups: ['cozy-admin'] };
    expect(await role(undefined)).toBe('ADMIN');
  });

  it('make nobody an administrator while the administrators\' group is empty', async () => {
    await set({ groupsClaim: 'groups' });
    const person = { sub: 'rook', email: 'rook@test.invalid', email_verified: true };
    expect((await signIn({ ...person, groups: ['admin'] })).to).toBe(refused('no_group'));
    const role = async (groups: unknown) => (await (await signIn({ ...person, groups })).agent.get('/api/auth/me')).body.user.platformRole;
    expect(await role(['admin', 'user'])).toBe('USER');
    expect(await role(['/admin', 'User'])).toBe('USER');
  });

  it('never take the role from the only administrator', async () => {
    const others = await db.user.findMany({ where: { platformRole: 'ADMIN' }, select: { id: true } });
    // One still waiting for approval could not run the instance.
    await account('pending@test.invalid', { platformRole: 'ADMIN', isApproved: false });
    const only = await account('eagle@test.invalid', { platformRole: 'ADMIN', oidcIssuer: provider.issuer, oidcSubject: 'eagle' });
    await set({ groupsClaim: 'groups' });
    await db.user.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { platformRole: 'USER' } });
    try {
      await signIn({ sub: 'eagle', groups: ['user'] });
      expect((await db.user.findUniqueOrThrow({ where: { id: only.id } })).platformRole).toBe('ADMIN');
    } finally {
      await db.user.updateMany({ where: { id: { in: others.map((o) => o.id) } }, data: { platformRole: 'ADMIN' } });
    }
    await signIn({ sub: 'eagle', groups: ['user'] });
    expect((await db.user.findUniqueOrThrow({ where: { id: only.id } })).platformRole).toBe('USER');
  });

  it('let the permissions claim decide an account\'s flags, and refuse one without it', async () => {
    await set({ permissionsClaim: 'cozy' });
    const person = { sub: 'jay', email: 'jay@test.invalid', email_verified: true };
    expect((await signIn(person)).to).toBe(refused('no_permissions'));
    const flags = async (cozy: unknown) => {
      await signIn({ ...person, cozy });
      return db.user.findUniqueOrThrow({ where: { email: 'jay@test.invalid' }, select: { apiKeysEnabled: true, globalAssetManager: true, templateEditor: true } });
    };
    expect(await flags({ apiKeys: true, templateEditor: 'yes' })).toEqual({ apiKeysEnabled: true, globalAssetManager: false, templateEditor: false });
    expect(await flags({ globalAssets: true })).toEqual({ apiKeysEnabled: true, globalAssetManager: true, templateEditor: false });
    expect(await flags({ apiKeys: false })).toEqual({ apiKeysEnabled: false, globalAssetManager: true, templateEditor: false });
  });
});

describe('two-factor authentication', () => {
  it('is asked for after the provider, unless the provider is trusted with it', async () => {
    await account('kite@test.invalid', { mfaEnabled: true, mfaSecret: 'JBSWY3DPEHPK3PXP', oidcIssuer: provider.issuer, oidcSubject: 'kite' });
    const held = await signIn({ sub: 'kite' }, undefined, '/api/auth/openid/login?next=/characters');
    expect(held.to).toBe('/auth/mfa-verify?next=%2Fcharacters');
    const me = await held.agent.get('/api/auth/me');
    expect([me.status, me.body.code]).toEqual([401, 'MFA_PENDING']);

    await set({ skipTwoFactor: true });
    expect((await (await signIn({ sub: 'kite' })).agent.get('/api/auth/me')).status).toBe(200);
  });

  it('is required of an administrator unless only the provider signs them in and is trusted with it', async () => {
    const deadline = async (email: string, sub: string) => {
      await account(email, { platformRole: 'ADMIN', oidcIssuer: provider.issuer, oidcSubject: sub, ...(sub === 'swift' && { passwordHash: null }) });
      return async () => (await (await signIn({ sub })).agent.get('/api/auth/me')).body.user.adminMfaDeadline;
    };
    const providerOnly = await deadline('swift@test.invalid', 'swift');
    const withPassword = await deadline('hawk@test.invalid', 'hawk');
    expect(await providerOnly()).not.toBeNull();
    await set({ skipTwoFactor: true });
    expect(await providerOnly()).toBeNull();
    expect(await withPassword()).not.toBeNull();
  });
});

describe('what an attacker might try', () => {
  /** The session cookie a response sets, if any. */
  const sessionCookie = (res: { headers: Record<string, unknown> }) => {
    const set = res.headers['set-cookie'];
    const cookies = Array.isArray(set) ? set.filter((c): c is string => typeof c === 'string') : [];
    return cookies.find((cookie) => cookie.startsWith('cozyvtt.sid='))?.split(';')[0] ?? null;
  };

  it('gains nothing from userinfo about someone else', async () => {
    await set({ groupsClaim: 'groups', adminGroup: 'cozy-admin', permissionsClaim: 'cozy' });
    const person = { sub: 'magpie', email: 'magpie@test.invalid', email_verified: true, groups: ['user'], cozy: { apiKeys: false } };
    provider.next.userinfo = {
      sub: 'someone-else', email: 'admin@test.invalid', email_verified: true, name: 'Injected', groups: ['cozy-admin'], cozy: { apiKeys: true, globalAssets: true },
    };
    const { agent, to } = await signIn(person);
    expect(to).toBe('/dashboard');
    const me = (await agent.get('/api/auth/me')).body.user;
    expect(me).toMatchObject({ email: 'magpie@test.invalid', platformRole: 'USER', apiKeysEnabled: false, globalAssetManager: false });
    expect(me.displayName).not.toBe('Injected');
    // Nor does it supply groups the ID token leaves out.
    expect((await signIn({ sub: 'magpie', cozy: {} })).to).toBe(refused('no_group'));
  });

  it('cannot fix the session id a provider sign-in ends up with', async () => {
    await account('sparrow@test.invalid', { oidcIssuer: provider.issuer, oidcSubject: 'sparrow' });
    const agent = browser();
    const before = sessionCookie(await agent.post('/api/auth/login').send({ email: 'sparrow@test.invalid', password: PASSWORD }));
    expect(before).not.toBeNull();

    provider.next.person = { sub: 'sparrow' };
    const { code, state } = flowAt((await agent.get('/api/auth/openid/login')).headers.location);
    const end = await agent.get('/api/auth/openid/callback').query({ code, state });
    expect(end.headers.location).toBe('/dashboard');
    const after = sessionCookie(end);
    expect(after).not.toBeNull();
    expect(after).not.toBe(before);
    // The id known before the sign-in no longer signs anyone in.
    expect((await request(app).get('/api/auth/me').set('Cookie', before ?? '')).status).toBe(401);
    expect((await agent.get('/api/auth/me')).body.user.email).toBe('sparrow@test.invalid');
  });

  it('is not left signed in to an account that is deleted meanwhile', async () => {
    const { id } = await account('dotterel@test.invalid', { oidcIssuer: provider.issuer, oidcSubject: 'dotterel' });
    const session = require('../../utils/session') as typeof import('../../utils/session');
    const regenerate = session.regenerateSession;
    const once = jest.spyOn(session, 'regenerateSession').mockImplementationOnce(async (req) => {
      await db.user.delete({ where: { id } });
      return regenerate(req);
    });
    const { agent, to } = await signIn({ sub: 'dotterel' });
    once.mockRestore();
    expect(to).toBe(refused('no_account'));
    expect((await agent.get('/api/campaigns')).status).toBe(401);
  });

  it.each([
    ['redshank', 'got a temporary password', { mustChangePassword: true }],
    ['garganey', 'was given another role', { platformRole: 'ADMIN' }],
  ] as const)('is not left signed in where %s %s meanwhile', async (sub, _what, data) => {
    const { id } = await account(`${sub}@test.invalid`, { oidcIssuer: provider.issuer, oidcSubject: sub });
    const session = require('../../utils/session') as typeof import('../../utils/session');
    const regenerate = session.regenerateSession;
    const once = jest.spyOn(session, 'regenerateSession').mockImplementationOnce(async (req) => {
      await db.user.update({ where: { id }, data });
      return regenerate(req);
    });
    const { agent, to } = await signIn({ sub });
    once.mockRestore();
    expect(to).toBe(refused('expired'));
    expect((await agent.get('/api/campaigns')).status).toBe(401);
  });

  it.each([[false, 'expired'], [true, null]] as const)('is not left signed in without a code where two-factor sign-in was turned on meanwhile, unless the provider is trusted with it (%s)', async (skipTwoFactor, refusal) => {
    await set({ skipTwoFactor });
    const sub = `dunlin-${skipTwoFactor}`;
    const { id } = await account(`${sub}@test.invalid`, { oidcIssuer: provider.issuer, oidcSubject: sub });
    const session = require('../../utils/session') as typeof import('../../utils/session');
    const regenerate = session.regenerateSession;
    const once = jest.spyOn(session, 'regenerateSession').mockImplementationOnce(async (req) => {
      await db.user.update({ where: { id }, data: { mfaEnabled: true, mfaSecret: 'JBSWY3DPEHPK3PXP' } });
      return regenerate(req);
    });
    const { agent, to } = await signIn({ sub });
    once.mockRestore();
    expect(to).toBe(refusal === null ? '/dashboard' : refused(refusal));
    expect((await agent.get('/api/campaigns')).status).toBe(refusal === null ? 200 : 401);
  });

  it.each([['signed in', false], ['at the code step', true]])('is not left %s where a restore replaces the database as the session is stored', async (_what, mfaEnabled) => {
    const sub = `knot-${mfaEnabled}`;
    await account(`${sub}@test.invalid`, { oidcIssuer: provider.issuer, oidcSubject: sub, mfaEnabled, mfaSecret: mfaEnabled ? 'JBSWY3DPEHPK3PXP' : null });
    const session = require('../../utils/session') as typeof import('../../utils/session');
    const save = session.saveSession;
    const once = jest.spyOn(session, 'saveSession').mockImplementationOnce(async (req) => {
      await restored();
      return save(req);
    });
    const { agent, to } = await signIn({ sub });
    once.mockRestore();
    expect(to).toBe(refused('restoring'));
    // The code MFA_PENDING would say that a code is waited for.
    expect((await agent.get('/api/auth/me')).body).toEqual({ error: 'Unauthorized', message: expect.any(String) });
    expect((await signIn({ sub }, agent)).to).toBe(mfaEnabled ? '/auth/mfa-verify?next=%2Fdashboard' : '/dashboard');
  });

  it('cannot sign in with an unsigned ID token', async () => {
    provider.next = { person: { sub: 'wren' }, unsigned: true };
    expect((await signIn({ sub: 'wren' })).to).toBe(refused('provider'));
  });

  describe('when the provider changes its signing key', () => {
    // The key set is read again for a key id it lacks, but at most once in 30 seconds.
    const realNow = Date.now;
    let offset = 0;
    beforeEach(() => {
      jest.spyOn(Date, 'now').mockImplementation(() => realNow() + offset);
    });
    afterEach(() => jest.restoreAllMocks());
    const later = () => {
      offset += 31_000;
    };
    const finch = { sub: 'kestrel', email: 'kestrel@test.invalid', email_verified: true };

    it('reads the new key and signs people in', async () => {
      expect((await signIn(finch)).to).toBe('/dashboard');
      await provider.rotateKey();
      later();
      const read = provider.keysRead;
      expect((await signIn(finch)).to).toBe('/dashboard');
      expect(provider.keysRead).toBe(read + 1);
    });

    it('refuses a key it still lacks after reading the keys again', async () => {
      expect((await signIn(finch)).to).toBe('/dashboard');
      later();
      const read = provider.keysRead;
      provider.next.unpublished = true;
      expect((await signIn(finch)).to).toBe(refused('provider'));
      expect(provider.keysRead).toBe(read + 1);
    });
  });
});

describe('the client secret', () => {
  /** Read the discovery document again, as the server would after ten minutes. */
  const rediscover = () => (require('../../services/openid/provider') as typeof import('../../services/openid/provider')).discover(provider.issuer, true);
  const methods = async (list: string[] | undefined) => {
    provider.discovery = list === undefined ? undefined : { token_endpoint_auth_methods_supported: list };
    await rediscover();
  };
  const teal = { sub: 'teal', email: 'teal@test.invalid', email_verified: true };
  afterEach(async () => {
    provider.tokenAuth = undefined;
    provider.clientSecret = CLIENT_SECRET;
    await methods(undefined);
  });

  it('goes by HTTP Basic unless the provider lists only the request body', async () => {
    const cases: [string[] | undefined, 'basic' | 'post'][] = [
      [undefined, 'basic'],
      [['client_secret_basic', 'client_secret_post'], 'basic'],
      [['client_secret_post', 'client_secret_basic'], 'basic'],
      [['client_secret_post'], 'post'],
      [['private_key_jwt'], 'basic'],
    ];
    for (const [list, sent] of cases) {
      await methods(list);
      provider.tokenAuth = sent;
      expect([list, (await signIn(teal)).to, provider.sentAuth]).toEqual([list, '/dashboard', sent]);
    }
  });

  it('asks the discovery document for the method when the endpoints are set by hand, and goes by HTTP Basic when there is none', async () => {
    await methods(['client_secret_post']);
    const at = provider.issuer;
    await set({ authorizationEndpoint: `${at}/authorize`, tokenEndpoint: `${at}/token`, userinfoEndpoint: `${at}/userinfo`, jwksUri: `${at}/keys`, tokenIssuer: at });
    provider.tokenAuth = 'post';
    expect([(await signIn(teal)).to, provider.sentAuth]).toEqual(['/dashboard', 'post']);

    // A provider with no discovery document at the issuer URL: the default of OAuth 2.0.
    await set({ issuerUrl: `${at}/nowhere` });
    provider.tokenAuth = 'basic';
    expect([(await signIn(teal)).to, provider.sentAuth]).toEqual(['/dashboard', 'basic']);
    await set({ issuerUrl: at });
  });

  it('keeps every character of the client ID and secret through HTTP Basic', async () => {
    const secret = 'a:b%41+c d\u00e9\u2603/=&?';
    await set({ clientSecret: secret });
    provider.clientSecret = secret;
    provider.tokenAuth = 'basic';
    expect([(await signIn(teal)).to, provider.sentAuth]).toEqual(['/dashboard', 'basic']);
    // The same secret in the body, for a provider that takes only that.
    await methods(['client_secret_post']);
    provider.tokenAuth = 'post';
    expect([(await signIn(teal)).to, provider.sentAuth]).toEqual(['/dashboard', 'post']);
  });
});

it('leaves how people sign in as it was where who changes it is no administrator by the time it would be stored', async () => {
  const { NOT_AN_ADMIN_MESSAGE } = require('../../services/platformAdmins') as typeof import('../../services/platformAdmins');
  const { askedWhileHeld } = require('../../__tests__/helpers/lockWaits') as typeof import('../../__tests__/helpers/lockWaits');
  const { id } = await db.user.findUniqueOrThrow({ where: { email: 'admin@test.invalid' } });
  try {
    const { status, body } = await askedWhileHeld(db, {
      lock: (tx) => tx.user.update({ where: { id }, data: { platformRole: 'USER' } }),
      ask: () => admin.put('/api/admin/sign-in').send({ autoRegister: false, currentPassword: PASSWORD }),
      meanwhile: () => Promise.resolve(),
    });
    expect([status, body]).toEqual([403, { error: 'Forbidden', message: NOT_AN_ADMIN_MESSAGE }]);
    expect((await db.signInSettings.findFirstOrThrow()).autoRegister).toBe(true);
  } finally {
    await db.user.update({ where: { id }, data: { platformRole: 'ADMIN' } });
  }
});

describe('a password that is replaced while what it confirmed is under way', () => {
  /** What comes of `ask` where the account has another password once that has waited for its row, or for what `also` holds. */
  const askedAsReplaced = (id: string, ask: () => PromiseLike<request.Response>, also?: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
    const { askedWhileHeld } = require('../../__tests__/helpers/lockWaits') as typeof import('../../__tests__/helpers/lockWaits');
    return askedWhileHeld(db, {
      lock: async (tx) => {
        await tx.user.update({ where: { id }, data: { passwordHash: 'another' } });
        await also?.(tx);
      },
      ask,
      meanwhile: () => Promise.resolve(),
    });
  };

  it('leaves how people sign in as it was', async () => {
    const { id } = await db.user.findUniqueOrThrow({ where: { email: 'admin@test.invalid' } });
    try {
      const { status, body } = await askedAsReplaced(id, () => admin.put('/api/admin/sign-in').send({ autoRegister: false, currentPassword: PASSWORD }),
        (tx) => tx.signInSettings.update({ where: { id: 1 }, data: { autoRegister: true } }));
      expect([status, body]).toEqual([401, { error: 'Authentication Failed', message: 'Current password is incorrect' }]);
      expect((await db.signInSettings.findFirstOrThrow()).autoRegister).toBe(true);
    } finally {
      await db.user.update({ where: { id }, data: { passwordHash } });
    }
  });

  it.each(['before the provider sends its owner back', 'after'] as const)('connects nobody to the account: replaced %s', async (when) => {
    const sub = when === 'after' ? 'avocet' : 'phalarope';
    const { id } = await account(`${sub}@test.invalid`);
    const agent = browser();
    await agent.post('/api/auth/login').send({ email: `${sub}@test.invalid`, password: PASSWORD });
    const start = await agent.post('/api/auth/openid/connect').send({ currentPassword: PASSWORD });
    provider.next = { person: { sub } };
    const back = () => agent.get('/api/auth/openid/callback').query(flowAt(start.body.url));
    if (when !== 'after') await db.user.update({ where: { id }, data: { passwordHash: 'another' } });
    const { headers } = await (when === 'after' ? askedAsReplaced(id, back) : back());
    expect(headers.location).toBe('/profile?openid_error=expired');
    expect(await db.user.count({ where: { oidcSubject: sub } })).toBe(0);
  });
});

describe('confirming a change without a password', () => {
  const now = () => Math.floor(Date.now() / 1000);
  const setup = (agent: Agent) => agent.post('/api/auth/mfa/setup').send({});

  it('takes signing in again at the provider, for one change', async () => {
    const { agent } = await signIn({ sub: 'dove', email: 'dove@test.invalid', email_verified: true });
    expect([(await setup(agent)).status, (await setup(agent)).body.code]).toEqual([401, 'CONFIRM_WITH_PROVIDER']);

    const back = await signIn({ sub: 'dove', auth_time: now() }, agent, '/api/auth/openid/confirm?next=/profile');
    expect(back.to).toBe('/profile');
    expect((await setup(agent)).status).toBe(200);
    expect((await setup(agent)).status).toBe(401);
    expect((await agent.post('/api/auth/change-password').send({ currentPassword: 'x', newPassword: PASSWORD })).status).toBe(400);
  });

  it('does not take an old sign-in at the provider, or someone else\'s', async () => {
    const { agent } = await signIn({ sub: 'dove' });
    for (const person of [{ sub: 'dove', auth_time: now() - 600 }, { sub: 'dove' }, { sub: 'wren', auth_time: now() }]) {
      const { to } = await signIn(person, agent, '/api/auth/openid/confirm?next=/profile');
      expect([person, to]).toEqual([person, '/profile?openid_error=not_confirmed']);
      expect((await setup(agent)).status).toBe(401);
    }
    expect((await browser().get('/api/auth/openid/confirm')).status).toBe(401);
  });
});

describe('a sign-in that was ended', () => {
  /** The server with its sessions where it keeps them, on this file's schema. `beforeRedirect` runs before each answer that sends the browser on. */
  function kept(beforeRedirect: () => Promise<unknown> = () => Promise.resolve()): Agent {
    const { sessionConfig } = require('../../config/session') as typeof import('../../config/session');
    const { createApp } = require('../../app') as typeof import('../../app');
    const express = require('express') as typeof import('express');
    const outer = express();
    outer.use((_req, res, next) => {
      res.redirect = (to: string | number) => {
        void beforeRedirect().then(() => {
          Reflect.deleteProperty(res, 'redirect');
          res.redirect(String(to));
        });
      };
      next();
    });
    outer.use(createApp({ session: sessionConfig, generalApiLimiter: false, setupGate: false }));
    return request.agent(outer).set('X-Forwarded-For', '10.2.0.1') as Agent;
  }
  const end = (id: string) => (require('../../services/sessionStore') as typeof import('../../services/sessionStore')).destroyUserLoginSessions(id);
  const expectEnded = async (agent: Agent) => {
    expect(await db.$queryRaw`SELECT sid FROM session`).toEqual([]);
    expect((await agent.get('/api/auth/me')).status).toBe(401);
  };
  afterAll(async () => {
    await (require('../../config/session') as typeof import('../../config/session')).sessionPool.end();
  });

  it('stays ended where that came before it was answered', async () => {
    const { id } = await account('wheatear@test.invalid', { oidcIssuer: provider.issuer, oidcSubject: 'wheatear' });
    // Its session is stored by then, and found to stand.
    const ended: number[] = [];
    const { agent, to } = await signIn({ sub: 'wheatear' }, kept(async () => { ended.push(await end(id)); }));
    expect(to).toBe('/dashboard');
    // Sent to the provider, and back.
    expect(ended).toEqual([0, 1]);
    await expectEnded(agent);
  });

  it('is ended before anything is logged, where the provider takes the account over', async () => {
    const { id } = await account('whinchat@test.invalid');
    const agent = kept();
    expect((await agent.post('/api/auth/login').send({ email: 'whinchat@test.invalid', password: PASSWORD })).status).toBe(200);
    await set({ matchBy: 'email' });
    // As where the server stops there.
    const systemLog = require('../../services/systemLog') as typeof import('../../services/systemLog');
    const logged = jest.spyOn(systemLog, 'writeSystemLog').mockRejectedValueOnce(new Error('Stopped'));
    await signIn({ sub: 'whinchat', email: 'whinchat@test.invalid', email_verified: true });
    expect(logged).toHaveBeenCalledWith(expect.objectContaining({ userId: id }));
    logged.mockRestore();
    expect((await db.user.findUniqueOrThrow({ where: { id } })).oidcSubject).toBe('whinchat');
    await expectEnded(agent);
  });

  it('stays ended where its owner was confirming a change at the provider', async () => {
    const session = require('../../utils/session') as typeof import('../../utils/session');
    const { agent } = await signIn({ sub: 'fieldfare', email: 'fieldfare@test.invalid', email_verified: true }, kept());
    const { id } = (await agent.get('/api/auth/me')).body.user as { id: string };
    const save = session.saveSession;
    const saved = jest.spyOn(session, 'saveSession').mockImplementationOnce(async (req) => {
      expect(await end(id)).toBe(1);
      return save(req);
    });
    expect((await signIn({ sub: 'fieldfare', auth_time: Math.floor(Date.now() / 1000) }, agent, '/api/auth/openid/confirm?next=/profile')).to).toBe('/profile');
    expect(saved).toHaveBeenCalledTimes(1);
    saved.mockRestore();
    await expectEnded(agent);
  });
});

describe('a confirmation the provider did not give', () => {
  const now = () => Math.floor(Date.now() / 1000);
  const LINE = 'Refused a confirmation through the OpenID Connect provider';
  let info: jest.SpyInstance;
  /** What each refused confirmation logged. */
  const refusals = () => info.mock.calls.filter(([message]) => message === LINE).map(([, meta]) => meta);
  const idOf = async (agent: Agent) => (await agent.get('/api/auth/me')).body.user.id as string;

  beforeEach(() => {
    const logger = (require('../../utils/logger') as typeof import('../../utils/logger')).default;
    info = jest.spyOn(logger, 'info');
  });
  afterEach(() => info.mockRestore());

  it('logs once which check failed and whose account it was, and nothing else', async () => {
    const { agent } = await signIn({ sub: 'turnstone', email: 'turnstone@test.invalid', email_verified: true });
    const id = await idOf(agent);
    const cases: [Person, string][] = [
      [{ sub: 'turnstone', auth_time: now() - 600 }, 'signed_in_earlier'],
      [{ sub: 'turnstone' }, 'no_auth_time'],
      [{ sub: 'osprey', auth_time: now() }, 'other_provider_account'],
    ];
    for (const [person, reason] of cases) {
      info.mockClear();
      const { to } = await signIn(person, agent, '/api/auth/openid/confirm?next=/profile');
      expect(to).toBe('/profile?openid_error=not_confirmed');
      expect(refusals()).toEqual([{ userId: id, path: 'confirming', reason }]);
    }

    // The browser is signed in to another account by the time the provider sends it back.
    await account('sanderling@test.invalid');
    provider.next = { person: { sub: 'turnstone', auth_time: now() } };
    const start = await agent.get('/api/auth/openid/confirm?next=/profile');
    await agent.post('/api/auth/logout');
    await agent.post('/api/auth/login').send({ email: 'sanderling@test.invalid', password: PASSWORD });
    info.mockClear();
    const end = await agent.get('/api/auth/openid/callback').query(flowAt(start.headers.location));
    expect(end.headers.location).toBe('/profile?openid_error=not_confirmed');
    expect(refusals()).toEqual([{ userId: id, path: 'confirming', reason: 'other_session' }]);
  });

  it('logs an earlier sign-in at the provider while connecting an account', async () => {
    await account('lapwing@test.invalid');
    const agent = browser();
    await agent.post('/api/auth/login').send({ email: 'lapwing@test.invalid', password: PASSWORD });
    const id = await idOf(agent);
    const connect = async (as: Person) => {
      const start = await agent.post('/api/auth/openid/connect').send({ currentPassword: PASSWORD });
      provider.next = { person: as };
      info.mockClear();
      return (await agent.get('/api/auth/openid/callback').query(flowAt(start.body.url))).headers.location;
    };
    expect(await connect({ sub: 'lapwing', auth_time: now() - 600 })).toBe('/profile?openid_error=not_confirmed');
    expect(refusals()).toEqual([{ userId: id, path: 'connecting', reason: 'signed_in_earlier' }]);
    expect(await connect({ sub: 'lapwing', auth_time: now() })).toBe('/profile');
    expect(refusals()).toEqual([]);
  });

  it('logs nothing when the provider confirms', async () => {
    const { agent } = await signIn({ sub: 'godwit', email: 'godwit@test.invalid', email_verified: true });
    info.mockClear();
    expect((await signIn({ sub: 'godwit', auth_time: now() }, agent, '/api/auth/openid/confirm?next=/profile')).to).toBe('/profile');
    expect(refusals()).toEqual([]);
  });
});

describe('signing out in another tab while the provider is asked, or an account waited for', () => {
  const now = () => Math.floor(Date.now() / 1000);
  const me = async (agent: Agent) => (await agent.get('/api/auth/me')).status;
  /** Signs a browser out with its cookie alone, as another tab of it does. */
  async function signOut(agent: Agent) {
    const { value } = agent.jar.getCookie('cozyvtt.sid', { domain: '127.0.0.1', path: '/', secure: false, script: false }) ?? {};
    expect((await browser().post('/api/auth/logout').set('Cookie', `cozyvtt.sid=${value}`)).status).toBe(200);
  }

  beforeEach(() => {
    const { SIGN_IN_ASKED } = require('../../services/signedIn') as typeof import('../../services/signedIn');
    jest.replaceProperty(SIGN_IN_ASKED, 'againAfterMs', 0);
  });
  afterEach(() => jest.restoreAllMocks());

  it('connects nobody', async () => {
    const { id } = await account('greenshank@test.invalid');
    const agent = browser();
    await agent.post('/api/auth/login').send({ email: 'greenshank@test.invalid', password: PASSWORD });
    const start = await agent.post('/api/auth/openid/connect').send({ currentPassword: PASSWORD });
    provider.next = { person: { sub: 'greenshank' }, meanwhile: () => signOut(agent) };
    const end = await agent.get('/api/auth/openid/callback').query(flowAt(start.body.url));
    expect(end.headers.location).toBe('/profile?openid_error=expired');
    expect((await db.user.findUniqueOrThrow({ where: { id } })).oidcSubject).toBeNull();
    expect(await me(agent)).toBe(401);
  });

  it('confirms nothing, and does not sign the browser in again', async () => {
    const { agent } = await signIn({ sub: 'corncrake', email: 'corncrake@test.invalid', email_verified: true });
    const start = await agent.get('/api/auth/openid/confirm?next=/profile');
    provider.next = { person: { sub: 'corncrake', auth_time: now() }, meanwhile: () => signOut(agent) };
    const end = await agent.get('/api/auth/openid/callback').query(flowAt(start.headers.location));
    expect(end.headers.location).toBe('/profile?openid_error=not_confirmed');
    expect(await me(agent)).toBe(401);
  });

  it('changes nothing that was confirmed', async () => {
    const { agent } = await signIn({ sub: 'stonechat', email: 'stonechat@test.invalid', email_verified: true });
    const { id } = await db.user.findUniqueOrThrow({ where: { email: 'stonechat@test.invalid' } });
    expect((await signIn({ sub: 'stonechat', auth_time: now() }, agent, '/api/auth/openid/confirm?next=/profile')).to).toBe('/profile');
    // Loaded here, as the app is: they read the database's address when they are.
    const { askedWhileHeld } = require('../../__tests__/helpers/lockWaits') as typeof import('../../__tests__/helpers/lockWaits');
    const { NOT_SIGNED_IN } = require('../../__tests__/helpers/signedIn') as typeof import('../../__tests__/helpers/signedIn');
    const { status, body } = await askedWhileHeld(db, {
      lock: (tx) => tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id} FOR UPDATE`,
      ask: () => agent.post('/api/auth/mfa/setup').send({}),
      meanwhile: () => signOut(agent),
    });
    expect({ status, body: body as unknown }).toEqual(NOT_SIGNED_IN);
    expect((await db.user.findUniqueOrThrow({ where: { id } })).mfaSecret).toBeNull();
  });
});

describe('turning password sign-in off', () => {
  it('needs a provider known to work, and then keeps it as it is', async () => {
    const off = { passwordSignIn: false, currentPassword: PASSWORD };
    expect((await admin.put('/api/admin/sign-in').send({ ...off, openidEnabled: false })).status).toBe(409);
    // This administrator signed in with a password.
    expect((await admin.put('/api/admin/sign-in').send(off)).body.message).toMatch(/^Sign out and in again/);
    expect((await admin.get('/api/admin/sign-in')).body.canTurnOffPasswordSignIn).toBe(false);

    const { id } = await db.user.findUniqueOrThrow({ where: { email: 'admin@test.invalid' } });
    await db.user.update({ where: { id }, data: { oidcIssuer: provider.issuer, oidcSubject: 'admin' } });
    const { agent } = await signIn({ sub: 'admin' });
    expect((await agent.get('/api/admin/sign-in')).body.canTurnOffPasswordSignIn).toBe(true);
    expect((await agent.put('/api/admin/sign-in').send(off)).body.passwordSignIn).toBe(false);

    const login = { email: 'admin@test.invalid', password: PASSWORD };
    expect((await browser().post('/api/auth/login').send(login)).status).toBe(403);
    expect((await browser().post('/api/auth/register').send({ ...login, displayName: 'x' })).status).toBe(403);
    expect((await browser().get('/api/auth/registration-status')).body.allowRegistration).toBe(false);
    for (const change of [{ openidEnabled: false }, { clientSecret: null }, { adminGroup: 'x' }]) {
      expect((await agent.put('/api/admin/sign-in').send({ ...change, currentPassword: PASSWORD })).status).toBe(409);
    }

    // The way back in from outside, and with the provider no longer usable.
    process.env.ALLOW_PASSWORD_AUTHENTICATION = 'true';
    expect((await browser().post('/api/auth/login').send(login)).status).toBe(200);
    delete process.env.ALLOW_PASSWORD_AUTHENTICATION;
    await db.signInSettings.updateMany({ data: { clientSecret: 'sealed-under-another-secret' } });
    expect((await browser().post('/api/auth/login').send(login)).status).toBe(200);

    // Completing the provider again would turn passwords off at once, unproven.
    const again = { clientSecret: CLIENT_SECRET, currentPassword: PASSWORD };
    expect((await agent.put('/api/admin/sign-in').send(again)).status).toBe(409);
    expect((await agent.put('/api/admin/sign-in').send({ ...again, passwordSignIn: true })).body.passwordSignIn).toBe(true);
  });
});
