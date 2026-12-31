/**
 * What a table is told as a character's token picture is changed, which is
 * written onto every token of the character: those who are sent one of them
 * are sent the map with the new picture, and nobody else but the GM hears
 * that the character has a token anywhere.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { foggedTable, soon, square, token, type FoggedTable, type Listener, type Sent } from '../../__tests__/helpers/foggedTable';
import { failReadsOfTellings } from '../../__tests__/helpers/tellingReads';
import { mapHeld } from '../../__tests__/helpers/lockWaits';
import { statementsBeforeAnswer } from '../../__tests__/helpers/statements';
import { prisma } from '../../__tests__/helpers/db';
import { prisma as appPrisma } from '../../config/database';
import { backgroundWork } from '../../utils/backgroundWork';
import * as mapTokens from '../../utils/mapTokens';
import { mapsWithUntoldNews } from '../shared';

jest.setTimeout(30000);

const OLD = '/api/assets/tokens/00000000-0000-4000-8000-00000000a01d';
/** Addresses naming assets that do not exist, which a sheet may name: a new one for each change. */
let changes = 0;
const anotherPicture = () => `/api/assets/tokens/00000000-0000-4000-8000-${String((changes += 1)).padStart(12, '0')}`;

const RAVEN = 'raven';
/** A wall from top to bottom of the map, between columns 9 and 10. */
const WALL = { id: 'wall-1', x1: 500, y1: 0, x2: 500, y2: 500, type: 'wall' };

let table: FoggedTable;
let characterId: string;

beforeAll(async () => {
  table = await foggedTable('unsent-pictures');
  ({ id: characterId } = await prisma.character.create({
    data: { userId: table.ids.player, campaignId: table.campaignId, name: 'Raven', data: {}, tokenImageUrl: OLD },
  }));
});
afterAll(async () => {
  await prisma.character.deleteMany({ where: { id: characterId } });
  await table?.close();
});

const raven = (over: Record<string, unknown> = {}) => token(RAVEN, 15, 5, { characterId, imageUrl: OLD, ...over });
/** The player's other token, on the left of the wall. */
const scout = () => token('scout', 3, 3, { controlledBy: table.ids.player });

/** Give the character another token picture as its player does, and wait for what each is sent of it. */
const change = async (sent: Sent, who: 'player' | 'gm' = 'player') => {
  const tokenImageUrl = anotherPicture();
  const res = await table.told(() => table.rest[who].put(`/api/characters/${characterId}`).send({ tokenImageUrl }), sent);
  expect(res.status).toBe(200);
  return tokenImageUrl;
};
/** The sheet for everyone, and for the GM that tokens have its picture. */
const SHEET = { gm: 2, player: 1, other: 1, spectator: 1 };
/** And the map for everyone but them. */
const SHEET_AND_MAP = { gm: 2, player: 2, other: 2, spectator: 2 };
const inCampaign = (campaignId: string | null) => prisma.character.update({ where: { id: characterId }, data: { campaignId, tokenImageUrl: OLD } });
beforeEach(() => inCampaign(table.campaignId));

/** What each of these was told of the character: its sheet, and whether its tokens are said to have changed. */
const toldOf = (listener: Listener) => listener.events('character.updated').map(({ data }) => {
  const sent = data as { character?: unknown; tokensChanged: unknown };
  return { sheet: sent.character !== undefined, tokensChanged: sent.tokensChanged };
});
/** What the GM of the character's campaign is told: the sheet as it is saved, then that tokens have its picture. */
const SHEET_THEN_TOKENS = [{ sheet: true, tokensChanged: false }, { sheet: false, tokensChanged: true }];
/** The pictures the token was sent with. */
const pictures = (listener: Listener) => listener.events('map.changed').map(({ data }) => (
  (data as { mapData: { tokens: Array<{ id: string; imageUrl: string }> } }).mapData.tokens.find(({ id }) => id === RAVEN)?.imageUrl
));

const UNSENT: ReadonlyArray<[string, () => Parameters<FoggedTable['set']>[0]]> = [
  ['one under the fog', () => ({ tokens: [scout(), raven()] })],
  ['one the GM has hidden', () => ({ tokens: [scout(), raven({ visible: false })], fogEnabled: false })],
  ['one on the spirit plane', () => ({ tokens: [scout(), raven({ layer: 'spirit' })], fogEnabled: false })],
  ['one out of everyone’s sight', () => ({
    tokens: [scout(), raven()], fogEnabled: false, lightingEnabled: true, globalIllumination: true, wallSegments: [WALL],
  })],
];

