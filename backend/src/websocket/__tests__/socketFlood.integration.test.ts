/**
 * One socket cannot make the server work, or hold replies, without limit.
 *
 * `ping` was answered every time with no ceiling, so a client that sent it
 * at line rate and never read its socket made the server queue a `pong` for
 * each: half a million in five seconds from one signed-in account, held in
 * memory until the connection closed. Nothing bounded how many events one
 * socket could send in all, nor how much the server would hold for a
 * client that does not read.
 *
 * A player's wall and light edits were refused for not being the GM's
 * before the edit ceiling was counted, so each one sent an `error`, however
 * many came.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { request as httpRequest } from 'http';
import type { Socket as ServerSocket } from 'socket.io';
import type { Socket as ClientSocket } from 'socket.io-client';
import { prisma } from '../../config/database';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { ON_ITS_WAY_MS, soon } from '../../__tests__/helpers/soon';
import fs from 'fs';
import path from 'path';
import {
  SOCKET_CEILINGS, SOCKET_EVENTS_PER_SECOND, MAP_EDITS_PER_SECOND, REJOIN_EVENTS, buildWsFogState, tellingFog,
} from '../shared';
import { tellInMapTurn } from '../../utils/mapTokens';
import { bytesTaken, bytesUnderWay, UNDER_WAY } from '../../utils/underWay';
import { TOO_MANY_WAITING, TURN_DID_NOT_COME } from '../mapAccess';
import { toJson } from '../../utils/prisma-json';
import {
  MAX_QUEUED_PACKETS, MAX_QUEUED_BYTES, MAX_QUEUED_BYTES_PER_USER, outgoingQueueOf, PACKET, QUEUED_IN_ALL, queuedBytesInAll, queuedBytesOfUser,
} from '../outgoingQueue';

jest.setTimeout(60000);

const runId = randomUUID().slice(0, 8);
let counter = 0;

let server: WsTestServer;
let campaignId: string;
let mapId: string;
const users: string[] = [];
/** Each server socket by its id, as it connects. */
const serverSockets = new Map<string, ServerSocket>();
/** How many `probe` events reached a handler, by server socket id. */
const probes = new Map<string, number>();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Everything `client` receives of `event` from now on. */
function collect<T = unknown>(client: ClientSocket, event: string): T[] {
  const seen: T[] = [];
  client.on(event, (data: T) => seen.push(data));
  return seen;
}

/** The messages of every `error` `client` receives from now on. */
function errorsTo(client: ClientSocket): string[] {
  const seen: string[] = [];
  client.on('error', (data: { message?: string }) => seen.push(String(data?.message)));
  return seen;
}

/** Wait until `done` holds, then a little longer, so anything still coming has arrived. */
async function settle(done: () => boolean, timeoutMs = 10000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!done() && Date.now() < until) await sleep(25);
  await sleep(300);
}

async function newUser(role: 'PLAYER' | 'GM' | null): Promise<{ id: string; cookie: string }> {
  counter += 1;
  const user = await prisma.user.create({
    data: { email: `flood-${counter}-${runId}@test.cozyvtt.local`, passwordHash: 'not-used-by-socket-auth', displayName: `Flood ${counter}` },
  });
  users.push(user.id);
  if (role) await prisma.campaignMembership.create({ data: { userId: user.id, campaignId, role, characterIds: [] } });
  return { id: user.id, cookie: await server.loginAs(user.id) };
}

/** The server's end of a client's connection. */
function serverEnd(client: ClientSocket): ServerSocket {
  const found = client.id ? serverSockets.get(client.id) : undefined;
  if (!found) throw new Error('no server socket for this client');
  return found;
}

