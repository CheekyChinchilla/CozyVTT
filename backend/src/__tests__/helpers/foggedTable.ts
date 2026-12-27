/**
 * A table on a map with fog of war, and dynamic lighting where a test asks
 * for it, with a GM, two players and a spectator connected, and everything
 * each connection is sent written down.
 *
 * What the tests of fogged tokens ask is what reached a player's connection,
 * whatever the event: a token they may not have is looked for by its id and
 * its name in all of it.
 */

import { randomUUID } from 'crypto';
import request from 'supertest';
import type { Socket as ClientSocket } from 'socket.io-client';
import type { Map as MapRow, Prisma } from '@prisma/client';
import { createTestApp } from './test-app';
import { prisma, createTestUser, createTestCampaign, cleanupUsers, cleanupCampaigns, TEST_PASSWORD } from './db';
import { createWsTestServer, type WsTestServer } from './websocket-test-server';
import { readTokens, toJson } from '../../utils/prisma-json';
import * as background from '../../utils/backgroundWork';
import { campaignSockets } from '../../websocket/utils';
import { forgetLights } from '../../websocket/lightsHeld';
import type { AuthenticatedSocket } from '../../websocket/auth';

/** The map's size in cells, and a cell's in pixels. */
export const COLS = 20;
export const ROWS = 10;
export const CELL = 50;

/** The fog's number for the square at column `x` and row `y`, counted from the bottom as a token's position is. */
export const square = (x: number, y: number): number => (ROWS - 1 - y) * COLS + x;

/** A stored fog grid of the map with these squares revealed. */
export const fogWith = (revealed: readonly number[]) => ({
  fogCols: COLS, fogRows: ROWS, cellPx: CELL,
  revealed: Array.from({ length: COLS * ROWS }, (_, cell) => revealed.includes(cell)),
});

export type StoredToken = Record<string, unknown> & { id: string; position: { x: number; y: number } };

/** A token as the map stores it, with what is the GM's alone. */
export const token = (id: string, x: number, y: number, over: Record<string, unknown> = {}): StoredToken => ({
  id, name: `Name of ${id}`, imageUrl: '', position: { x, y }, size: { width: 1, height: 1 },
  layer: 'token', visible: true, controlledBy: null, rotation: 0, conditions: [], metadata: {},
  type: 'npc', disposition: 'hostile', hp: { current: 5, max: 7, temp: 0 }, showHpBar: false,
  notes: `GM notes of ${id}`, initiative: null, characterId: null, ...over,
});

interface Heard { event: string; data: unknown }

/** One member's connection and what it has been sent. */
export class Listener {
  private heard: Heard[] = [];

  constructor(readonly client: ClientSocket) {
    client.onAny((event: string, data: unknown) => { this.heard.push({ event, data }); });
  }

  /** Forget what came before. */
  clear(): void {
    this.heard = [];
  }

  /** Every event since, in the order it came, or those of these names alone. */
  events(...names: string[]): Heard[] {
    return names.length === 0 ? [...this.heard] : this.heard.filter(({ event }) => names.includes(event));
  }

  /** Whether anything sent since names this text anywhere in it. */
  heardOf(text: string): boolean {
    return JSON.stringify(this.heard).includes(text);
  }

  /**
   * Whether a page that has applied everything since has the token, given
   * whether it did before: as the page does, a move alone adds nothing.
   */
  holds(tokenId: string, before = false): boolean {
    return this.storyOf(tokenId).reduce((held, told) => {
      if (told === 'map' || told.startsWith('appeared')) return true;
      return told === 'map without' || told === 'gone' ? false : held;
    }, before);
  }

  /**
   * What the connection was told of one token, in order: `appeared`, `moved`
   * to a place, `start` of a drag, `gone`, and `map` for a whole map with
   * the token in it or `map without`.
   */
  storyOf(tokenId: string): string[] {
    return this.heard.flatMap(({ event, data }) => {
      const sent = data as { tokenId?: string; token?: { id: string; position: { x: number; y: number } }; x?: number; y?: number; mapData?: { tokens: Array<{ id: string }> } };
      if (event === 'map.changed') return [sent.mapData?.tokens.some((t) => t.id === tokenId) ? 'map' : 'map without'];
      if (event === 'token:appeared' && sent.token?.id === tokenId) return [`appeared ${sent.token.position.x},${sent.token.position.y}`];
      if (sent?.tokenId !== tokenId) return [];
      if (event === 'token.moved') return [`moved ${sent.x},${sent.y}`];
      if (event === 'token.move.start') return ['start'];
      if (event === 'token:disappeared') return ['gone'];
      return [event];
    });
  }

