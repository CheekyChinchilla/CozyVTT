/**
 * The tokens a character left in a campaign are that campaign's once its
 * owner is no longer in it, whether the GM removed them or they left. A new
 * picture for the character was put on those tokens all the same, took each
 * of the maps' turns, and was told to the table. A character still naming a
 * campaign its owner was removed from, as removals once left them, is no news
 * for that table either.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { Client as DatabaseClient } from 'pg';
import request from 'supertest';
import { prisma } from '../../config/database';
import { createTestApp } from '../../__tests__/helpers/test-app';
import { createTestCampaign, createTestUser, cleanupCampaigns, cleanupUsers, TEST_PASSWORD } from '../../__tests__/helpers/db';
import { askedWhileHeld } from '../../__tests__/helpers/lockWaits';
import { createWsTestServer, waitForEvent, type WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { withMapsLocked, writersWaitingFor } from '../../utils/mapTokens';
import { toJson } from '../../utils/prisma-json';
import { backgroundWork } from '../../utils/backgroundWork';
import { clearState } from '../initiativeState';
import { SOCKET_CEILINGS } from '../shared';

jest.setTimeout(30_000);

const app = createTestApp();
const [OLD, NEW] = [`/api/assets/tokens/${randomUUID()}`, `/api/assets/tokens/${randomUUID()}`];
type Agent = ReturnType<typeof request.agent>;
type Person = { id: string; agent: Agent; cookie: string };
type Client = Awaited<ReturnType<WsTestServer['connectAndAuth']>>;
/** A campaign with the map its table is on and one prepared, each with a token of the character. */
type Table = { campaignId: string; shown: string; prepared: string };

let server: WsTestServer;
let gm: Person;
let owner: Person;
let other: Person;
/** The campaign the owner goes out of, and one they stay in. */
let left: Table;
let kept: Table;
let characterId: string;
const clients: Client[] = [];

/** Until what the routes tell on their own has been told, and every page here has all that it was sent. */
async function settled(): Promise<void> {
  await backgroundWork.finished();
  await Promise.all(clients.map((client) => {
    const pong = waitForEvent(client, 'pong', 4000);
    client.emit('ping');
    return pong;
  }));
}

beforeAll(async () => {
  server = await createWsTestServer();
  const signedIn = async (displayName: string): Promise<Person> => {
    const user = await createTestUser({ displayName });
    const agent = request.agent(app);
    expect((await agent.post('/api/auth/login').send({ email: user.email, password: TEST_PASSWORD })).status).toBe(200);
    return { id: user.id, agent, cookie: await server.loginAs(user.id) };
  };
  [gm, owner, other] = [await signedIn('GM'), await signedIn('Owner'), await signedIn('Other')];
});

const token = () => ({
  id: randomUUID(), name: 'Maren', characterId, imageUrl: OLD, position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token', visible: true,
  controlledBy: owner.id, rotation: 0, conditions: [], metadata: {},
});

async function tableOf(name: string): Promise<Table> {
  const { id: campaignId } = await createTestCampaign(gm.id, { name });
  await prisma.campaignMembership.createMany({
    data: [[gm, 'GM'] as const, [owner, 'PLAYER'] as const, [other, 'PLAYER'] as const].map(([{ id: userId }, role]) => ({ campaignId, userId, role, characterIds: [] })),
  });
  const mapOf = (map: string) => prisma.map.create({
    data: { campaignId, name: map, imageUrl: '', baseLayerUrl: '', width: 10, height: 10, gridSize: 50, tokens: toJson([token()]), annotations: [], fogEnabled: false },
  });
  const [shown, prepared] = [(await mapOf('Shown')).id, (await mapOf('Prepared')).id];
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: shown } });
  return { campaignId, shown, prepared };
}

