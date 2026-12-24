/**
 * The app the integration tests drive is the one the server runs.
 *
 * server.ts used to put its app together itself, and the test app kept a
 * copy of the parts it wanted. The copy left out the security headers, CORS,
 * the proxy setting, the server's session cookie, the password-change and
 * administrator two-factor gates and the general request limit, so no suite
 * could tell if one of them went missing or moved. Both are now built by the
 * same function, and the test app differs from the server only where sessions
 * are kept, the general limit and the setup gate. These check what the copy
 * used to leave out.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import net, { type AddressInfo } from 'net';
import type { Server } from 'http';
import request from 'supertest';
import { createTestApp } from './helpers/test-app';
import { appLayers } from './helpers/routeInventory';
import { prisma, createTestUser, cleanupUsers, TEST_PASSWORD } from './helpers/db';
import { createApp, createGeneralApiLimiter } from '../app';
import { sessionOptions } from '../config/sessionOptions';
import { originCheck } from '../middleware/originCheck';
import { refuseWhileDatabaseIsReplaced } from '../middleware/restoreGate';
import { requireSetupComplete } from '../middleware/setup';
import { requirePasswordChanged } from '../middleware/passwordChange';
import { requireAdminMfa } from '../middleware/adminMfa';
import { authenticateApiKey } from '../middleware/apiKeys';

const app = createTestApp();
const created: string[] = [];

afterAll(async () => {
  await cleanupUsers(created);
  await prisma.$disconnect();
});

/** The cookies a response set, each as sent. */
const cookiesOf = (res: request.Response): string[] => (res.headers['set-cookie'] as unknown as string[] | undefined) ?? [];

describe('the security headers', () => {
  it.each([
    ['an answer', '/api/config'],
    ['a not-found answer', '/api/no-such-route'],
  ])('come with %s', async (_what, path) => {
    const res = await request(app).get(path);

    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  // Every header the security step adds, by name and value. A change to the
  // headers library or to middleware/securityHeaders.ts shows here. The
  // deployment guide quotes the HSTS value, and the policy has to stay in step
  // with the app page's. The live table's answers are held to the same ones in
  // websocket/__tests__/socketSecurityHeaders.integration.test.ts.
  describe('are exactly these', () => {
    // What a response carries for its body, its connection and CORS.
    const NOT_SECURITY = ['access-control-allow-credentials', 'access-control-allow-origin', 'connection', 'content-length', 'content-type', 'date', 'etag', 'vary'];

    let server: Server;
    beforeAll((done) => {
      server = app.listen(0, '127.0.0.1', () => done());
    });
    afterAll((done) => {
      server.close(() => done());
    });

    /**
     * The status line and header lines of the answer to a request written out
     * by hand, so that it can carry any Host line, or none.
     */
    function answerTo(host: string | null): Promise<{ status: string; headers: string[] }> {
      return new Promise((resolve, reject) => {
        const { port } = server.address() as AddressInfo;
        const socket = net.connect(port, '127.0.0.1');
        let received = '';
        socket.setEncoding('latin1');
        socket.on('data', (chunk) => (received += chunk));
        socket.on('error', reject);
        socket.on('end', () => {
          const [status, ...headers] = received.split('\r\n\r\n')[0].split('\r\n');
          resolve({ status, headers });
        });
        // HTTP/1.0, which may leave Host out and is closed after the answer.
        socket.write(`GET /api/no-such-route HTTP/1.0\r\n${host === null ? '' : `Host: ${host}\r\n`}\r\n`);
      });
    }

    /** The live table's socket on this host only, on any port. */
    const socketsOn = (name: string) => `ws://${name}:* wss://${name}:*`;

    // The Host line is the client's. One that is not a plain host and port
    // adds no source to connect-src.
    it.each<[string, string | null, string]>([
      ['a plain host', 'table.example', socketsOn('table.example')],
      ['a host with a port', 'table.example:8443', socketsOn('table.example')],
      ['an IPv6 address in brackets', '[2001:db8::7]:8160', socketsOn('[2001:db8::7]')],
      ['a Host with characters no host has', "evil.example'*", ''],
      ['a Host that tries to add a directive', 'evil.example; script-src *', ''],
      ['an empty Host', '', ''],
      ['no Host line', null, ''],
    ])('for %s', async (_what, host, sockets) => {
      const { status, headers } = await answerTo(host);

      expect(status).toBe('HTTP/1.1 404 Not Found');
      expect(headers.filter((line) => !NOT_SECURITY.includes(line.slice(0, line.indexOf(':')).toLowerCase())).sort()).toEqual([
        'Content-Security-Policy: ' +
          [
            "default-src 'self'",
            "base-uri 'self'",
            "font-src 'self'",
            "form-action 'self'",
            "frame-ancestors 'none'",
            "img-src 'self' data: blob:",
            "object-src 'none'",
            "script-src 'self'",
            "script-src-attr 'none'",
            "style-src 'self' 'unsafe-inline'",
            'upgrade-insecure-requests',
            // Named outright: 'self' alone does not match ws: and wss: in
            // every supported browser.
            `connect-src 'self' ${sockets}`,
            "media-src 'self'",
          ].join(';'),
        'Cross-Origin-Opener-Policy: same-origin',
        'Cross-Origin-Resource-Policy: same-origin',
        'Origin-Agent-Cluster: ?1',
        'Referrer-Policy: no-referrer',
        'Strict-Transport-Security: max-age=31536000; includeSubDomains',
        'X-Content-Type-Options: nosniff',
        'X-DNS-Prefetch-Control: off',
        'X-Download-Options: noopen',
        'X-Frame-Options: SAMEORIGIN',
        'X-Permitted-Cross-Domain-Policies: none',
        'X-XSS-Protection: 0',
      ]);
    });
  });
});

describe('the not-found answer', () => {
  it.each([
    ['GET', '/api/no-such-route'],
    ['POST', '/api/campaigns/no-such-campaign/no-such-thing'],
    ['GET', '/no-such-page'],
  ])('is the JSON body for %s %s', async (method, path) => {
    const res = method === 'GET' ? await request(app).get(path) : await request(app).post(path).send({});

    expect(res.status).toBe(404);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.body).toEqual({ error: 'Not Found', message: 'The requested resource does not exist' });
  });
});

describe('the session cookie', () => {
  async function signIn(headers: Record<string, string> = {}): Promise<string> {
    const user = await createTestUser({ displayName: 'Cookie' });
    created.push(user.id);
    const res = await request(app).post('/api/auth/login').set(headers).send({ email: user.email, password: TEST_PASSWORD });
    expect(res.status).toBe(200);
    const cookie = cookiesOf(res).find((c) => c.startsWith('cozyvtt.sid='));
    expect(cookie).toBeDefined();
    return cookie ?? '';
  }

  it('is the server\'s: named cozyvtt.sid, out of reach of scripts, and not sent along by other sites', async () => {
    const cookie = await signIn();

    expect(cookie).toMatch(/; HttpOnly/);
    expect(cookie).toMatch(/; SameSite=Lax/);
    expect(cookie).not.toMatch(/; Secure/);
  });

  it('is marked Secure when the proxy in front says the visitor came over HTTPS', async () => {
    const cookie = await signIn({ 'X-Forwarded-Proto': 'https' });

    expect(cookie).toMatch(/; Secure/);
  });
});

describe('the password-change gate', () => {
  it('holds an account with an administrator-issued password to changing it', async () => {
    const user = await createTestUser({ displayName: 'Must change' });
    created.push(user.id);
    await prisma.user.update({ where: { id: user.id }, data: { mustChangePassword: true } });
    const agent = request.agent(app);
    expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);

    const refused = await agent.get('/api/campaigns');

    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await agent.get('/api/auth/me')).status).toBe(200);
  });
});