  /**
   * What the connection was told of one token besides the map, once that is
   * `count` things or three seconds have passed: for a story read in the
   * middle of a drag, where a slow machine is still at the last frame.
   */
  async toldOf(tokenId: string, count: number): Promise<string[]> {
    const told = () => this.storyOf(tokenId).filter((entry) => !entry.startsWith('map'));
    await soon(() => told().length >= count);
    return told();
  }

  /** Wait until there are `count` events, of these names or of any, or three seconds have passed. */
  async came(count: number, ...names: string[]): Promise<void> {
    await soon(() => this.events(...names).length >= count);
  }
}

/** Wait until this is so, or three seconds have passed: what a test then finds missing never came. */
export async function soon(isSo: () => boolean): Promise<void> {
  for (let waited = 0; waited < 3000 && !isSo(); waited += 10) await new Promise((resolve) => { setTimeout(resolve, 10); });
}

/** How long sightSentLater puts between a change of a map's walls, lights or tokens and the map being sent again for it. */
export const LATER_MS = 800;

/**
 * Make that wait longer, so that what comes before the map goes out has come
 * on a slow machine too. A test undoes it with jest.restoreAllMocks.
 */
export function sightSentLater(): void {
  const after = background.inBackgroundAfter;
  jest.spyOn(background, 'inBackgroundAfter').mockImplementation((what, ms, work) => after(what, /^(sight|the map) re-sent/.test(what) ? LATER_MS : ms, work));
}

export type Who = 'gm' | 'player' | 'other' | 'spectator';
/** How many events a change sends each of these. A number alone is for each player and the spectator; the GM is sent one where nothing is said of them. */
export type Sent = number | Partial<Record<Who, number>>;

export interface FoggedTable {
  server: WsTestServer;
  app: ReturnType<typeof createTestApp>;
  campaignId: string;
  mapId: string;
  ids: Record<Who, string>;
  gm: Listener;
  player: Listener;
  other: Listener;
  spectator: Listener;
  /** Signed-in REST callers. */
  rest: Record<Who, ReturnType<typeof request.agent>>;
  /** Everyone at the table who is not the GM. */
  members(): Listener[];
  /** Put the map back as a test needs it, tell nobody, and forget what was sent before. */
  set(map: { tokens: StoredToken[]; revealed?: readonly number[] } & Omit<Prisma.MapUncheckedUpdateInput, 'tokens'>): Promise<void>;
  /** Wait until everything a change sets off has been sent. */
  settled(): Promise<void>;
  /**
   * Make a change, and wait until each has been sent what `sent` says it sends
   * them and everything else it sets off has been sent. That last wait starts
   * with what they, or the GM alone, are told, so on a slow machine it is not
   * over before the change is made. Returns what the change does.
   */
  told<T>(change: () => T, sent?: Sent): Promise<Awaited<T>>;
  /**
   * Wait until the server has had all this member's page has sent it, and
   * everything that sets off has been sent: after what nobody is told of, such
   * as a frame of a drag under the fog.
   */
  received(who: Who): Promise<void>;
  /** The map as each player and spectator fetches it: by itself, in the map list and with the campaign. */
  fetched(): Promise<unknown[]>;
  /** The stored token, for where it stands. */
  stored(tokenId: string): Promise<StoredToken | undefined>;
  /** A map of the campaign beside the table's, with fog on and nothing revealed or on it. */
  anotherMap(over?: Partial<Prisma.MapUncheckedCreateInput>): Promise<MapRow>;
  /** Another connection of a member, listened to from its first event. */
  connect(who: Who): Promise<Listener>;
  close(): Promise<void>;
}

/** Longer than the wait before a map is sent again after a token's change, with room for the reads. */
const SETTLE_MS = 350;