beforeEach(async () => {
  // `settled` asks more often than a page may.
  jest.replaceProperty(SOCKET_CEILINGS.ping, 'windows', []);
  characterId = (await prisma.character.create({ data: { userId: owner.id, name: 'Maren', data: {}, tokenImageUrl: OLD } })).id;
  left = await tableOf('Left');
  kept = await tableOf('Kept');
  await prisma.character.update({ where: { id: characterId }, data: { campaignId: left.campaignId } });
});

afterEach(async () => {
  jest.restoreAllMocks();
  for (const client of clients.splice(0)) client.disconnect();
  for (const { campaignId } of [left, kept]) clearState(campaignId);
  await prisma.character.deleteMany({ where: { userId: owner.id } });
  await cleanupCampaigns([left.campaignId, kept.campaignId]);
});

afterAll(async () => {
  await server.close();
  await cleanupUsers([gm.id, owner.id, other.id]);
  await prisma.$disconnect();
});

const save = () => owner.agent.put(`/api/characters/${characterId}`).send({ tokenImageUrl: NEW }).timeout(12_000);
const pictures = async ({ shown, prepared }: Table) => {
  const maps = await prisma.map.findMany({ where: { id: { in: [shown, prepared] } }, select: { tokens: true } });
  return maps.flatMap(({ tokens }) => (tokens as { imageUrl: string }[]).map(({ imageUrl }) => imageUrl));
};
/** When each map was last written. */
const written = async ({ shown, prepared }: Table) =>
  (await prisma.map.findMany({ where: { id: { in: [shown, prepared] } }, select: { id: true, updatedAt: true }, orderBy: { id: 'asc' } }));

/** The GM and a player at a table with the character's token in its fight, and every event they are sent from when it is asked. */
async function watching(table: Table): Promise<{ from: () => void; heard: () => [who: string, event: string, data: unknown][] }> {
  const seen: [string, string, unknown][] = [];
  const [gmClient, player] = [await server.connectAndAuth(gm.cookie, table.campaignId), await server.connectAndAuth(other.cookie, table.campaignId)];
  clients.push(gmClient, player);
  const { tokens } = await prisma.map.findUniqueOrThrow({ where: { id: table.shown }, select: { tokens: true } });
  const inFight = waitForEvent(gmClient, 'initiative.state');
  gmClient.emit('initiative.add', { tokenId: (tokens as { id: string }[])[0].id, mapId: table.shown });
  await inFight;
  await settled();
  for (const [who, client] of [['GM', gmClient], ['player', player]] as const) {
    client.onAny((event: string, data: unknown) => { if (event !== 'pong') seen.push([who, event, data]); });
  }
  return { from: () => { seen.length = 0; }, heard: () => [...seen] };
}

const removed = () => gm.agent.delete(`/api/campaigns/${left.campaignId}/members/${owner.id}`).then(({ status }) => expect(status).toBe(200));
const leaves = () => owner.agent.post(`/api/campaigns/${left.campaignId}/leave`).then(({ status }) => expect(status).toBe(200));
const WAYS_OUT: [string, () => Promise<unknown>][] = [['removed by the GM', removed], ['who left', leaves]];

/** Hold the turn of a map until `letGo`. */
async function mapHeld(mapId: string): Promise<{ letGo: () => Promise<void> }> {
  let free!: () => void;
  const freed = new Promise<void>((resolve) => { free = resolve; });
  let holding!: Promise<void>;
  await new Promise<void>((resolve) => { holding = withMapsLocked([mapId], () => { resolve(); return freed; }); });
  return { letGo: () => { free(); return holding; } };
}