beforeAll(async () => {
  counter += 1;
  const owner = await prisma.user.create({
    data: { email: `flood-owner-${runId}@test.cozyvtt.local`, passwordHash: 'not-used-by-socket-auth', displayName: 'Flood owner' },
  });
  users.push(owner.id);
  campaignId = (await prisma.campaign.create({ data: { name: `Flood ${runId}`, ownerId: owner.id, vibeSettings: {}, status: 'ACTIVE' } })).id;
  mapId = (await prisma.map.create({
    data: {
      campaignId, name: 'Flood Map', imageUrl: '/api/assets/maps/none', baseLayerUrl: '/api/assets/maps/none',
      width: 20, height: 20, gridSize: 50, annotations: [], tokens: [],
    },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  server = await createWsTestServer();
  server.io.on('connection', (socket: ServerSocket) => {
    serverSockets.set(socket.id, socket);
    // An event no handler of the app's takes, counted when it reaches one.
    socket.on('probe', () => probes.set(socket.id, (probes.get(socket.id) ?? 0) + 1));
  });
});

afterAll(async () => {
  await server?.close();
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: { in: users } } });
  await prisma.$disconnect();
});

describe('ping', () => {
  it(`is answered ${SOCKET_CEILINGS.ping.windows[0].limit} times a second, and the sender is told once`, async () => {
    const user = await newUser(null);
    const client = await server.connectClient(user.cookie);
    const pongs = collect(client, 'pong');
    const errors = errorsTo(client);

    // Within what one socket may send in all, so only this ceiling is met.
    for (let i = 0; i < SOCKET_EVENTS_PER_SECOND / 2; i += 1) client.emit('ping');
    await settle(() => pongs.length >= SOCKET_CEILINGS.ping.windows[0].limit && errors.length > 0);

    // Sent in far less than a second; at most two windows' worth if not.
    expect(pongs.length).toBeGreaterThanOrEqual(SOCKET_CEILINGS.ping.windows[0].limit);
    expect(pongs.length).toBeLessThanOrEqual(2 * SOCKET_CEILINGS.ping.windows[0].limit);
    expect(errors).toEqual([SOCKET_CEILINGS.ping.refusal]);
    client.disconnect();
  });
});

describe('every event one socket sends', () => {
  it(`is taken ${SOCKET_EVENTS_PER_SECOND} a second, the rest dropped, and the sender told once`, async () => {
    const user = await newUser(null);
    const client = await server.connectClient(user.cookie);
    const errors = errorsTo(client);
    const socket = serverEnd(client);

    for (let i = 0; i < 3 * SOCKET_EVENTS_PER_SECOND; i += 1) client.emit('probe', i);
    await settle(() => (probes.get(socket.id) ?? 0) >= SOCKET_EVENTS_PER_SECOND && errors.length > 0);

    const handled = probes.get(socket.id) ?? 0;
    expect(handled).toBeGreaterThanOrEqual(SOCKET_EVENTS_PER_SECOND);
    expect(handled).toBeLessThanOrEqual(2 * SOCKET_EVENTS_PER_SECOND);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^Too many messages at once from this page/);
    client.disconnect();
  });

  it('is counted for each socket on its own', async () => {
    const user = await newUser(null);
    const first = await server.connectClient(user.cookie);
    const second = await server.connectClient(user.cookie);
    for (let i = 0; i < SOCKET_EVENTS_PER_SECOND; i += 1) first.emit('probe', i);
    for (let i = 0; i < SOCKET_EVENTS_PER_SECOND; i += 1) second.emit('probe', i);
    await settle(() => (probes.get(serverEnd(first).id) ?? 0) + (probes.get(serverEnd(second).id) ?? 0) >= 2 * SOCKET_EVENTS_PER_SECOND);

    expect(probes.get(serverEnd(first).id)).toBe(SOCKET_EVENTS_PER_SECOND);
    expect(probes.get(serverEnd(second).id)).toBe(SOCKET_EVENTS_PER_SECOND);
    first.disconnect();
    second.disconnect();
  });
});