describe.each(UNSENT)('a character whose only token is %s', (_what, map) => {
  it('has its picture changed, and players hear of the sheet alone', async () => {
    await table.set(map());
    await change(SHEET);
    expect(toldOf(table.gm)).toEqual(SHEET_THEN_TOKENS);
    for (const member of table.members()) {
      expect(toldOf(member)).toEqual([{ sheet: true, tokensChanged: false }]);
      expect(member.events().map(({ event }) => event)).toEqual(['character.updated']);
      expect(member.heardOf(RAVEN)).toBe(false);
    }
    expect((await table.stored(RAVEN))?.imageUrl).not.toBe(OLD);
  });

  it('has its picture changed from outside the campaign without a word to anyone but the GM', async () => {
    await table.set(map());
    await inCampaign(null);
    await change({ gm: 1 });
    expect(toldOf(table.gm)).toEqual([{ sheet: false, tokensChanged: true }]);
    for (const member of table.members()) expect(member.events()).toEqual([]);
  });
});

it('a character’s token on a map being prepared is not told of to players', async () => {
  const { id: prepared } = await table.anotherMap({ tokens: [raven({ id: 'raven-elsewhere' })] as never, fogEnabled: false });
  await table.set({ tokens: [scout()] });
  await change(SHEET);
  expect(toldOf(table.gm)).toEqual(SHEET_THEN_TOKENS);
  for (const member of table.members()) {
    expect(toldOf(member)).toEqual([{ sheet: true, tokensChanged: false }]);
    expect(member.events('map.changed')).toEqual([]);
    expect(member.heardOf(prepared)).toBe(false);
  }
  await prisma.map.delete({ where: { id: prepared } });
});

