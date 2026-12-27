/**
 * The tracker's Remove button, and ending the fight.
 *
 * Removing the last combatant left an active fight with nobody in it, which
 * the tracker can neither advance nor end: its controls sit beside a
 * combatant, and the server refuses Next and Start on an empty order.
 * Removing the combatant whose turn it was moved the turn to the top of the
 * order, not to the one after them. A token kept the number it was rolled or
 * given in the fight after it left the order, so the GM's quick editor
 * showed it as the token's initiative long after.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import type { Socket as ClientSocket } from 'socket.io-client';
import { prisma } from '../../config/database';
import { mapHeld } from '../../__tests__/helpers/lockWaits';
import { createWsTestServer, waitForEvent, WsTestServer } from '../../__tests__/helpers/websocket-test-server';
import { prisma as appPrisma } from '../../config/database';
import { writersWaitingFor } from '../../utils/mapTokens';
import { setState, getState, clearState, type CombatantEntry } from '../initiativeState';

jest.setTimeout(20000);

const runId = randomUUID().slice(0, 8);
let server: WsTestServer;
let gmId: string;
let campaignId: string;
let mapId: string;
let gm: ClientSocket;

const entry = (tokenId: string, initiative: number): CombatantEntry => ({
  tokenId, mapId, name: tokenId, imageUrl: '', initiative, hp: null, type: 'npc', disposition: null, characterId: null,
});
const token = (id: string, initiative: number | null) => ({
  id, name: id, imageUrl: '', position: { x: 1, y: 1 }, size: { width: 1, height: 1 }, layer: 'token',
  visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {}, initiative,
});
const storedInitiative = async () => {
  const map = await prisma.map.findUniqueOrThrow({ where: { id: mapId }, select: { tokens: true } });
  return Object.fromEntries((map.tokens as Array<{ id: string; initiative: number | null }>).map((t) => [t.id, t.initiative]));
};
/** The stored numbers once they are `want`, or as they are after two seconds: they are cleared after the order is sent. */
const storedInitiativeComesTo = async (want: Record<string, number | null>) => {
  for (let tries = 0; tries < 40; tries++) {
    const now = await storedInitiative();
    if (JSON.stringify(now) === JSON.stringify(want)) return now;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return storedInitiative();
};
type Sent = { active: boolean; currentTokenId: string | null; combatants: Array<{ tokenId: string }> };

beforeAll(async () => {
  gmId = (await prisma.user.create({ data: { email: `initremove-${runId}@test.cozyvtt.local`, passwordHash: 'x', displayName: 'GM' } })).id;
  campaignId = (await prisma.campaign.create({ data: { name: `Remove ${runId}`, ownerId: gmId, vibeSettings: {} } })).id;
  await prisma.campaignMembership.create({ data: { userId: gmId, campaignId, role: 'GM', characterIds: [] } });
  mapId = (await prisma.map.create({
    data: { campaignId, name: 'Remove', imageUrl: '/api/assets/maps/x', baseLayerUrl: '/api/assets/maps/x', width: 10, height: 10, gridSize: 50, annotations: [], tokens: [] },
  })).id;
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: mapId } });
  server = await createWsTestServer();
});

beforeEach(async () => {
  clearState(campaignId);
  gm = await server.connectAndAuth(await server.loginAs(gmId), campaignId);
});
afterEach(() => gm.disconnect());

afterAll(async () => {
  await server.close();
  clearState(campaignId);
  await prisma.campaign.update({ where: { id: campaignId }, data: { currentMapId: null } });
  await prisma.map.deleteMany({ where: { campaignId } });
  await prisma.campaign.deleteMany({ where: { id: campaignId } });
  await prisma.user.deleteMany({ where: { id: gmId } });
  await prisma.$disconnect();
});

it('ends the fight when the last combatant is removed', async () => {
  setState(campaignId, { active: true, round: 3, currentTokenId: 'a', combatants: [entry('a', 12)] });
  const sent = waitForEvent<Sent>(gm, 'initiative.state');
  gm.emit('initiative.remove', { tokenId: 'a' });
  const state = await sent;
  expect(state.active).toBe(false);
  expect(state.combatants).toEqual([]);
  expect(getState(campaignId).active).toBe(false);
});

it("passes the turn to the next combatant when the one whose turn it was is removed", async () => {
  setState(campaignId, { active: true, round: 1, currentTokenId: 'b', combatants: [entry('a', 18), entry('b', 12), entry('c', 6)] });
  const sent = waitForEvent<Sent>(gm, 'initiative.state');
  gm.emit('initiative.remove', { tokenId: 'b' });
  expect((await sent).currentTokenId).toBe('c');
});