describe('what the server holds for a client that does not read', () => {
  /**
   * The client stops reading: its connection's transport cannot take more,
   * as a WebSocket's is while a send waits for the client's network, so
   * every packet after this waits in the server's memory.
   */
  function stopReading(socket: ServerSocket): void {
    socket.conn.transport.writable = false;
  }

  it(`ends the connection past ${MAX_QUEUED_BYTES} bytes waiting`, async () => {
    const user = await newUser(null);
    const client = await server.connectClient(user.cookie);
    const socket = serverEnd(client);
    const closed = new Promise<string>((resolve) => socket.on('disconnect', resolve));
    stopReading(socket);

    const chunk = 'x'.repeat(1024 * 1024);
    for (let sent = 0; sent <= MAX_QUEUED_BYTES + chunk.length && socket.connected; sent += chunk.length) {
      socket.emit('probe-reply', chunk);
    }
    await expect(Promise.race([closed, sleep(3000).then(() => 'still open')])).resolves.not.toBe('still open');
    expect(socket.connected).toBe(false);
  });

  it(`ends the connection past ${MAX_QUEUED_PACKETS} packets waiting`, async () => {
    const user = await newUser(null);
    const client = await server.connectClient(user.cookie);
    const socket = serverEnd(client);
    const closed = new Promise<string>((resolve) => socket.on('disconnect', resolve));
    stopReading(socket);

    for (let i = 0; i <= MAX_QUEUED_PACKETS && socket.connected; i += 1) socket.emit('probe-reply', i);
    await expect(Promise.race([closed, sleep(3000).then(() => 'still open')])).resolves.not.toBe('still open');
    expect(socket.connected).toBe(false);
  });

  it('leaves alone a client that reads what it is sent', async () => {
    const user = await newUser(null);
    const client = await server.connectClient(user.cookie);
    const socket = serverEnd(client);
    const received = collect(client, 'probe-reply');

    const chunk = 'x'.repeat(256 * 1024);
    const count = Math.ceil((2 * MAX_QUEUED_BYTES) / chunk.length);
    for (let i = 0; i < count; i += 1) {
      socket.emit('probe-reply', chunk);
      // Never more under way than a third of what may be, however busy the machine is.
      if (i % 8 === 7) await soon(() => received.length >= i - 12);
    }
    await settle(() => received.length >= count, 20000);
    expect(received).toHaveLength(count);
    expect(socket.connected).toBe(true);
    client.disconnect();
  });
});

/** A field of something whose type does not tell of it. */
const fieldOf = (of: unknown, name: string): unknown => (typeof of === 'object' && of !== null ? Reflect.get(of, name) : undefined);
/** Has a client's own end of the network stop reading, or go on, as a program can. */
function reading(client: ClientSocket, how: 'pause' | 'resume'): void {
  const webSocket = fieldOf(client.io.engine.transport, 'ws');
  const does = fieldOf(webSocket, how);
  if (typeof does !== 'function') throw new Error('this client has no WebSocket to hold');
  Reflect.apply(does, webSocket, []);
}
const MB = 1024 * 1024;

