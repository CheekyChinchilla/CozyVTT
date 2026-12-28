/**
 * Every answer the socket server gives over HTTP carries the security headers
 * Express's answers carry, by name and value.
 *
 * Socket.io answers /socket.io on the HTTP server ahead of Express, so the
 * app's own step never sees those requests. The server here is put together
 * as server.ts does it, with the server's own initializeWebSocket. Each answer
 * is compared with an Express answer to the same Host line, and
 * appAssembly.e2e.test.ts holds what those are.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import express from 'express';
import session from 'express-session';
import net, { type AddressInfo } from 'net';
import { createServer, type Server as HTTPServer } from 'http';
import type { Server as IOServer } from 'socket.io';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { cleanupUsers, createTestUser, prisma } from '../../__tests__/helpers/db';
import { sessionConfig, sessionPool } from '../../config/session';
import { initializeWebSocket } from '..';

interface Answer {
  status: string;
  /** The header lines as sent, a repeated one as often as it was sent. */
  headers: string[];
  body: string;
}

let httpServer: HTTPServer;
let io: IOServer;
let userId = '';
/** The Cookie line of somebody signed in, for whom alone a connection opens. */
let SIGNED_IN = '';

beforeAll(async () => {
  userId = (await createTestUser({ displayName: 'Headers' })).id;
  const app = express().use('/sign-in', session(sessionConfig), (req, res) => {
    req.session.userId = userId;
    res.json({});
  });
  SIGNED_IN = `Cookie: ${(await request(app).get('/sign-in')).headers['set-cookie'][0].split(';')[0]}`;
  httpServer = createServer(createTestApp());
  io = initializeWebSocket(httpServer);
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
});

afterAll(async () => {
  await io.close();
  await cleanupUsers([userId]);
  await sessionPool.end();
  await prisma.$disconnect();
});

const UPGRADE = ['Connection: Upgrade', 'Upgrade: websocket', 'Sec-WebSocket-Version: 13', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ=='];

/** The answer to a request written out by hand, so that it can carry any Host line. */
function send(host: string, requestLine: string, lines: string[] = ['Connection: close'], body = ''): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const socket = net.connect((httpServer.address() as AddressInfo).port, '127.0.0.1');
    let received = '';
    const settle = () => {
      const [head, ...rest] = received.split('\r\n\r\n');
      const [status, ...headers] = head.split('\r\n');
      socket.destroy();
      resolve({ status, headers, body: rest.join('\r\n\r\n') });
    };
    socket.setEncoding('latin1');
    socket.on('data', (chunk) => {
      received += chunk;
      // An opened WebSocket stays open: its headers are the whole answer.
      if (received.startsWith('HTTP/1.1 101') && received.includes('\r\n\r\n')) settle();
    });
    socket.on('end', settle);
    socket.on('error', reject);
    const length = body ? [`Content-Length: ${Buffer.byteLength(body)}`] : [];
    socket.write([`${requestLine} HTTP/1.1`, `Host: ${host}`, ...lines, ...length, '', body].join('\r\n'));
  });
}

const POLLING = '/socket.io/?EIO=4&transport=polling';

/** The path of a polling session just opened. */
async function openSession(host: string): Promise<string> {
  const { body } = await send(host, `GET ${POLLING}`, ['Connection: close', SIGNED_IN]);
  const sid = /"sid":"([^"]+)"/.exec(body)?.[1];
  if (!sid) throw new Error(`No session id in the handshake: ${body}`);
  return `${POLLING}&sid=${sid}`;
}

const nameOf = (line: string) => line.slice(0, line.indexOf(':')).toLowerCase();

// What an Express answer carries for its body, its connection and CORS.
const NOT_SECURITY = ['access-control-allow-credentials', 'access-control-allow-origin', 'connection', 'content-length', 'content-type', 'date', 'etag', 'vary'];

/** The security header lines of an Express answer to this Host. */
async function expressSends(host: string): Promise<string[]> {
  const { status, headers } = await send(host, 'GET /api/no-such-route');
  expect(status).toBe('HTTP/1.1 404 Not Found');
  const lines = headers.filter((line) => !NOT_SECURITY.includes(nameOf(line)));
  expect(lines.map(nameOf)).toEqual(expect.arrayContaining(['content-security-policy', 'strict-transport-security', 'x-content-type-options']));
  return lines.sort();
}