describe('a new picture for the character of an owner', () => {
  it.each(WAYS_OUT)('%s is not put on the tokens left there, and its table is told nothing', async (_who, goesOut) => {
    const table = await watching(left);
    await goesOut();
    await settled();
    table.from();
    const before = await written(left);

    const { status, body } = await save();
    expect(status).toBe(200);
    expect((body as { character: { tokenImageUrl: string } }).character.tokenImageUrl).toBe(NEW);
    await settled();
    expect({ pictures: await pictures(left), written: await written(left), heard: table.heard() }).toEqual({ pictures: [OLD, OLD], written: before, heard: [] });
  });

  it.each(WAYS_OUT)('%s is put on their tokens in a campaign they are still in', async (_who, goesOut) => {
    const [gone, still] = [await watching(left), await watching(kept)];
    await goesOut();
    await settled();
    gone.from();
    still.from();

    expect((await save()).status).toBe(200);
    await settled();
    expect(await pictures(left)).toEqual([OLD, OLD]);
    expect(await pictures(kept)).toEqual([NEW, NEW]);
    expect(gone.heard()).toEqual([]);
    const told = (who: string) => still.heard().filter(([to]) => to === who).map(([, event]) => event).sort();
    // The GM is told which character it is of, and a player who is sent the token has the map again.
    expect(still.heard()).toContainEqual(['GM', 'character.updated', { characterId, tokensChanged: true }]);
    expect(told('GM')).toEqual(['character.updated', 'initiative.state']);
    expect(told('player')).toEqual(['initiative.state', 'map.changed']);
    expect(JSON.stringify(still.heard().find(([to, event]) => to === 'player' && event === 'map.changed'))).toContain(NEW);
  });

  it.each(WAYS_OUT)('%s takes no turn of the maps there', async (_who, goesOut) => {
    await goesOut();
    const holds = [await mapHeld(left.shown), await mapHeld(left.prepared)];
    try {
      expect((await save().timeout(4_000)).status).toBe(200);
    } finally {
      await Promise.all(holds.map(({ letGo }) => letGo()));
    }
  });

  // The number of statements is the time a save takes, which would tell them that their tokens are still there.
  it.each(WAYS_OUT)('%s has the same asked of the database, and the same answer, whether or not tokens of it remain', async (_who, goesOut) => {
    await goesOut();
    const saved = async () => {
      const asked: string[] = [];
      const real = DatabaseClient.prototype.query;
      const spy = jest.spyOn(DatabaseClient.prototype, 'query').mockImplementation(function (this: DatabaseClient, ...args: unknown[]) {
        const [first] = args;
        asked.push(typeof first === 'string' ? first : first && typeof first === 'object' && 'text' in first ? String(first.text) : '');
        return (real as (...a: unknown[]) => unknown).apply(this, args);
      } as never);
      try {
        const { status, body } = await save();
        const { character: { updatedAt: _updatedAt, ...character }, ...rest } = body as { character: { updatedAt: string } };
        return { answer: { status, character, ...rest }, asked: asked.filter((sql) => /"(Map|Campaign|CampaignMembership|Character)"/.test(sql)) };
      } finally {
        spy.mockRestore();
      }
    };
    await prisma.map.updateMany({ where: { campaignId: kept.campaignId }, data: { tokens: [] } });
    const withTokens = await saved();
    await prisma.map.updateMany({ where: { campaignId: left.campaignId }, data: { tokens: [] } });
    await prisma.character.update({ where: { id: characterId }, data: { tokenImageUrl: OLD } });
    expect(withTokens).toEqual(await saved());
    expect(withTokens.asked.length).toBeGreaterThan(2);
  });

  it('taken out while the save waited for the character is not put there', async () => {
    const table = await watching(left);
    // Both of what going out changes, in one transaction as services/campaignMembers.ts makes them.
    const { status } = await askedWhileHeld(prisma, {
      lock: async (tx) => {
        await tx.character.update({ where: { id: characterId }, data: { campaignId: null } });
        await tx.campaignMembership.delete({ where: { userId_campaignId: { userId: owner.id, campaignId: left.campaignId } } });
      },
      ask: save,
      meanwhile: async () => undefined,
    });
    expect(status).toBe(200);
    await settled();
    expect(await pictures(left)).toEqual([OLD, OLD]);
    expect(table.heard()).toEqual([]);
  });

  it.each(WAYS_OUT)('%s while the save waited for a map is put on none of them', async (_who, goesOut) => {
    const table = await watching(left);
    // The save visits the maps in the order the database gives them: both are held, and either may be first.
    const holds = { [left.shown]: await mapHeld(left.shown), [left.prepared]: await mapHeld(left.prepared) };
    const waitedFor = () => [left.shown, left.prepared].find((mapId) => writersWaitingFor(mapId) > 0);
    try {
      const saving = save().then((res) => res);
      for (let tries = 0; waitedFor() === undefined; tries += 1) {
        if (tries > 300) throw new Error('the save never reached the line of a map');
        await new Promise((resolve) => { setTimeout(resolve, 10); });
      }
      await goesOut();
      await settled();
      table.from();
      // Refused at the first, it does not wait for the other, which is still held.
      await holds[waitedFor()!].letGo();
      expect((await saving).status).toBe(200);
      await settled();
      expect({ pictures: await pictures(left), heard: table.heard() }).toEqual({ pictures: [OLD, OLD], heard: [] });
    } finally {
      await Promise.all(Object.values(holds).map(({ letGo }) => letGo()));
    }
  });

  it.each(['GM', 'PLAYER'] as const)('who is a %s there still is put on every token of it', async (role) => {
    await prisma.campaignMembership.update({ where: { userId_campaignId: { userId: owner.id, campaignId: left.campaignId } }, data: { role } });
    expect((await save()).status).toBe(200);
    expect(await pictures(left)).toEqual([NEW, NEW]);
  });

  it('who only watches there is not put on its tokens', async () => {
    await prisma.campaignMembership.update({ where: { userId_campaignId: { userId: owner.id, campaignId: left.campaignId } }, data: { role: 'SPECTATOR' } });
    // Out of the campaign: a spectator does not change a character that is in it.
    await prisma.character.update({ where: { id: characterId }, data: { campaignId: null } });
    expect((await save()).status).toBe(200);
    expect(await pictures(left)).toEqual([OLD, OLD]);
  });
});