describe('what was handed to the network and has not gone', () => {
  it('counts until the client reads it, however often it is handed more', async () => {
    const user = await newUser(null);
    const client = await server.connectClient(user.cookie);
    const socket = serverEnd(client);
    const received = collect(client, 'probe-reply');
    let handedOver = 0;
    socket.conn.on('flush', () => { handedOver += 1; });
    reading(client, 'pause');
    // Handed over at once, and more than the network takes of its own accord.
    socket.emit('probe-reply', 'x'.repeat(7 * MB));
    await sleep(200);
    expect(handedOver).toBe(1);
    expect(queuedBytesOfUser(user.id)).toBeGreaterThan(7 * MB);
    socket.emit('probe-reply', 'x'.repeat(4 * MB));
    socket.emit('probe-reply', 'x'.repeat(0.4 * MB));
    expect(queuedBytesOfUser(user.id)).toBeGreaterThan(15 * MB);
    // It reads until it is handed the next, and stops again.
    const next = new Promise<void>((resolve) => { socket.conn.once('flush', () => { reading(client, 'pause'); resolve(); }); });
    reading(client, 'resume');
    await next;
    await sleep(200);
    expect(handedOver).toBe(2);
    expect(queuedBytesOfUser(user.id)).toBeGreaterThan(4 * MB);
    reading(client, 'resume');
    await settle(() => received.length === 3 && queuedBytesOfUser(user.id) === 0);
    expect([received.length, queuedBytesOfUser(user.id), socket.connected]).toEqual([3, 0, true]);
    client.disconnect();
  });

  it('ends a connection of an account that holds too much of it, and lets go of it at once', async () => {
    const user = await newUser(null);
    const clients = await Promise.all(Array.from({ length: 4 }, () => server.connectClient(user.cookie)));
    const ends = clients.map(serverEnd);
    const sockets = ends.map((socket) => socket.request.socket);
    clients.forEach((client) => { reading(client, 'pause'); });
    for (const socket of ends) {
      socket.emit('probe-reply', 'x'.repeat(7 * MB));
      await sleep(100);
    }
    await sleep(200);
    expect(ends.filter(({ connected }) => connected).length).toBeLessThanOrEqual(3);
    expect(queuedBytesOfUser(user.id)).toBeLessThanOrEqual(MAX_QUEUED_BYTES_PER_USER);
    // Its network connection has gone with it, and what it was to be sent.
    expect(sockets.map(({ destroyed }) => destroyed)).toEqual(ends.map(({ connected }) => !connected));
    clients.forEach((client, i) => { if (ends[i].connected) reading(client, 'resume'); });
    for (const client of clients) client.disconnect();
    await settle(() => queuedBytesOfUser(user.id) === 0);
    expect(queuedBytesOfUser(user.id)).toBe(0);
  });

  it('counts for a connection that has closed until the network has it, or has gone', async () => {
    const user = await newUser(null);
    const client = await server.connectClient(user.cookie);
    const socket = serverEnd(client);
    reading(client, 'pause');
    socket.emit('probe-reply', 'x'.repeat(7 * MB));
    await sleep(100);
    socket.conn.close();
    await sleep(100);
    expect(queuedBytesOfUser(user.id)).toBeGreaterThan(7 * MB);
    socket.request.socket.destroy();
    await settle(() => queuedBytesOfUser(user.id) === 0);
    expect(queuedBytesOfUser(user.id)).toBe(0);
  });

  it('counts on where the client leaves the table and joins it again over the same connection', async () => {
    const user = await newUser(null);
    const client = await server.connectClient(user.cookie);
    const socket = serverEnd(client);
    socket.conn.transport.writable = false;
    socket.emit('probe-reply', 'x'.repeat(4 * MB));
    const left = new Promise((resolve) => { socket.once('disconnect', resolve); });
    // Its own packets, sent past the client's library, which closes the connection with it.
    client.io.engine.write('1');
    await left;
    expect(queuedBytesOfUser(user.id)).toBeGreaterThan(8 * MB);
    const before = serverSockets.size;
    client.io.engine.write('0');
    await soon(() => serverSockets.size > before);
    const again = [...serverSockets.values()].at(-1);
    expect(again?.id).not.toBe(socket.id);
    expect(again?.conn).toBe(socket.conn);
    expect(again && outgoingQueueOf(again.id)?.bytes).toBeGreaterThan(8 * MB);
    client.io.engine.close();
    await settle(() => queuedBytesOfUser(user.id) === 0);
    expect(queuedBytesOfUser(user.id)).toBe(0);
  });

  it('leaves nothing on the connection once it has gone', async () => {
    const user = await newUser(null);
    const client = await server.connectClient(user.cookie);
    const socket = serverEnd(client);
    const received = collect(client, 'probe-reply');
    const { transport } = socket.conn;
    const listening = () => ['drain', 'close'].map((event) => transport.listenerCount(event));
    await settle(() => queuedBytesOfUser(user.id) === 0);
    const before = listening();
    for (let i = 0; i < 20; i += 1) {
      socket.emit('probe-reply', i);
      await soon(() => received.length > i && queuedBytesOfUser(user.id) === 0);
    }
    await settle(() => queuedBytesOfUser(user.id) === 0);
    expect(received).toHaveLength(20);
    expect(listening()).toEqual(before);
    client.disconnect();
  });

  it('counts two bytes for a character, and something for a packet with none', async () => {
    const user = await newUser(null);
    const client = await server.connectClient(user.cookie);
    const socket = serverEnd(client);
    socket.conn.transport.writable = false;
    socket.emit('probe-reply', `${'x'.repeat(100_000)}я`);
    expect(queuedBytesOfUser(user.id)).toBeGreaterThanOrEqual(200_000);
    const before = queuedBytesOfUser(user.id);
    for (let i = 0; i < 100; i += 1) socket.emit('probe-reply');
    expect(queuedBytesOfUser(user.id) - before).toBeGreaterThanOrEqual(100_000);
    client.disconnect();
  });
});

