/**
 * What has come of a message to the live table is in memory until the rest
 * has. It is counted by what the network brought, and past what there is room
 * for the connection that has kept it longest ends, of whoever has the most.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import net, { type AddressInfo } from 'net';
import { cleanupUsers, createTestUser, prisma } from '../../__tests__/helpers/db';
import { createWsTestServer, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { HANDSHAKE } from '../handshake';
import { MESSAGES_ARRIVING, messageBytesArriving } from '../messagesArriving';

let server: WsTestServer;
const users: string[] = [];
const opened: net.Socket[] = [];

async function signedIn(): Promise<string> {
  const { id } = await createTestUser({ displayName: 'Slow' });
  users.push(id);
  return server.loginAs(id);
}

beforeAll(async () => { server = await createWsTestServer(); });
afterEach(async () => {
  jest.restoreAllMocks();
  for (const socket of opened.splice(0)) socket.destroy();
  await soon(() => messageBytesArriving() === 0);
  expect(messageBytesArriving()).toBe(0);
});
afterAll(async () => {
  await server.close();
  await cleanupUsers(users);
  await prisma.$disconnect();
});

async function soon(isSo: () => boolean): Promise<void> {
  for (const until = Date.now() + 3000; !isSo() && Date.now() < until;) await new Promise((resolve) => { setTimeout(resolve, 5); });
}

/** The head of a frame from a client, masked with nothing: a text of `length`, `first` and `last` of its message or not. */
function head(length: number, first = true, last = true): Buffer {
  const size = length < 126 ? Buffer.from([length]) : length < 65_536 ? Buffer.from([126, length >> 8, length & 255]) : Buffer.concat([Buffer.from([127]), eight(length)]);
  size[0] |= 0x80;
  return Buffer.concat([Buffer.from([(last ? 0x80 : 0) | (first ? 1 : 0)]), size, Buffer.alloc(4)]);
}
const eight = (length: number) => { const bytes = Buffer.alloc(8); bytes.writeBigUInt64BE(BigInt(length)); return bytes; };
const frame = (text: string) => Buffer.concat([head(text.length), Buffer.from(text)]);

/** The server's own frame that says it closes, with no reason. */
const CLOSE = '\x88\x00';

interface Raw {
  socket: net.Socket;
  /** All that has come back, the answer to the upgrade first. */
  heard: () => string;
  isOpen: () => boolean;
}

/** A WebSocket written out by hand, so that a message may stop part of the way. */
async function open(cookie: string, path = '/socket.io/?EIO=4&transport=websocket', of = server): Promise<Raw> {
  const socket = net.connect((of.httpServer.address() as AddressInfo).port, 'localhost');
  opened.push(socket);
  let text = '';
  let isOpen = true;
  socket.on('data', (piece: Buffer) => { text += piece.toString('latin1'); });
  socket.on('error', () => { /* it closes as well */ });
  socket.on('close', () => { isOpen = false; });
  socket.setNoDelay(true);
  socket.write([
    `GET ${path} HTTP/1.1`, 'Host: localhost', `Cookie: ${cookie}`, 'Connection: Upgrade', 'Upgrade: websocket',
    'Sec-WebSocket-Version: 13', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', '', '',
  ].join('\r\n'));
  await soon(() => text.includes('\r\n\r\n'));
  expect(text).toMatch(/^HTTP\/1.1 101/);
  return { socket, heard: () => text, isOpen: () => isOpen };
}

/** One that has said it is there, and joined the table. */
async function joined(cookie: string): Promise<Raw> {
  const raw = await open(cookie);
  raw.socket.write(frame('40'));
  await soon(() => raw.heard().includes('"connected"'));
  expect(raw.heard()).toContain('"connected"');
  return raw;
}

/** Begin a message of a megabyte and send `bytes` of it: until they are counted, or something else has come of it. */
async function begin({ socket }: Raw, bytes: number, orElse = () => false): Promise<void> {
  const before = messageBytesArriving();
  socket.write(Buffer.concat([head(1_000_000), Buffer.alloc(bytes, 0x34)]));
  await soon(() => messageBytesArriving() >= before + bytes || orElse());
}

it('counts what has come of a message, and nothing once it has all come', async () => {
  const one = await joined(await signedIn());
  await soon(() => messageBytesArriving() === 0);
  expect(messageBytesArriving()).toBe(0);

  const text = `42${JSON.stringify(['ping', 'x'.repeat(300_000)])}`;
  const whole = frame(text);
  one.socket.write(whole.subarray(0, 200_000));
  await soon(() => messageBytesArriving() >= 200_000 + MESSAGES_ARRIVING.each);
  expect(messageBytesArriving()).toBeGreaterThanOrEqual(200_000 + MESSAGES_ARRIVING.each);
  expect(messageBytesArriving()).toBeLessThan(200_000 + MESSAGES_ARRIVING.each + 100 * MESSAGES_ARRIVING.piece);

  one.socket.write(whole.subarray(200_000));
  await soon(() => one.heard().includes('"pong"'));
  expect(one.heard()).toContain('"pong"');
  expect(messageBytesArriving()).toBe(0);
});

