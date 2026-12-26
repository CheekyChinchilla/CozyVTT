/**
 * What a table is told as a character's token picture is changed, which is
 * written onto every token of the character: those who are sent one of them
 * are sent the map with the new picture, and nobody else but the GM hears
 * that the character has a token anywhere.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { foggedTable, square, token, type FoggedTable, type Listener } from '../../__tests__/helpers/foggedTable';
import { failReadsOfTellings } from '../../__tests__/helpers/tellingReads';
import { prisma } from '../../__tests__/helpers/db';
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

/** Give the character another token picture as its player does, and wait for what it sets off. */
const change = async (who: 'player' | 'gm' = 'player') => {
  const tokenImageUrl = anotherPicture();
  const res = await table.rest[who].put(`/api/characters/${characterId}`).send({ tokenImageUrl });
  expect(res.status).toBe(200);
  await table.settled();
  return tokenImageUrl;
};
const inCampaign = (campaignId: string | null) => prisma.character.update({ where: { id: characterId }, data: { campaignId, tokenImageUrl: OLD } });
beforeEach(() => inCampaign(table.campaignId));

/** What each of these was told of the character: its sheet, and whether its tokens are said to have changed. */
const toldOf = (listener: Listener) => listener.events('character.updated').map(({ data }) => {
  const sent = data as { character?: unknown; tokensChanged: unknown };
  return { sheet: sent.character !== undefined, tokensChanged: sent.tokensChanged };
});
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
    await change();
    expect(toldOf(table.gm)).toEqual([{ sheet: true, tokensChanged: true }]);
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
    await change();
    expect(toldOf(table.gm)).toEqual([{ sheet: false, tokensChanged: true }]);
    for (const member of table.members()) expect(member.events()).toEqual([]);
  });
});

it('a character’s token on a map being prepared is not told of to players', async () => {
  const { id: prepared } = await table.anotherMap({ tokens: [raven({ id: 'raven-elsewhere' })] as never, fogEnabled: false });
  await table.set({ tokens: [scout()] });
  await change();
  expect(toldOf(table.gm)).toEqual([{ sheet: true, tokensChanged: true }]);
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
    const picture = await change(who);
    expect(toldOf(table.gm)).toEqual([{ sheet: true, tokensChanged: true }]);
    expect(pictures(table.gm)).toEqual([]);
    for (const member of table.members()) {
      expect(pictures(member)).toEqual([picture]);
      expect(toldOf(member)).toEqual([{ sheet: true, tokensChanged: false }]);
    }
  });

  it('a table whose character it is not', async () => {
    await table.set({ tokens: [scout(), raven()], revealed: [square(15, 5)] });
    await inCampaign(null);
    const picture = await change();
    for (const member of table.members()) {
      expect(pictures(member)).toEqual([picture]);
      expect(toldOf(member)).toEqual([]);
    }
  });

  it('the player alone whose token it is, under the fog', async () => {
    await table.set({ tokens: [scout(), raven({ controlledBy: table.ids.player })] });
    const picture = await change();
    expect(pictures(table.player)).toEqual([picture]);
    for (const member of [table.other, table.spectator]) {
      expect(member.events().map(({ event }) => event)).toEqual(['character.updated']);
      expect(member.heardOf(RAVEN)).toBe(false);
    }
  });

  it('those who are sent the token, later, where they could not be told at once', async () => {
    await table.set({ tokens: [scout(), raven({ controlledBy: table.ids.player })] });
    const failing = failReadsOfTellings(2);
    const picture = await change();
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
  expect((await table.rest.player.put(`/api/characters/${characterId}`).send({ name: 'Raven' })).status).toBe(200);
  await table.settled();
  for (const listener of [table.gm, ...table.members()]) {
    expect(toldOf(listener)).toEqual([{ sheet: true, tokensChanged: false }]);
    expect(listener.events('map.changed')).toEqual([]);
  }
});
