/**
 * One person's requests cannot take every connection the server has to its
 * database, and nor can those of a few people together.
 *
 * A new row that names a campaign waits for whoever holds the campaign's row.
 * Ten notes sent while a campaign was being deleted took all ten connections,
 * and for as long as that lasted nobody else could load a page, change
 * anything or sign in. A change that waits for long gives its connection back
 * (services/changeThatWaits.ts), and what keeps one all the same, such as a
 * deletion that has most of what it needs, has a share of them: here every
 * change keeps its own.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

// As many connections as the server has by itself, which a test file has fewer of.
const address = new URL(process.env.DATABASE_URL ?? 'postgresql://none');
address.searchParams.set('connection_limit', '10');
process.env.DATABASE_URL = address.toString();

import { randomBytes } from 'crypto';
import fs from 'fs';
import sharp from 'sharp';
import type { Socket } from 'socket.io-client';
import request from 'supertest';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { sessionOf } from '../../__tests__/helpers/lockWaits';
import { createWsTestServer, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { ASKING } from '../../services/changeThatWaits';

jest.setTimeout(40_000);

const keepsItsConnection = jest.replaceProperty(ASKING, 'askMs', 30_000);
afterAll(() => keepsItsConnection.restore());

const app = createTestApp();
type Agent = ReturnType<typeof request.agent>;
interface Person { id: string; email: string; agent: Agent; campaignId: string }
let busy: Person;
let alsoBusy: Person;
/** Those two, and three more. */
let fiveBusy: Person[];
let other: Person;
let server: WsTestServer;
let live: Socket;

const signIn = async (email: string) => {
  const agent = request.agent(app);
  return { agent, status: (await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD })).status };
};

beforeAll(async () => {
  const person = async (displayName: string): Promise<Person> => {
    const { id, email } = await createTestUser({ displayName });
    const campaignId = (await createTestCampaign(id, { name: `Of ${displayName}` })).id;
    await prisma.campaignMembership.create({ data: { userId: id, campaignId, role: 'GM', characterIds: [] } });
    const { agent, status } = await signIn(email);
    expect(status).toBe(200);
    return { id, email, agent, campaignId };
  };
  fiveBusy = [];
  for (const name of ['Busy', 'Also busy', 'Third', 'Fourth', 'Fifth']) fiveBusy.push(await person(name));
  [busy, alsoBusy, other] = [fiveBusy[0], fiveBusy[1], await person('Other')];
  server = await createWsTestServer();
  live = await server.connectAndAuth(await server.loginAs(busy.id), busy.campaignId);
});

afterAll(async () => {
  live?.disconnect();
  await server?.close();
  const people = [...fiveBusy, other];
  await cleanupCampaigns(people.map(({ campaignId }) => campaignId));
  await prisma.asset.deleteMany({ where: { uploadedById: { in: people.map(({ id }) => id) } } });
  await cleanupUsers(people.map(({ id }) => id));
  await prisma.$disconnect();
});

/** How many sessions wait for the one `pid` is, or for one that does: a person's new notes ask for them one after another. */
async function waitingBehind(pid: number): Promise<number> {
  const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
    WITH RECURSIVE behind AS (
      SELECT pid FROM pg_stat_activity WHERE ${pid}::int = ANY(pg_blocking_pids(pid))
      UNION
      SELECT session.pid FROM pg_stat_activity session JOIN behind ON behind.pid = ANY(pg_blocking_pids(session.pid))
    ) SELECT count(*)::int AS waiting FROM behind`;
  return waiting;
}

/**
 * Hold the campaigns' rows, have `send` send what waits for them, and once
 * that takes no more connections, ask `meanwhile`. What was sent is answered after.
 */
async function whileTheyWait<T>(campaignIds: string[], send: () => Array<PromiseLike<{ status: number }>>, meanwhile: (waiting: number) => Promise<T>): Promise<{ asked: T; answers: number[] }> {
  let letGo!: () => void;
  const free = new Promise<void>((resolve) => { letGo = resolve; });
  let isHeld!: (session: number) => void;
  const session = new Promise<number>((resolve) => { isHeld = resolve; });
  const holding = prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Campaign" WHERE id = ANY(${campaignIds}::text[]) FOR UPDATE`;
    isHeld(await sessionOf(tx));
    await free;
  }, { timeout: 35_000 });
  let answers: Array<Promise<{ status: number }>> = [];
  try {
    const pid = await session;
    answers = send().map(async (sent) => sent);
    let waiting = 0;
    for (let same = 0; same < 6;) {
      await new Promise((resolve) => { setTimeout(resolve, 50); });
      const now = await waitingBehind(pid);
      same = now > 0 && now === waiting ? same + 1 : 0;
      waiting = now;
    }
    return { asked: await meanwhile(waiting), answers: [] };
  } finally {
    letGo();
    await holding;
    await Promise.all(answers);
  }
}