it('wraps to the top of the order when the last in line was acting, starting a new round as Next does', async () => {
  setState(campaignId, { active: true, round: 1, currentTokenId: 'c', combatants: [entry('a', 18), entry('b', 12), entry('c', 6)] });
  const sent = waitForEvent<Sent & { round: number }>(gm, 'initiative.state');
  gm.emit('initiative.remove', { tokenId: 'c' });
  const state = await sent;
  expect(state.currentTokenId).toBe('a');
  expect(state.round).toBe(2);
});

describe('the number a token was given in the fight', () => {
  beforeEach(async () => {
    await prisma.map.update({ where: { id: mapId }, data: { tokens: [token('a', 18), token('b', 12), token('outside', 7)] } });
  });

  it('is cleared from the token when it is removed from the order, and no other token is touched', async () => {
    setState(campaignId, { active: true, round: 1, currentTokenId: 'a', combatants: [entry('a', 18), entry('b', 12)] });
    const sent = waitForEvent<Sent>(gm, 'initiative.state');
    gm.emit('initiative.remove', { tokenId: 'b' });
    await sent;
    expect(await storedInitiativeComesTo({ a: 18, b: null, outside: 7 })).toEqual({ a: 18, b: null, outside: 7 });
  });

  it("is cleared from every combatant's token when the fight ends, and from no other token", async () => {
    setState(campaignId, { active: true, round: 2, currentTokenId: 'a', combatants: [entry('a', 18), entry('b', 12)] });
    const sent = waitForEvent<Sent>(gm, 'initiative.state');
    gm.emit('initiative.end');
    await sent;
    expect(await storedInitiativeComesTo({ a: null, b: null, outside: 7 })).toEqual({ a: null, b: null, outside: 7 });
  });
});

describe('a number the GM gives a token just before taking it out of the order', () => {
  /** The map's turn is held, and these are sent one after another, each once the one before it waits for the map. */
  const inLine = async (sends: ReadonlyArray<readonly [event: string, data: object]>) => {
    const { letGo } = await mapHeld(mapId);
    for (const [n, [event, data]] of sends.entries()) {
      gm.emit(event, data);
      for (let tries = 0; writersWaitingFor(mapId) <= n && tries < 300; tries += 1) await new Promise((resolve) => { setTimeout(resolve, 10); });
      expect(writersWaitingFor(mapId)).toBe(n + 1);
    }
    await letGo();
  };

  it('goes with it, however many changes of theirs were waiting', async () => {
    await prisma.map.update({ where: { id: mapId }, data: { tokens: [token('a', 3), token('b', 6)] } });
    setState(campaignId, { active: true, round: 1, currentTokenId: 'b', combatants: [entry('b', 6), entry('a', 3)] });
    const set = (tokenId: string, value: number) => ['initiative.set', { tokenId, mapId, value }] as const;
    await inLine([set('b', 7), set('b', 8), set('b', 9), set('a', 15), ['initiative.remove', { tokenId: 'a' }]]);
    expect(await storedInitiativeComesTo({ a: null, b: 9 })).toEqual({ a: null, b: 9 });
  });

  it('goes with it where the map was read slowly for the number', async () => {
    await prisma.map.update({ where: { id: mapId }, data: { tokens: [token('a', null), token('b', 6)] } });
    setState(campaignId, { active: true, round: 1, currentTokenId: 'b', combatants: [entry('b', 6), entry('a', 3)] });
    const read = appPrisma.map.findUnique.bind(appPrisma.map);
    let [letGo, isRead]: Array<() => void> = [() => undefined, () => undefined];
    const free = new Promise<void>((resolve) => { letGo = resolve; });
    const reads = new Promise<void>((resolve) => { isRead = resolve; });
    // The first read is the one the number is judged by.
    const slowly = jest.spyOn(appPrisma.map, 'findUnique').mockImplementationOnce(((args: object) => {
      isRead();
      return free.then(() => read(args as never));
    }) as never);
    try {
      gm.emit('initiative.set', { tokenId: 'a', mapId, value: 15 });
      await reads;
      const sent = waitForEvent<Sent>(gm, 'initiative.state');
      gm.emit('initiative.remove', { tokenId: 'a' });
      expect((await sent).combatants.map(({ tokenId }) => tokenId)).toEqual(['b']);
      const next = waitForEvent<Sent>(gm, 'initiative.state');
      letGo();
      expect((await next).combatants.map(({ tokenId }) => tokenId)).toEqual(['b']);
    } finally {
      letGo();
      slowly.mockRestore();
    }
    expect(await storedInitiativeComesTo({ a: null, b: 6 })).toEqual({ a: null, b: 6 });
  });
});