describe('a client that asks by long-polling, and reads none of the answers', () => {
  /** One request of its own connection: what it is answered, or the answer unread. */
  function asks(path: string, cookie: string, { body, unread = false }: { body?: string; unread?: boolean } = {}): Promise<{ text: string; end: () => void }> {
    const { port, hostname } = new URL(server.url);
    return new Promise((resolve, reject) => {
      const req = httpRequest({ port, hostname, path, method: body === undefined ? 'GET' : 'POST', agent: false, headers: { cookie } }, (res) => {
        const end = () => { req.destroy(); };
        if (unread) { resolve({ text: '', end }); return; }
        const parts: Buffer[] = [];
        res.on('data', (part: Buffer) => parts.push(part));
        res.on('end', () => { resolve({ text: Buffer.concat(parts).toString(), end }); });
      });
      req.on('error', reject);
      req.end(body);
    });
  }

  it('has each of them counted', async () => {
    const user = await newUser(null);
    const path = '/socket.io/?EIO=4&transport=polling';
    const opened = await asks(path, user.cookie);
    const { sid } = JSON.parse(opened.text.slice(1)) as { sid: string };
    const mine = `${path}&sid=${sid}`;
    await asks(mine, user.cookie, { body: '40' });
    // What it is told as it joins, until there is no more of it.
    let joined = '';
    while (!joined.includes('"connected"')) joined += (await asks(mine, user.cookie)).text;
    const socket = [...serverSockets.values()].at(-1);
    if (!socket) throw new Error('no server socket for this client');
    expect(socket.conn.transport.name).toBe('polling');
    const ends: Array<() => void> = [];
    for (let i = 1; i <= 2; i += 1) {
      const answer = asks(mine, user.cookie, { unread: true });
      await settle(() => socket.conn.transport.writable);
      socket.emit('probe-reply', 'x'.repeat(5 * MB));
      ends.push((await answer).end);
      await sleep(100);
      expect(queuedBytesOfUser(user.id)).toBeGreaterThan(i * 5 * MB);
    }
    for (const end of ends) end();
    await settle(() => queuedBytesOfUser(user.id) === 0);
    expect(queuedBytesOfUser(user.id)).toBe(0);
    socket.conn.close(true);
  });
});

describe('what one account holds over all its connections', () => {
  it(`stays within ${MAX_QUEUED_BYTES_PER_USER} bytes however many connections it opens`, async () => {
    const user = await newUser(null);
    const clients: ClientSocket[] = [];
    for (let i = 0; i < 6; i += 1) clients.push(await server.connectClient(user.cookie));
    const ends = clients.map(serverEnd);
    for (const socket of ends) socket.conn.transport.writable = false;

    // Each under one connection's bound, all of them well past the account's.
    const chunk = 'x'.repeat(1024 * 1024);
    for (const socket of ends) {
      for (let i = 0; i < 7 && socket.connected; i += 1) socket.emit('probe-reply', chunk);
    }
    await sleep(300);

    expect(ends.filter((socket) => !socket.connected).length).toBeGreaterThan(0);
    expect(queuedBytesOfUser(user.id)).toBeLessThanOrEqual(MAX_QUEUED_BYTES_PER_USER);
    for (const client of clients) client.disconnect();
  });

  it('counts nothing for a connection once it has closed, and never less than nothing', async () => {
    const user = await newUser(null);
    const first = await server.connectClient(user.cookie);
    const second = await server.connectClient(user.cookie);
    const [a, b] = [serverEnd(first), serverEnd(second)];
    a.conn.transport.writable = false;
    b.conn.transport.writable = false;
    a.emit('probe-reply', 'x'.repeat(100_000));
    b.emit('probe-reply', 'x'.repeat(100_000));
    expect(queuedBytesOfUser(user.id)).toBeGreaterThan(200_000);

    const closed = Promise.all([a, b].map(({ conn }) => new Promise((resolve) => conn.once('close', resolve))));
    first.disconnect();
    b.conn.close(true);
    await closed;
    expect(queuedBytesOfUser(user.id)).toBe(0);
    expect(outgoingQueueOf(a.id)).toBeUndefined();
    expect(outgoingQueueOf(b.id)).toBeUndefined();
  });
});

