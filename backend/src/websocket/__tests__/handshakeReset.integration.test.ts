/**
 * A connection to the live table whose sender resets it while the server is
 * still reading its session: Node listens for no error on it by then, and one
 * nobody listens for ends the process. The server here is put together as
 * server.ts does it, with the server's own initializeWebSocket.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import express from 'express';
import session from 'express-session';
import { createServer, type Server as HTTPServer } from 'http';
import net, { type AddressInfo } from 'net';
import type { Server as IOServer } from 'socket.io';
import request from 'supertest';
import { cleanupUsers, createTestUser, prisma } from '../../__tests__/helpers/db';
import { soon } from '../../__tests__/helpers/soon';
import { sessionConfig, sessionPool } from '../../config/session';
import { initializeWebSocket } from '..';

let httpServer: HTTPServer;
let io: IOServer;
let userId = '';

beforeAll(async () => {
  userId = (await createTestUser({ displayName: 'Reset' })).id;
  const app = express().use(session(sessionConfig)).post('/sign-in', (req, res) => {
    req.session.userId = userId;
    res.json({});
  });
  httpServer = createServer(app);
  io = initializeWebSocket(httpServer);
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
});
afterAll(async () => {
  await io.close();
  await cleanupUsers([userId]);
  await sessionPool.end();
  await prisma.$disconnect();
});

const after = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });

/** Ask for a WebSocket: the connection, and all it has been answered. */
function ask(cookie: string): { client: net.Socket; heard: () => string } {
  const client = net.connect((httpServer.address() as AddressInfo).port, '127.0.0.1');
  let heard = '';
  client.on('data', (piece: Buffer) => { heard += piece.toString('latin1'); });
  client.on('error', () => { /* its own */ });
  client.write([
    'GET /socket.io/?EIO=4&transport=websocket HTTP/1.1', 'Host: table.example', `Cookie: ${cookie}`, 'Connection: Upgrade', 'Upgrade: websocket',
    'Sec-WebSocket-Version: 13', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', '', '',
  ].join('\r\n'));
  return { client, heard: () => heard };
}

it('ends with that connection, and the server goes on', async () => {
  const cookie = (await request(httpServer).post('/sign-in')).headers['set-cookie'][0].split(';')[0];
  const { store } = sessionConfig;
  if (!store) throw new Error('the server keeps no sessions');
  // As from a database that is busy.
  const read = store.get;
  let reads = 0;
  jest.spyOn(store, 'get').mockImplementation((...args) => {
    reads += 1;
    setTimeout(() => { Reflect.apply(read, store, args); }, 200);
  });

  const { client } = ask(cookie);
  while (reads === 0) await after(5);
  client.resetAndDestroy();
  await after(300);
  jest.restoreAllMocks();
  expect(io.engine.clientsCount).toBe(0);

  const next = ask(cookie);
  await soon(() => next.heard() !== '');
  next.client.destroy();
  expect(next.heard()).toMatch(/^HTTP\/1.1 101/);
});