describe('the new picture reaches', () => {
  it.each(['player', 'gm'] as const)('everyone who is sent the token, changed by the %s', async (who) => {
    await table.set({ tokens: [scout(), raven()], revealed: [square(15, 5)] });
    const picture = await change(SHEET_AND_MAP, who);
    expect(toldOf(table.gm)).toEqual(SHEET_THEN_TOKENS);
    expect(pictures(table.gm)).toEqual([]);
    for (const member of table.members()) {
      expect(pictures(member)).toEqual([picture]);
      expect(toldOf(member)).toEqual([{ sheet: true, tokensChanged: false }]);
    }
  });

  it('a table whose character it is not', async () => {
    await table.set({ tokens: [scout(), raven()], revealed: [square(15, 5)] });
    await inCampaign(null);
    const picture = await change(1);
    for (const member of table.members()) {
      expect(pictures(member)).toEqual([picture]);
      expect(toldOf(member)).toEqual([]);
    }
  });

  it('the player alone whose token it is, under the fog', async () => {
    await table.set({ tokens: [scout(), raven({ controlledBy: table.ids.player })] });
    const picture = await change({ ...SHEET, player: 2 });
    expect(pictures(table.player)).toEqual([picture]);
    for (const member of [table.other, table.spectator]) {
      expect(member.events().map(({ event }) => event)).toEqual(['character.updated']);
      expect(member.heardOf(RAVEN)).toBe(false);
    }
  });

  it('those who are sent the token, later, where they could not be told at once', async () => {
    await table.set({ tokens: [scout(), raven({ controlledBy: table.ids.player })] });
    const failing = failReadsOfTellings(2);
    const picture = await change({ ...SHEET, player: 2 });
    expect(failing.calls).toBe(2);
    for (let tries = 0; mapsWithUntoldNews().includes(table.mapId); tries += 1) {
      if (tries > 80) throw new Error('never told');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await table.settled();
    jest.restoreAllMocks();
    expect(pictures(table.player)).toEqual([picture]);
    for (const member of [table.other, table.spectator]) expect(member.heardOf(RAVEN)).toBe(false);
  });
});

it('a sheet saved with no change of its picture sends nobody the map', async () => {
  await table.set({ tokens: [scout(), raven()], revealed: [square(15, 5)] });
  expect((await table.told(() => table.rest.player.put(`/api/characters/${characterId}`).send({ name: 'Raven' }), 1)).status).toBe(200);
  for (const listener of [table.gm, ...table.members()]) {
    expect(toldOf(listener)).toEqual([{ sheet: true, tokensChanged: false }]);
    expect(listener.events('map.changed')).toEqual([]);
  }
});

/**
 * A player who gives their character a picture is answered, and hears of the
 * sheet, as soon wherever its tokens stand and however long a map is in use.
 */
describe('the save of a new picture', () => {
  afterEach(() => jest.restoreAllMocks());
  const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
  const until = async (what: string, come: () => boolean) => {
    for (let waited = 0; !come(); waited += 20) {
      if (waited > 5000) throw new Error(`${what} never came`);
      await pause(20);
    }
  };
  const save = (picture = anotherPicture()) => table.rest.player.put(`/api/characters/${characterId}`).send({ tokenImageUrl: picture });

  it.each(UNSENT)('asks the database the same before its answer with %s as with no token', async (_what, map) => {
    const asked = async (sent: Sent) => {
      const { result, statements } = await table.told(() => statementsBeforeAnswer(() => save()), sent);
      expect(result.status).toBe(200);
      return statements;
    };
    await table.set({ ...map(), tokens: [scout()] });
    const without = await asked({ ...SHEET, gm: 1 });
    await table.set(map());
    expect(await asked(SHEET)).toEqual(without);
    expect((await table.stored(RAVEN))?.imageUrl).not.toBe(OLD);
  });

  it.each(['the map the table is on', 'a map being prepared'])('is answered and told while %s is in use, and the token follows', async (which) => {
    const there = which === 'the map the table is on';
    const prepared = there ? null : await table.anotherMap({ tokens: [raven({ id: 'raven-elsewhere' })] as never });
    await table.set({ tokens: there ? [scout(), raven()] : [scout()] });
    const held = await mapHeld(prepared?.id ?? table.mapId);
    const picture = anotherPicture();
    try {
      const { status, body } = await save(picture).timeout(4000);
      expect({ status, picture: (body as { character: { tokenImageUrl: string } }).character.tokenImageUrl }).toEqual({ status: 200, picture });
      await until('word of the sheet', () => [table.gm, ...table.members()].every((listener) => toldOf(listener).length > 0));
      for (const listener of [table.gm, ...table.members()]) expect(toldOf(listener)).toEqual([{ sheet: true, tokensChanged: false }]);
    } finally {
      await held.letGo();
    }
    await backgroundWork.finished();
    await table.gm.came(2);
    await table.settled();
    expect(toldOf(table.gm)).toEqual(SHEET_THEN_TOKENS);
    for (const member of table.members()) expect(toldOf(member)).toEqual([{ sheet: true, tokensChanged: false }]);
    const { tokens } = await prisma.map.findUniqueOrThrow({ where: { id: prepared?.id ?? table.mapId } });
    expect((tokens as Array<{ characterId?: string; imageUrl: string }>).find((t) => t.characterId === characterId)?.imageUrl).toBe(picture);
    if (prepared) await prisma.map.delete({ where: { id: prepared.id } });
  });

  it('and of the next one leave the later picture on the token, however slowly the first finds its maps', async () => {
    await table.set({ tokens: [scout(), raven()], revealed: [square(15, 5)] });
    let letGo!: () => void;
    const free = new Promise<void>((resolve) => { letGo = resolve; });
    const real = appPrisma.$queryRaw.bind(appPrisma) as (...args: unknown[]) => Promise<unknown>;
    let slow = 0;
    jest.spyOn(appPrisma, '$queryRaw').mockImplementation(((...args: unknown[]) => {
      if (!String((args[0] as readonly string[]).join('?')).includes('m.tokens @>')) return real(...args);
      slow += 1;
      return slow === 1 ? free.then(() => real(...args)) : real(...args);
    }) as never);
    const [first, second] = [anotherPicture(), anotherPicture()];
    try {
      expect((await save(first).timeout(4000)).status).toBe(200);
      await until('the search for its maps', () => slow > 0);
      expect((await save(second).timeout(4000)).status).toBe(200);
      // Both sheets, and time for the second to find its maps, were it not to wait for the first.
      await Promise.all(table.members().map((member) => member.came(2)));
      await table.settledWhileHeldUp();
    } finally {
      letGo();
    }
    await backgroundWork.finished();
    await soon(() => table.members().every((member) => pictures(member).at(-1) === second));
    await table.settled();
    expect((await table.stored(RAVEN))?.imageUrl).toBe(second);
    for (const member of table.members()) expect(pictures(member).at(-1)).toBe(second);
  });

  it('reaches the other maps where one cannot be changed, and that one a moment later', async () => {
    const other = await table.anotherMap({ tokens: [raven({ id: 'raven-elsewhere' })] as never });
    await table.set({ tokens: [scout(), raven()], revealed: [square(15, 5)] });
    const real = mapTokens.withMapsLocked;
    let refused = false;
    jest.spyOn(mapTokens, 'withMapsLocked').mockImplementation(((ids: string[], ...rest: unknown[]) => {
      if (refused) return (real as (...args: unknown[]) => Promise<unknown>)(ids, ...rest);
      refused = true;
      return Promise.reject(new Error('canceling statement due to lock timeout'));
    }) as never);
    const picture = await change({ ...SHEET_AND_MAP, gm: 3 });
    await backgroundWork.finished();
    const stored = await prisma.map.findMany({ where: { id: { in: [table.mapId, other.id] } }, select: { tokens: true } });
    expect(stored.flatMap(({ tokens }) => (tokens as Array<{ characterId?: string; imageUrl: string }>).filter((t) => t.characterId === characterId).map((t) => t.imageUrl))).toEqual([picture, picture]);
    expect(pictures(table.player)).toEqual([picture]);
    // Of the map that was changed at once, and of the other when it was.
    expect(toldOf(table.gm)).toEqual([...SHEET_THEN_TOKENS, { sheet: false, tokensChanged: true }]);
    await prisma.map.delete({ where: { id: other.id } });
  });
});