it('counts the beginning of the next that came with the end of one', async () => {
  const one = await joined(await signedIn());
  one.socket.write(Buffer.concat([frame('42["ping"]'), frame('42["ping"]'), frame('42["ping"]').subarray(0, 9)]));
  await soon(() => messageBytesArriving() > 0);
  expect(messageBytesArriving()).toBe(9 + MESSAGES_ARRIVING.each + MESSAGES_ARRIVING.piece);
});

it('counts one on a WebSocket that is to take over from polling, and one that is posted', async () => {
  const cookie = await signedIn();
  const { port } = server.httpServer.address() as AddressInfo;
  const poll = async () => /"sid":"([^"]+)"/.exec(await (await fetch(`${server.url}/socket.io/?EIO=4&transport=polling`, { headers: { cookie } })).text())?.[1] ?? '';

  await begin(await open(cookie, `/socket.io/?EIO=4&transport=websocket&sid=${await poll()}`), 100_000);
  expect(messageBytesArriving()).toBeGreaterThanOrEqual(100_000);

  const posting = net.connect(port, 'localhost');
  opened.push(posting);
  posting.on('error', () => { /* closed at the end */ });
  posting.write(`POST /socket.io/?EIO=4&transport=polling&sid=${await poll()} HTTP/1.1\r\nHost: localhost\r\nCookie: ${cookie}\r\nContent-Length: 900000\r\n\r\n${'4'.repeat(100_000)}`);
  await soon(() => messageBytesArriving() >= 200_000);
  expect(messageBytesArriving()).toBeGreaterThanOrEqual(200_000);
});

it('ends the one that has kept a message longest, of whoever has the most, and nobody else’s', async () => {
  const [greedy, patient] = [await signedIn(), await signedIn()];
  const other = await joined(patient);
  await begin(other, 300_000);

  const theirs: Raw[] = [];
  for (let n = 0; n < 9; n += 1) {
    theirs.push(await joined(greedy));
    const closed = () => theirs.filter(({ isOpen }) => !isOpen()).length;
    const before = closed();
    await begin(theirs[n], 900_000, () => closed() > before);
    expect(messageBytesArriving()).toBeLessThanOrEqual(MESSAGES_ARRIVING.atMostBytes);
  }
  const areOpen = theirs.map(({ isOpen }) => isOpen());
  expect(areOpen).toEqual([...areOpen].sort((a, b) => Number(a) - Number(b)));
  expect(areOpen.filter(Boolean).length).toBeGreaterThanOrEqual(4);
  expect(areOpen.filter(Boolean).length).toBeLessThan(9);
  expect(other.isOpen()).toBe(true);
});

it('ends one that comes in more pieces, or more frames, than any browser makes of it', async () => {
  const cookie = await signedIn();
  jest.replaceProperty(MESSAGES_ARRIVING, 'piecesAtMost', 20);
  const slow = await joined(cookie);
  slow.socket.write(head(1_000));
  for (let n = 0; n < 60 && slow.isOpen(); n += 1) {
    slow.socket.write('4');
    await new Promise((resolve) => { setTimeout(resolve, 5); });
  }
  expect(slow.isOpen()).toBe(false);

  const [enough, tooMany] = [await joined(cookie), await joined(cookie)];
  const frames = (many: number) => Buffer.concat(Array.from({ length: many }, (_, n) => Buffer.concat([head(1, n === 0, false), Buffer.from('4')])));
  enough.socket.write(frames(MESSAGES_ARRIVING.framesAtMost));
  tooMany.socket.write(frames(MESSAGES_ARRIVING.framesAtMost + 1));
  await soon(() => !tooMany.isOpen());
  expect([enough.isOpen(), tooMany.isOpen()]).toEqual([true, false]);
});

it('a connection that opens and never joins the table is ended in ten seconds', async () => {
  expect(HANDSHAKE.connectTimeout).toBe(10_000);
  jest.replaceProperty(HANDSHAKE, 'connectTimeout', 300);
  const hasty = await createWsTestServer();
  try {
    const { id } = await createTestUser({ displayName: 'Silent' });
    users.push(id);
    const silent = await open(await hasty.loginAs(id), undefined, hasty);
    expect(silent.heard()).not.toContain(CLOSE);
    await soon(() => silent.heard().includes(CLOSE));
    expect(silent.heard()).toContain(CLOSE);
    // As any browser answers it; one that does not is cut off half a minute later.
    silent.socket.write(Buffer.from([0x88, 0x80, 0, 0, 0, 0]));
    await soon(() => !silent.isOpen());
    expect([silent.isOpen(), hasty.io.engine.clientsCount]).toEqual([false, 0]);
  } finally {
    for (const socket of opened) socket.destroy();
    await hasty.close();
  }
});