describe('what is held for everybody together', () => {
  afterEach(() => { jest.restoreAllMocks(); });

  it('stays within its limit, and it is the account with most waiting that loses a connection, the fullest', async () => {
    const [slow, other] = [await newUser(null), await newUser(null)];
    const clients = [await server.connectClient(slow.cookie), await server.connectClient(slow.cookie), await server.connectClient(other.cookie)];
    const [some, most, others] = clients.map(serverEnd);
    for (const socket of [some, most, others]) socket.conn.transport.writable = false;
    const before = queuedBytesInAll();
    jest.replaceProperty(QUEUED_IN_ALL, 'atMostBytes', before + 2_000_000);
    some.emit('probe-reply', 'x'.repeat(250_000));
    most.emit('probe-reply', 'x'.repeat(350_000));
    others.emit('probe-reply', 'x'.repeat(300_000));
    await sleep(100);
    expect([some, most, others].map((socket) => socket.connected)).toEqual([true, true, true]);
    // The one that goes past it has less waiting than another account has.
    others.emit('probe-reply', 'x'.repeat(50_000));
    others.emit('probe-reply', 'x'.repeat(60_000));
    await sleep(300);
    expect([some, most, others].map((socket) => socket.connected)).toEqual([true, false, true]);
    expect(queuedBytesInAll()).toBeLessThanOrEqual(QUEUED_IN_ALL.atMostBytes);
    for (const client of clients) client.disconnect();
    await settle(() => queuedBytesOfUser(slow.id) + queuedBytesOfUser(other.id) === 0);
    expect(queuedBytesInAll()).toBeLessThanOrEqual(before);
  });
});