const notes = (person: Person, howMany: number) => () =>
  Array.from({ length: howMany }, (_, i) => person.agent.post(`/api/campaigns/${person.campaignId}/notes`).send({ title: `Note ${i}` }));

const askOthers = async (waiting: number) => ({
  waiting,
  signIn: (await signIn(other.email)).status,
  read: (await other.agent.get('/api/campaigns')).status,
  change: (await other.agent.post(`/api/campaigns/${other.campaignId}/notes`).send({ title: 'Mine' })).status,
});

it('leaves connections for everybody else, and for signing in, while many of one person\'s changes wait', async () => {
  const { asked } = await whileTheyWait([busy.campaignId], notes(busy, 12), askOthers);
  expect(asked).toEqual({ waiting: 3, signIn: 200, read: 200, change: 201 });
});

it('leaves connections for another\'s changes too while many of two people wait', async () => {
  const send = () => [...notes(busy, 8)(), ...notes(alsoBusy, 8)()];
  const { asked } = await whileTheyWait([busy.campaignId, alsoBusy.campaignId], send, askOthers);
  expect(asked).toEqual({ waiting: 4, signIn: 200, read: 200, change: 201 });
});

it('leaves connections for reading and for signing in while many changes of five people wait', async () => {
  const send = () => fiveBusy.flatMap((person) => notes(person, 8)());
  const { asked } = await whileTheyWait(fiveBusy.map(({ campaignId }) => campaignId), send, async (waiting) => ({
    waiting,
    signIn: (await signIn(other.email)).status,
    // Every one of a page's requests, and those of one of the five.
    reads: await Promise.all([other, other, other, busy].map(async ({ agent }) => (await agent.get('/api/campaigns')).status)),
  }));
  expect(asked).toEqual({ waiting: expect.any(Number), signIn: 200, reads: [200, 200, 200, 200] });
  // Six at most, and the sixth only where one person's came before another's first.
  expect([5, 6]).toContain(asked.waiting);
});

it('counts what they send at the live table as theirs too', async () => {
  const roll = () => { live.emit('dice.roll', { expression: '1d20' }); return Promise.resolve({ status: 0 }); };
  // One person's rolls are stored one after another, so one of them waits here at a time: their notes have the rest of their share.
  const send = () => [...Array.from({ length: 9 }, roll), ...notes(busy, 8)()];
  const { asked } = await whileTheyWait([busy.campaignId], send, askOthers);
  expect(asked).toEqual({ waiting: 3, signIn: 200, read: 200, change: 201 });
});

it('counts an upload as its sender\'s once it has arrived', async () => {
  // Noise, which no format makes small, so that it arrives in many pieces.
  const [width, height] = [300, 300];
  const png = await sharp(randomBytes(width * height * 3), { raw: { width, height, channels: 3 } }).png().toBuffer();
  const upload = () => busy.agent.post('/api/assets/upload').field('type', 'TOKEN').field('scope', 'CAMPAIGN').field('campaignId', busy.campaignId).attach('file', png, 'one.png');
  const { asked } = await whileTheyWait([busy.campaignId], () => Array.from({ length: 9 }, upload), askOthers);
  expect(asked).toEqual({ waiting: 3, signIn: 200, read: 200, change: 201 });
  for (const { filePath } of await prisma.asset.findMany({ where: { uploadedById: busy.id }, select: { filePath: true } })) fs.rmSync(filePath, { force: true });
});
