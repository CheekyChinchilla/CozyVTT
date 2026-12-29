/**
 * Showing or hiding the spirit layer for a campaign changes which tokens
 * every player is sent. The table is told alike whichever way it was done:
 * with the live table's switch, or with the campaign's settings over REST.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { foggedTable, token, type FoggedTable, type Listener } from '../../__tests__/helpers/foggedTable';
import { prisma } from '../../__tests__/helpers/db';
import { soon } from '../../__tests__/helpers/soon';
import { prisma as appPrisma } from '../../config/database';
import * as vibeSave from '../../services/vibeSave';
import { MAP_TURN_LIMITS } from '../../utils/mapTokens';
import { clearState } from '../initiativeState';

jest.setTimeout(30000);

const WRAITH = 'wraith';
/** On the other plane, out of the fog and in the fight. */
const wraith = () => token(WRAITH, 5, 5, { layer: 'spirit' });

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('spirit-layer-told'); });
beforeEach(async () => {
  await table.set({ tokens: [token('scout', 3, 3, { controlledBy: table.ids.player }), wraith()], fogEnabled: false });
  await table.told(() => table.gm.client.emit('initiative.add', { tokenId: WRAITH, mapId: table.mapId }));
  clear();
});
afterEach(async () => {
  clearState(table.campaignId);
  await prisma.message.deleteMany({ where: { campaignId: table.campaignId } });
});
afterAll(async () => { await table?.close(); });

const everyone = (): Listener[] => [table.gm, ...table.members()];
const clear = () => { for (const listener of everyone()) listener.clear(); };

const WAYS: [string, (visible: boolean) => Promise<unknown>][] = [
  ['the live table’s switch', async (visible) => { table.gm.client.emit('spirit_layer.toggle', { visible }); }],
  ['the campaign’s settings', async (visible) => {
    expect((await table.rest.gm.put(`/api/campaigns/${table.campaignId}`).send({ spiritLayerEnabled: visible })).status).toBe(200);
  }],
];

/** The switch itself, the map, the order and the notice in the chat. */
const SENT = { gm: 4, player: 4, other: 4, spectator: 4 };

/** What each connection was sent, in order, without what differs from one time to the next. */
const told = () => everyone().map((listener) => listener.events().map(({ event, data }) => [
  event, JSON.stringify(data).replace(/"(id|timestamp|createdAt|updatedAt)":"[^"]*"/g, '"$1"'),
]));

it.each(WAYS)('%s gives every player the tokens of the other plane, and takes them away again', async (_way, change) => {
  await table.told(() => change(true), SENT);
  for (const member of table.members()) {
    expect(member.storyOf(WRAITH)).toEqual(['map']);
    expect(member.events('initiative.state')).toEqual([{ event: 'initiative.state', data: expect.objectContaining({ combatants: [expect.objectContaining({ tokenId: WRAITH })] }) }]);
    expect(member.events('spirit_layer.toggled')).toEqual([{ event: 'spirit_layer.toggled', data: expect.objectContaining({ visible: true, toggledBy: table.ids.gm }) }]);
  }

  clear();
  await table.told(() => change(false), SENT);
  for (const member of table.members()) {
    expect(member.storyOf(WRAITH)).toEqual(['map without']);
    expect(member.events('initiative.state')).toEqual([{ event: 'initiative.state', data: expect.objectContaining({ combatants: [] }) }]);
    expect(member.heardOf('Name of wraith')).toBe(false);
  }
});

it('is told the same, word for word, either way', async () => {
  const heard: ReturnType<typeof told>[] = [];
  for (const [, change] of WAYS) {
    clear();
    await table.told(() => change(true), SENT);
    heard.push(told());
    await table.told(() => change(false), SENT);
  }
  expect(heard[1]).toEqual(heard[0]);
  expect(heard[0].map((events) => events.map(([event]) => event))).toEqual(everyone().map(() => ['spirit_layer.toggled', 'map.changed', 'initiative.state', 'chat.system']));
});

it('sent as it is with the campaign’s other settings, is no news', async () => {
  expect((await table.told(() => table.rest.gm.put(`/api/campaigns/${table.campaignId}`).send({ spiritLayerEnabled: false, description: 'Rain all week.' }), 1)).status).toBe(200);
  for (const listener of everyone()) expect(listener.events().map(({ event }) => event)).toEqual(['campaign.settings.updated']);
});