describe('what a person has sent that is not done yet', () => {
  afterEach(() => { jest.restoreAllMocks(); });

  it('is counted until its handler is done, and refused past its limit', async () => {
    const user = await newUser('GM');
    const client = await server.connectAndAuth(user.cookie, campaignId);
    const errors = errorsTo(client);
    const socket = serverEnd(client);
    let done = () => { /* set below */ };
    const held = new Promise<void>((resolve) => { done = resolve; });
    const had: string[] = [];
    socket.on('probe-large', async () => { had.push('probe-large'); await held; });
    const before = bytesUnderWay();
    const large = { text: 'x'.repeat(450_000) };
    jest.replaceProperty(UNDER_WAY, 'ofOne', 2.5 * bytesTaken(450_000));
    for (let i = 0; i < 4; i += 1) client.emit('probe-large', large);
    await settle(() => errors.length > 0);
    expect(had).toEqual(['probe-large', 'probe-large']);
    expect(errors).toEqual([TOO_MANY_WAITING.refused]);
    expect(bytesUnderWay() - before).toBeGreaterThan(2 * bytesTaken(450_000));
    done();
    await settle(() => bytesUnderWay() === before);
    expect(bytesUnderWay()).toBe(before);
    client.emit('probe-large', large);
    await settle(() => had.length > 2);
    expect(had).toHaveLength(3);
    client.disconnect();
  });

  it.each<[string, unknown, number, number]>([
    ['the squares of a map it names by how many they are', { cells: Array(20_000).fill(123_456) }, 0, 20_000],
    ['those of its operation too', { operation: { op: 'hide', cells: Array(20_000).fill(123_456) } }, 0, 20_000],
    ['a list that is not of numbers alone by its length', { cells: [...Array<number>(20_000).fill(123_456), 'x'] }, 140_000, 0],
    ['any other list by its length', { squares: Array(20_000).fill(123_456) }, 140_000, 0],
  ])('counts %s', async (_what, message, bytes, squares) => {
    const user = await newUser('GM');
    const client = await server.connectAndAuth(user.cookie, campaignId);
    let done = () => { /* set below */ };
    serverEnd(client).on('probe-squares', () => new Promise<void>((resolve) => { done = resolve; }));
    const before = bytesUnderWay();
    client.emit('probe-squares', message);
    await soon(() => bytesUnderWay() > before);
    const counted = bytesUnderWay() - before;
    expect(counted).toBeGreaterThanOrEqual(bytesTaken(bytes, squares));
    expect(counted).toBeLessThan(bytesTaken(bytes + 100, squares));
    done();
    await soon(() => bytesUnderWay() === before);
    client.disconnect();
  });

  it('is told that the server is busy where others leave no room for it', async () => {
    const [busy, other] = [await newUser('GM'), await newUser('GM')];
    const [client, theirs] = [await server.connectAndAuth(busy.cookie, campaignId), await server.connectAndAuth(other.cookie, campaignId)];
    let done = () => { /* set below */ };
    serverEnd(client).on('probe-large', () => new Promise<void>((resolve) => { done = resolve; }));
    const before = bytesUnderWay();
    jest.replaceProperty(UNDER_WAY, 'inAll', before + 1.5 * bytesTaken(30_000));
    jest.replaceProperty(UNDER_WAY, 'forLittle', 0);
    client.emit('probe-large', 'x'.repeat(30_000));
    await soon(() => bytesUnderWay() > before);
    const wall = { mapId, wall: { id: randomUUID(), x1: 0, y1: 0, x2: 50, y2: 50, type: 'wall' }, note: 'x'.repeat(30_000) };
    expect(await theirs.timeout(ON_ITS_WAY_MS).emitWithAck('wall:add', wall)).toEqual({ ok: false, error: TURN_DID_NOT_COME.refused });
    done();
    for (const one of [client, theirs]) one.disconnect();
  });

  it('is answered through its acknowledgement where it has one', async () => {
    const user = await newUser('GM');
    const client = await server.connectAndAuth(user.cookie, campaignId);
    serverEnd(client).on('probe-large', () => new Promise(() => { /* never done */ }));
    jest.replaceProperty(UNDER_WAY, 'ofOne', 1.5 * bytesTaken(30_000));
    client.emit('probe-large', 'x'.repeat(30_000));
    const answer = await client.timeout(ON_ITS_WAY_MS).emitWithAck('wall:add', { mapId, wall: { id: randomUUID(), x1: 0, y1: 0, x2: 50, y2: 50, type: 'wall' }, note: 'x'.repeat(30_000) }) as unknown;
    expect(answer).toEqual({ ok: false, error: TOO_MANY_WAITING.refused });
    client.disconnect();
  });
});