export async function foggedTable(label: string): Promise<FoggedTable> {
  const app = createTestApp();
  const stamp = randomUUID().slice(0, 8);
  const roles = ['gm', 'player', 'other', 'spectator'] as const;
  const users = await Promise.all(roles.map((who) => createTestUser({ email: `${label}-${who}-${stamp}@test.cozyvtt.local` })));
  const [gmUser, playerUser, otherUser, spectatorUser] = users;
  const ids = { gm: gmUser.id, player: playerUser.id, other: otherUser.id, spectator: spectatorUser.id };
  const campaign = await createTestCampaign(ids.gm, { name: `${label} ${stamp}` });
  await prisma.campaignMembership.createMany({
    data: [
      { userId: ids.gm, campaignId: campaign.id, role: 'GM', characterIds: [] },
      { userId: ids.player, campaignId: campaign.id, role: 'PLAYER', characterIds: [] },
      { userId: ids.other, campaignId: campaign.id, role: 'PLAYER', characterIds: [] },
      { userId: ids.spectator, campaignId: campaign.id, role: 'SPECTATOR', characterIds: [] },
    ],
  });
  const anotherMap = (over: Partial<Prisma.MapUncheckedCreateInput> = {}) => prisma.map.create({
    data: {
      campaignId: campaign.id, name: 'Under fog', imageUrl: '', baseLayerUrl: '', width: COLS, height: ROWS, gridSize: CELL, fogEnabled: true, tokens: [], annotations: [], ...over,
    },
  });
  const map = await anotherMap();
  await prisma.campaign.update({ where: { id: campaign.id }, data: { currentMapId: map.id, status: 'ACTIVE' } });

  const signedIn = async (email: string) => {
    const agent = request.agent(app);
    const res = await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD });
    if (res.status !== 200) throw new Error(`sign-in answered ${res.status}`);
    return agent;
  };
  const rest = {
    gm: await signedIn(gmUser.email), player: await signedIn(playerUser.email),
    other: await signedIn(otherUser.email), spectator: await signedIn(spectatorUser.email),
  };

  const server = await createWsTestServer();
  const connect = async (who: Who) => new Listener(await server.connectAndAuth(await server.loginAs(ids[who]), campaign.id));
  const [gm, player, other, spectator] = [await connect('gm'), await connect('player'), await connect('other'), await connect('spectator')];
  const everyone = [gm, player, other, spectator];
  const settled = () => new Promise<void>((resolve) => { setTimeout(resolve, SETTLE_MS); });

  const listeners = { gm, player, other, spectator };
  const told = async <T>(change: () => T, sent: Sent = {}): Promise<Awaited<T>> => {
    const counts: Partial<Record<Who, number>> = typeof sent === 'number' ? { player: sent, other: sent, spectator: sent } : sent;
    const expected = roles.map((who) => listeners[who].events().length + (counts[who] ?? (who === 'gm' ? 1 : 0)));
    const result = await change();
    await Promise.all(roles.map((who, i) => listeners[who].came(expected[i])));
    // The map sent again a moment later, for one.
    await soon(() => background.backgroundWork.count === 0);
    await settled();
    return result;
  };
  const received = async (who: Who) => {
    // Refused in its turn, and to nobody but the page that asks.
    await listeners[who].client.timeout(3000).emitWithAck('dice.roll', {});
    await settled();
  };

  return {
    server, app, campaignId: campaign.id, mapId: map.id, ids, gm, player, other, spectator, rest, settled, told, received, connect, anotherMap,
    members: () => [player, other, spectator],
    async set({ tokens, revealed = [], ...over }) {
      await prisma.campaign.update({ where: { id: campaign.id }, data: { currentMapId: map.id, status: 'ACTIVE', spiritLayerEnabled: false } });
      await prisma.map.update({
        where: { id: map.id },
        data: {
          width: COLS, height: ROWS, gridSize: CELL, gridType: 'square', fogEnabled: true, lightingEnabled: false, globalIllumination: false,
          wallSegments: [], lights: [], fogData: toJson(fogWith(revealed)), ...over, tokens: toJson(tokens),
        },
      });
      await settled();
      for (const listener of everyone) listener.clear();
      // None has been sent a light of the map as it now is.
      for (const connection of await campaignSockets(server.io, campaign.id)) forgetLights(connection as unknown as AuthenticatedSocket);
    },
    async fetched() {
      const base = `/api/campaigns/${campaign.id}`;
      const answers = await Promise.all([rest.player, rest.other, rest.spectator].flatMap((agent) => (
        [`${base}/maps/${map.id}`, `${base}/maps`, base].map((path) => agent.get(path))
      )));
      const failed = answers.find((res) => res.status !== 200);
      if (failed) throw new Error(`a fetch of the map answered ${failed.status}`);
      return answers.map((res) => res.body as unknown);
    },
    async stored(tokenId) {
      const row = await prisma.map.findUniqueOrThrow({ where: { id: map.id }, select: { tokens: true } });
      const found = readTokens(row.tokens).find((t) => t.id === tokenId);
      return found ? { ...found } : undefined;
    },
    async close() {
      await server.close();
      await prisma.campaign.update({ where: { id: campaign.id }, data: { currentMapId: null } });
      await prisma.map.deleteMany({ where: { campaignId: campaign.id } });
      await cleanupCampaigns([campaign.id]);
      await cleanupUsers(Object.values(ids));
      await prisma.$disconnect();
    },
  };
}