it('no frame of a drag reaches a player once the layer is hidden by the settings', async () => {
  await prisma.campaign.update({ where: { id: table.campaignId }, data: { spiritLayerEnabled: true } });
  const at = (x: number) => table.gm.client.emit('token.move', { tokenId: WRAITH, mapId: table.mapId, x, y: 5 });
  await table.told(() => {
    table.gm.client.emit('token.move.start', { tokenId: WRAITH, mapId: table.mapId });
    at(6);
  }, { gm: 0, player: 2 });
  expect(table.player.holds(WRAITH, true)).toBe(true);
  await table.told(() => WAYS[1][1](false), 3);
  expect(table.player.holds(WRAITH, true)).toBe(false);
  clear();
  at(7);
  await table.received('gm');
  expect(table.player.events()).toEqual([]);
  await table.told(() => table.gm.client.emit('token.move.end', { tokenId: WRAITH, mapId: table.mapId, x: 7, y: 5 }));
  expect(table.player.storyOf(WRAITH)).toEqual([]);
});

describe('shown, and hidden again before the table was told', () => {
  const switched = (visible: boolean) => table.told(() => table.gm.client.emit('spirit_layer.toggle', { visible }), { gm: 1 });
  const stored = async () => (await prisma.campaign.findUniqueOrThrow({ where: { id: table.campaignId } })).spiritLayerEnabled;
  const shown = (listener: Listener) => listener.events('spirit_layer.toggled').map(({ data }) => (data as { visible: boolean }).visible);

  let letGo!: () => void;
  let held!: Promise<void>;
  beforeEach(async () => {
    held = new Promise((resolve) => { letGo = resolve; });
    await prisma.campaign.update({ where: { id: table.campaignId }, data: { spiritLayerEnabled: false } });
  });
  afterEach(() => { letGo(); jest.restoreAllMocks(); });

  it('is told as it is where the vibe saved with it was slow to be told', async () => {
    jest.spyOn(vibeSave, 'tellOfVibeSave').mockImplementationOnce(() => held);
    const saved = await table.rest.gm.put(`/api/campaigns/${table.campaignId}`)
      .send({ spiritLayerEnabled: true, description: 'Mist.', vibeSettings: { enabled: true, periods: [{ name: 'Dawn', hue: '#FFB347', filter: 'none' }] } });
    expect(saved.status).toBe(200);
    // What waits for nobody is told by then.
    for (const listener of everyone()) expect(listener.events('campaign.settings.updated')).toHaveLength(1);
    // The news of the vibe goes on until it is let go, so only this is waited for.
    table.gm.client.emit('spirit_layer.toggle', { visible: false });
    for (const listener of everyone()) await listener.came(1, 'chat.system');
    await table.told(() => { letGo(); }, { gm: 1 });
    expect(await stored()).toBe(false);
    for (const listener of everyone()) expect(shown(listener).at(-1)).toBe(false);
    expect(table.player.events('chat.system').map(({ data }) => (data as { content: string }).content)).toEqual(['The spirit layer has been hidden.']);
  });

  /** The next time the server asks how the layer is, `answer` stands between it and what it reads. */
  const readOnce = (answer: (row: unknown) => Promise<unknown>) => {
    const { findUnique } = appPrisma.campaign;
    const spy = jest.spyOn(appPrisma.campaign, 'findUnique').mockImplementation(((args: { select?: object }) => {
      const found = findUnique.call(appPrisma.campaign, args as never) as Promise<unknown>;
      if (Object.keys(args.select ?? {}).join() !== 'spiritLayerEnabled') return found;
      spy.mockRestore();
      return found.then(answer);
    }) as never);
  };

  it('is told as it is where it was read just before', async () => {
    let isRead!: () => void;
    const read = new Promise<void>((resolve) => { isRead = resolve; });
    readOnce(async (row) => { isRead(); await held; return row; });
    table.gm.client.emit('spirit_layer.toggle', { visible: true });
    await read;
    table.gm.client.emit('spirit_layer.toggle', { visible: false });
    await soon(async () => !(await stored()));
    await table.told(() => { letGo(); }, { gm: 2 });
    for (const listener of everyone()) expect(shown(listener)).toEqual([true, false]);
  });

  it('is told, and what comes after it too, where the database does not answer', async () => {
    jest.replaceProperty(MAP_TURN_LIMITS, 'tellMs', 100);
    readOnce(async (row) => { await held; return row; });
    await switched(true);
    await switched(false);
    for (const listener of everyone()) expect(shown(listener)).toEqual([true, false]);
  });
});