describe('a whole state sent to a connection that has not taken the last one', () => {
  it("replaces the fog the GM's page has not been sent yet, of which nothing but an empty packet is left", async () => {
    const gm = await newUser('GM');
    const client = await server.connectAndAuth(gm.cookie, campaignId);
    const socket = serverEnd(client);
    socket.conn.transport.writable = false;
    const fog = buildWsFogState({ width: 20, height: 20, gridSize: 50 });
    const tellFog = async () => {
      await prisma.map.update({ where: { id: mapId }, data: { fogData: toJson(fog) } });
      await tellInMapTurn(mapId, tellingFog(server.io, campaignId, mapId));
    };

    await tellFog();
    const one = outgoingQueueOf(socket.id)?.bytes ?? 0;
    for (let i = 0; i < 20; i += 1) {
      fog.revealed[i] = true;
      await tellFog();
    }

    expect(one).toBeGreaterThan(0);
    expect(outgoingQueueOf(socket.id)?.bytes).toBeLessThanOrEqual(one + 100 + 20 * PACKET);
    client.disconnect();
  });

  it('answers repeated requests for the walls with the newest answer alone', async () => {
    const gm = await newUser('GM');
    const client = await server.connectAndAuth(gm.cookie, campaignId);
    const socket = serverEnd(client);
    socket.conn.transport.writable = false;
    const bytes = () => outgoingQueueOf(socket.id)?.bytes ?? 0;

    client.emit('walls:request', { mapId });
    await settle(() => bytes() > 0);
    const one = bytes();
    for (let i = 0; i < 4; i += 1) client.emit('walls:request', { mapId });
    await sleep(500);

    expect(bytes()).toBe(one + 4 * PACKET);
    client.disconnect();
  });

  it('keeps an earlier state that something else was queued after, so the two arrive in order', async () => {
    const gm = await newUser('GM');
    const client = await server.connectAndAuth(gm.cookie, campaignId);
    const socket = serverEnd(client);
    socket.conn.transport.writable = false;
    const bytes = () => outgoingQueueOf(socket.id)?.bytes ?? 0;

    client.emit('walls:request', { mapId });
    await settle(() => bytes() > 0);
    const one = bytes();
    socket.emit('probe-reply', 'between');
    client.emit('walls:request', { mapId });
    await settle(() => bytes() >= 2 * one);

    expect(bytes()).toBeGreaterThanOrEqual(2 * one);
    client.disconnect();
  });
});

describe('a page joining again after a flood', () => {
  it('is never refused its join by the budget of events a socket may send', async () => {
    const player = await newUser('PLAYER');
    const client = await server.connectClient(player.cookie);
    for (let i = 0; i < 2 * SOCKET_EVENTS_PER_SECOND; i += 1) client.emit('probe', i);
    const joined = waitForEvent(client, 'authenticated');
    client.emit('authenticate', { campaignId });
    await expect(joined).resolves.toBeDefined();
    client.disconnect();
  });

  it('exempts from the budget the join and every request a page sends to load the map', () => {
    const handlers = path.resolve(__dirname, '../handlers');
    const requested = new Set<string>();
    for (const file of [...fs.readdirSync(handlers).map((f) => path.join(handlers, f)), path.resolve(__dirname, '../events.ts')]) {
      if (!file.endsWith('.ts')) continue;
      for (const m of fs.readFileSync(file, 'utf8').matchAll(/stateRequestAllowed\(socket, '([^']+)'\)/g)) requested.add(m[1]);
    }
    expect([...REJOIN_EVENTS].sort()).toEqual(['authenticate', ...requested].sort());
  });
});

describe("a player's wall and light edits", () => {
  it.each([
    ['wall:add', { segment: {} }],
    ['wall:remove', { segmentId: 'none' }],
    ['wall:split', { segmentId: 'none', segments: [] }],
    ['walls:replace', { segments: [] }],
    ['light:add', { light: {} }],
    ['light:remove', { lightId: 'none' }],
    ['light:update', { lightId: 'none', updates: {} }],
    ['lights:replace', { lights: [] }],
  ])('%s is refused within the edit ceiling, past which nothing is sent', async (event, payload) => {
    const player = await newUser('PLAYER');
    const client = await server.connectAndAuth(player.cookie, campaignId);
    const errors = errorsTo(client);

    for (let i = 0; i < 4 * MAP_EDITS_PER_SECOND; i += 1) client.emit(event, { mapId, ...payload });
    await soon(() => errors.length >= MAP_EDITS_PER_SECOND);
    // A round trip, so everything sent before it has been answered.
    const pong = waitForEvent(client, 'pong');
    client.emit('ping');
    await pong;

    expect(errors.length).toBeGreaterThan(0);
    expect(errors.length).toBeLessThanOrEqual(MAP_EDITS_PER_SECOND);
    expect(errors.every((message) => /^Only GMs can/.test(message))).toBe(true);
    client.disconnect();
  });
});