describe('a character still naming a campaign its owner is not in', () => {
  const MOVES: [string, () => request.Test][] = [
    ['deleted', () => owner.agent.delete(`/api/characters/${characterId}`)],
    ['taken out of it', () => owner.agent.post(`/api/characters/${characterId}/assign`).send({ campaignId: null })],
    ['moved to another campaign', () => owner.agent.post(`/api/characters/${characterId}/assign`).send({ campaignId: kept.campaignId })],
  ];

  it.each(MOVES)('is %s without its table being told', async (_what, move) => {
    const table = await watching(left);
    await prisma.campaignMembership.delete({ where: { userId_campaignId: { userId: owner.id, campaignId: left.campaignId } } });
    expect((await move()).status).toBe(200);
    await settled();
    expect(table.heard()).toEqual([]);
  });

  it.each(MOVES)('is %s and its table told, where its owner is there', async (_what, move) => {
    const table = await watching(left);
    expect((await move()).status).toBe(200);
    await settled();
    expect(table.heard().map(([who, event]) => `${who} ${event}`).sort()).toEqual(['GM roster.updated', 'player roster.updated']);
  });

  it.each<[string, () => request.Test]>([
    ...MOVES,
    ['created in one', () => owner.agent.post('/api/characters').send({ name: 'Second', campaignId: left.campaignId })],
  ])('is %s and its table told, though nothing can be read once that is saved', async (_what, move) => {
    const table = await watching(left);
    const real = prisma.$transaction.bind(prisma) as (...args: unknown[]) => Promise<unknown>;
    jest.spyOn(prisma, '$transaction').mockImplementation((async (...args: unknown[]) => {
      const made = await real(...args);
      jest.spyOn(prisma.campaignMembership, 'findUnique').mockRejectedValue(new Error('Connection terminated unexpectedly'));
      return made;
    }) as never);
    try {
      expect((await move()).status).toBeLessThan(300);
    } finally {
      jest.restoreAllMocks();
    }
    await settled();
    expect(table.heard().map(([who, event]) => `${who} ${event}`).sort()).toEqual(['GM roster.updated', 'player roster.updated']);
  });
});