const HOSTS: Array<[string, string]> = [
  ['a plain Host', 'table.example'],
  ['a malformed Host', 'evil.example; script-src *'],
];

const ANSWERS: Array<[string, string, (host: string) => Promise<Answer>]> = [
  ['the polling handshake', '200 OK', (host) => send(host, `GET ${POLLING}`, ['Connection: close', SIGNED_IN])],
  ['a handshake nobody signed in for', '403 Forbidden', (host) => send(host, `GET ${POLLING}`)],
  ['a polling POST', '200 OK', async (host) => send(host, `POST ${await openSession(host)}`, ['Connection: close', 'Content-Type: text/plain'], '40')],
  ['an unknown session id', '400 Bad Request', (host) => send(host, `GET ${POLLING}&sid=no-such-session`)],
  ['a handshake from another site', '403 Forbidden', (host) => send(host, `GET ${POLLING}`, ['Connection: close', 'Sec-Fetch-Site: cross-site', 'Origin: http://elsewhere.example'])],
  ['a CORS preflight', '204 No Content', (host) => send(host, `OPTIONS ${POLLING}`, ['Connection: close', 'Origin: http://localhost:3000', 'Access-Control-Request-Method: POST'])],
  ['the client script the socket server offers', '200 OK', (host) => send(host, 'GET /socket.io/socket.io.js')],
  ['a WebSocket opened directly', '101 Switching Protocols', (host) => send(host, 'GET /socket.io/?EIO=4&transport=websocket', [...UPGRADE, SIGNED_IN])],
  [
    'a polling session moved to a WebSocket',
    '101 Switching Protocols',
    async (host) => send(host, `GET ${(await openSession(host)).replace('transport=polling', 'transport=websocket')}`, UPGRADE),
  ],
];

describe.each(HOSTS)('for %s', (_which, host) => {
  it.each(ANSWERS)("the answer to %s carries the headers of Express's", async (_what, status, ask) => {
    const expected = await expressSends(host);
    const answer = await ask(host);

    expect(answer.status).toBe(`HTTP/1.1 ${status}`);
    const names = expected.map(nameOf);
    expect(answer.headers.filter((line) => names.includes(nameOf(line))).sort()).toEqual(expected);
  });
});

// The answer to a poll holds what the live table sends, text another client
// wrote included. It is plain text, and a browser is told to take it as that.
it('an answer that repeats text a client sent is plain text a browser may not take for anything else', async () => {
  const session = await openSession('table.example');
  await send('table.example', `POST ${session}`, ['Connection: close', 'Content-Type: text/plain'], '40/<b>no such table</b>,');
  const answer = await send('table.example', `GET ${session}`);

  expect(answer.body).toContain('<b>no such table</b>');
  expect(answer.headers).toContain('Content-Type: text/plain; charset=UTF-8');
  expect(answer.headers).toContain('X-Content-Type-Options: nosniff');
});

// Socket.io writes the refusal of a WebSocket straight to the connection, as
// fixed text with no way to add a header. It holds nothing the client sent.
it.each([
  ['an unknown session id', '/socket.io/?EIO=4&transport=websocket&sid=no-such-session', [], 'Session ID unknown'],
  ['want of a sign-in', '/socket.io/?EIO=4&transport=websocket', [], 'Unauthorized'],
  ['another site', '/socket.io/?EIO=4&transport=websocket', ['Sec-Fetch-Site: cross-site', 'Origin: http://elsewhere.example'], 'Requests from another site are not accepted'],
])('a WebSocket refused for %s is answered with fixed text and no headers of ours', async (_why, path, lines, text) => {
  const answer = await send('table.example', `GET ${path}`, [...UPGRADE, ...lines]);

  expect(answer).toEqual({
    status: 'HTTP/1.1 400 Bad Request',
    headers: ['Connection: close', 'Content-type: text/html', `Content-Length: ${text.length}`],
    body: text,
  });
});
