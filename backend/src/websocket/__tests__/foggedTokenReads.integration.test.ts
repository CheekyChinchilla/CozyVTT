/**
 * On a map with fog of war and no dynamic lighting, a player's and a
 * spectator's reads of the map leave out every token under fog but the
 * player's own: the map fetch, the map in a reply to a token change, and
 * the map everyone is sent when the GM switches to it.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { prisma } from '../../__tests__/helpers/db';
import { foggedTable, square, token, type FoggedTable } from '../../__tests__/helpers/foggedTable';

jest.setTimeout(30000);

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('fogged-reads'); });
afterAll(async () => { await table?.close(); });

const SHOWN = 'wanderer';
const COVERED = 'lurker';
const OWN = 'scout';
const THEIRS = 'ranger';
const HIDDEN = 'ambusher';

beforeEach(() => table.set({
  tokens: [
    token(SHOWN, 3, 3), token(COVERED, 8, 3), token(OWN, 9, 3, { controlledBy: table.ids.player }),
    token(THEIRS, 10, 3, { controlledBy: table.ids.other }), token(HIDDEN, 3, 3, { visible: false }),
  ],
  revealed: [square(3, 3)],
}));

const mapPath = () => `/api/campaigns/${table.campaignId}/maps/${table.mapId}`;
const idsIn = (map: { tokens: Array<{ id: string }> }) => map.tokens.map((t) => t.id);

it.each([
  ['player', [SHOWN, OWN]],
  ['other', [SHOWN, THEIRS]],
  ['spectator', [SHOWN]],
  ['gm', [SHOWN, COVERED, OWN, THEIRS, HIDDEN]],
] as const)('the map fetch gives the %s what they may see', async (who, expected) => {
  const res = await table.rest[who].get(mapPath());
  expect(res.status).toBe(200);
  expect(idsIn(res.body.map)).toEqual(expected);
  if (who !== 'gm') {
    expect(res.text).not.toContain(COVERED);
    expect(res.text).not.toContain('GM notes');
  }
});

it('a player changing their own token under fog is answered with it, and no other token under fog', async () => {
  const res = await table.told(() => table.rest.player.put(`${mapPath()}/tokens/${OWN}`).send({ conditions: ['prone'] }));
  expect(res.status).toBe(200);
  expect(res.body.token.id).toBe(OWN);
  expect(idsIn(res.body.map)).toEqual([SHOWN, OWN]);
  expect(res.text).not.toContain(COVERED);
});

it('a switch to the map sends each member the tokens they may see', async () => {
  const before = await table.anotherMap();
  await prisma.campaign.update({ where: { id: table.campaignId }, data: { currentMapId: before.id } });
  expect((await table.told(() => table.rest.gm.put(`${mapPath()}/set-current`), 1)).status).toBe(200);

  const sentTo = (who: 'gm' | 'player' | 'other' | 'spectator') =>
    table[who].events('map.changed').map(({ data }) => idsIn((data as { mapData: { tokens: Array<{ id: string }> } }).mapData));
  expect(sentTo('player')).toEqual([[SHOWN, OWN]]);
  expect(sentTo('other')).toEqual([[SHOWN, THEIRS]]);
  expect(sentTo('spectator')).toEqual([[SHOWN]]);
  expect(sentTo('gm')).toEqual([[SHOWN, COVERED, OWN, THEIRS, HIDDEN]]);
  for (const member of table.members()) expect(member.heardOf(COVERED)).toBe(false);
});

it('a map with fog switched off sends everything the role filter keeps', async () => {
  await prisma.map.update({ where: { id: table.mapId }, data: { fogEnabled: false } });
  const res = await table.rest.spectator.get(mapPath());
  expect(idsIn(res.body.map)).toEqual([SHOWN, COVERED, OWN, THEIRS]);
});

it('a map the GM is preparing stays the GM’s, revealed squares and all', async () => {
  const other = await table.anotherMap();
  await prisma.campaign.update({ where: { id: table.campaignId }, data: { currentMapId: other.id } });
  expect((await table.rest.player.get(mapPath())).status).toBe(404);
  expect((await table.rest.gm.get(mapPath())).status).toBe(200);
});