describe('the order a request meets the middleware in', () => {
  // The app as the server builds it: every gate on, the general limit included.
  const limiter = createGeneralApiLimiter();
  const layers = appLayers(createApp({ session: { ...sessionOptions, secret: 'test-secret-do-not-use-in-production' }, generalApiLimiter: limiter }));
  const by = (handle: unknown) => layers.findIndex((layer) => layer.handle === handle);
  const named = (name: string) => layers.findIndex((layer) => layer.name === name);

  const steps: Array<[string, number]> = [
    ['the security headers', named('securityHeaders')],
    ['CORS', named('corsMiddleware')],
    ['the cross-site check', by(originCheck)],
    ['the restore gate', by(refuseWhileDatabaseIsReplaced)],
    ['the session, skipped for API keys', named('sessionUnlessApiKey')],
    ['the setup gate', by(requireSetupComplete)],
    ['the health check', layers.findIndex((layer) => layer.route && layer.path === '/health')],
    ['the general limit', by(limiter)],
    ['the API key check', by(authenticateApiKey)],
    ['the password-change gate', by(requirePasswordChanged)],
    ['the administrator two-factor gate', by(requireAdminMfa)],
    ['the first router', named('router')],
  ];

  it('has every step', () => {
    expect(steps.filter(([, index]) => index < 0).map(([step]) => step)).toEqual([]);
  });

  it('runs them in the server\'s order', () => {
    const sorted = [...steps].sort((a, b) => a[1] - b[1]).map(([step]) => step);
    expect(sorted).toEqual(steps.map(([step]) => step));
  });

  it('puts every router after the gates', () => {
    const lastGate = by(requireAdminMfa);
    const routers = layers.flatMap((layer, index) => (layer.name === 'router' ? [index] : []));
    expect(routers.length).toBeGreaterThan(10);
    expect(routers.filter((index) => index < lastGate)).toEqual([]);
  });

  it('mounts the restore gate, the general limit, the API key check and the two account gates on /api, and the setup gate on every path', () => {
    const at = (handle: unknown) => layers[by(handle)]?.path;
    expect([refuseWhileDatabaseIsReplaced, limiter, authenticateApiKey, requirePasswordChanged, requireAdminMfa].map(at)).toEqual(['/api', '/api', '/api', '/api', '/api']);
    expect(at(requireSetupComplete)).toBe('');
  });
});
