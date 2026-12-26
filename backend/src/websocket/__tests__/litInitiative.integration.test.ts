/**
 * The initiative order on a lit map. It lists a combatant out of a player's
 * sight, with no character: which one it is, a player is told only of a
 * token the map sends them. So the order is sent again to whoever a door, a
 * light, a wall or an edit of a token puts in sight of one, or out of it, and
 * to nobody else.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { randomUUID } from 'crypto';
import { foggedTable, token, CELL, COLS, ROWS, type FoggedTable, type Listener } from '../../__tests__/helpers/foggedTable';
import { clearState, type CombatState } from '../initiativeState';

jest.setTimeout(30000);

const [GOBLIN, SCOUT, CHARACTER] = ['goblin', 'scout', randomUUID()];
/** A wall from top to bottom of the map between columns 9 and 10, with a door in it on row 5. */
const LINE = 10 * CELL;
const doorTop = (ROWS - 1 - 5) * CELL;
const wall = (y1: number, y2: number) => ({ id: randomUUID(), x1: LINE, y1, x2: LINE, y2, type: 'wall' });
const WALLS = [wall(0, doorTop), wall(doorTop + CELL, ROWS * CELL)];
const DOOR = { id: randomUUID(), x1: LINE, y1: doorTop, x2: LINE, y2: doorTop + CELL, type: 'door-closed' };
const LAMP = { id: randomUUID(), x: 15.5 * CELL, y: doorTop + CELL / 2, brightRadius: 3, dimRadius: 4, color: '#ffcc66', enabled: true };

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('lit-order'); });
afterEach(() => { clearState(table.campaignId); });
afterAll(async () => { await table?.close(); });

/** The goblin east of the wall in the fight, and the player's scout, which is not, west of it. */
async function fight(over: Partial<Parameters<FoggedTable['set']>[0]> = {}, scout: Record<string, unknown> = {}): Promise<void> {
  await table.set({
    fogEnabled: false, lightingEnabled: true, globalIllumination: true, wallSegments: [...WALLS, DOOR],
    tokens: [token(GOBLIN, 15, 5, { characterId: CHARACTER }), token(SCOUT, 5, 5, { controlledBy: table.ids.player, ...scout })],
    ...over,
  });
  await table.told(() => table.gm.client.emit('initiative.add', { mapId: table.mapId, tokenId: GOBLIN }));
  forget();
}
const forget = () => { for (const listener of [table.gm, ...table.members()]) listener.clear(); };
const send = (event: string, data: Record<string, unknown>, who: 'gm' | 'player' = 'gm') => { table[who].client.emit(event, { mapId: table.mapId, ...data }); };
const maps = () => `/api/campaigns/${table.campaignId}/maps/${table.mapId}`;
const put = async (path: string, body: object, who: 'gm' | 'player' = 'gm') => {
  expect((await table.rest[who].put(`${maps()}${path}`).send(body)).status).toBe(200);
};

/** Which character each order a member was sent gave the goblin, one after another. */
const characters = (listener: Listener) => listener.events('initiative.state').map(({ data }) => (data as CombatState).combatants.find((c) => c.tokenId === GOBLIN)?.characterId);
/** The change puts the goblin in the player's sight, and what undoes it takes it out again; nobody else's order is another for either. */
async function followed(change: () => unknown, undo: () => unknown): Promise<void> {
  const orderAfter = (done: () => unknown, count: number) => table.told(async () => {
    await done();
    await table.player.came(count, 'initiative.state');
  });
  await orderAfter(change, 1);
  expect(characters(table.player)).toEqual([CHARACTER]);
  await orderAfter(undo, 2);
  expect(characters(table.player)).toEqual([CHARACTER, null]);
  // Neither has a token to see by.
  for (const member of [table.other, table.spectator]) {
    expect(characters(member)).toEqual([]);
    expect(member.heardOf(CHARACTER)).toBe(false);
  }
}

it('names its character to a player as a door opens on it, and no more once it is shut', async () => {
  await fight();
  const door = (type: string) => send('wall:update', { segment: { ...DOOR, type } });
  await followed(() => door('door-open'), () => door('door-closed'));
});

it('follows a door a player opens themselves', async () => {
  await fight();
  const door = (type: string) => send('wall:update', { segment: { ...DOOR, type } }, 'player');
  await followed(() => door('door-open'), () => door('door-closed'));
});

it('follows a light put beside it, and taken away', async () => {
  await fight({ globalIllumination: false, wallSegments: [] });
  await followed(() => send('light:add', { light: LAMP }), () => send('light:remove', { lightId: LAMP.id }));
});

it('follows the walls and the lights saved over REST', async () => {
  await fight();
  await followed(() => put('/walls', { segments: WALLS }), () => put('/walls', { segments: [...WALLS, DOOR] }));
  await fight({ globalIllumination: false, wallSegments: [] });
  await followed(() => put('/lights', { lights: [LAMP] }), () => put('/lights', { lights: [] }));
});

it('follows an edit of where the player’s token stands, theirs or the GM’s', async () => {
  for (const who of ['gm', 'player'] as const) {
    await fight();
    await followed(() => put(`/tokens/${SCOUT}`, { position: { x: 12, y: 5 } }, who), () => put(`/tokens/${SCOUT}`, { position: { x: 5, y: 5 } }, who));
  }
});

it('follows an edit of how far the player’s token sees', async () => {
  await fight({ globalIllumination: false, wallSegments: [] });
  await followed(() => put(`/tokens/${SCOUT}`, { sightRadius: 90 }), () => put(`/tokens/${SCOUT}`, { sightRadius: 0 }));
});

it('follows an edit of where the combatant stands', async () => {
  await fight();
  await followed(() => put(`/tokens/${GOBLIN}`, { position: { x: 7, y: 5 } }), () => put(`/tokens/${GOBLIN}`, { position: { x: 15, y: 5 } }));
});

it('says nothing to a player of a change that puts nobody in their sight', async () => {
  await fight();
  await table.told(() => send('wall:add', { segment: { ...wall(0, CELL), x1: CELL, x2: CELL } }), 2);
  await table.told(() => put(`/tokens/${SCOUT}`, { position: { x: 6, y: 5 } }), { player: 1 });
  for (const member of table.members()) expect(characters(member)).toEqual([]);
});

it('sends no order where there is no fight', async () => {
  await fight();
  clearState(table.campaignId);
  await table.told(() => send('wall:update', { segment: { ...DOOR, type: 'door-open' } }), 2);
  await table.told(() => put(`/tokens/${SCOUT}`, { position: { x: COLS - 2, y: 5 } }), { player: 1 });
  for (const listener of [table.gm, ...table.members()]) expect(characters(listener)).toEqual([]);
});
