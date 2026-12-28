/**
 * What players and spectators are told of the tokens on a map when its fog
 * changes, on a map without dynamic lighting: a token on a square just
 * revealed appears, one on a square just covered goes, and nothing is said of
 * any other. The fog itself always comes first. The same holds when the fog
 * is switched on or off, starts again, or gives way to dynamic lighting.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { prisma } from '../../__tests__/helpers/db';
import { withMapsLocked, writersWaitingFor } from '../../utils/mapTokens';
import { toJson } from '../../utils/prisma-json';
import { CELL, COLS, fogWith, foggedTable, square, token, type FoggedTable, type Listener, type Sent } from '../../__tests__/helpers/foggedTable';
import { whenPagesAreRead } from '../../__tests__/helpers/tellingReads';

jest.setTimeout(30000);

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('fogged-fog'); });
afterAll(async () => { await table?.close(); });

const GOBLIN = 'goblin';
const OGRE = 'ogre';
const SCOUT = 'scout';
const AMBUSHER = 'ambusher';
const GHOST = 'ghost';

/** A goblin at 3,3, a two-square ogre whose centre is in 8,3, the player's scout at 12,3, and at 3,3 one the GM hid and one on the spirit plane. */
const tokens = () => [
  token(GOBLIN, 3, 3), token(OGRE, 8, 3, { size: { width: 2, height: 2 } }), token(SCOUT, 12, 3, { controlledBy: table.ids.player }),
  token(AMBUSHER, 3, 3, { visible: false }), token(GHOST, 3, 3, { layer: 'spirit' }),
];
const box = (x: number, y: number, w = 1, h = 1) =>
  Array.from({ length: w * h }, (_, i) => square(x + (i % w), y + Math.floor(i / w)));

/** Change the fog, and wait for what each is sent of it: the fog itself, and each token that comes or goes with it. */
const operate = (operation: { op: string; cells?: number[] }, sent: Sent) =>
  table.told(() => table.gm.client.emit('fog:operation', { mapId: table.mapId, operation }), sent);

const mapPath = () => `/api/campaigns/${table.campaignId}/maps/${table.mapId}`;
const editMap = (body: Record<string, unknown>, sent: Sent) => table.told(async () => {
  expect((await table.rest.gm.put(mapPath()).send(body)).status).toBe(200);
}, sent);
const names = (listener: Listener) => listener.events().map(({ event }) => event);
const expectNothingOf = (listeners: Listener[], ...ids: string[]) => {
  for (const listener of listeners) for (const id of ids) expect(listener.heardOf(id)).toBe(false);
};

describe('revealing squares', () => {
  it('shows the tokens on them, after the fog, and names no other', async () => {
    await table.set({ tokens: tokens() });
    await operate({ op: 'reveal', cells: box(2, 2, 3, 3) }, 2);
    for (const member of table.members()) {
      expect(names(member)).toEqual(['fog:cells', 'token:appeared']);
      expect(member.storyOf(GOBLIN)).toEqual(['appeared 3,3']);
      expect(member.heardOf('GM notes')).toBe(false);
      expect(member.events('token:appeared')[0].data).toMatchObject({ mapId: table.mapId, token: { name: 'Name of goblin', controlledBy: null } });
      expect(JSON.stringify(member.events('token:appeared'))).not.toContain('"hp"');
    }
    expectNothingOf(table.members(), OGRE, SCOUT, AMBUSHER, GHOST);
    expect(names(table.gm)).toEqual(['fog:updated']);
  });

  it('judges a large token by the square its centre is in', async () => {
    await table.set({ tokens: tokens() });
    await operate({ op: 'reveal', cells: [...box(9, 3), ...box(8, 4), ...box(9, 4)] }, 1);
    expectNothingOf(table.members(), OGRE);
    await operate({ op: 'reveal', cells: box(8, 3) }, 2);
    for (const member of table.members()) expect(member.storyOf(OGRE)).toEqual(['appeared 8,3']);
  });

  it('shows every token when the whole map is revealed, but what the GM hid, what is on the other plane, and one’s own again', async () => {
    await table.set({ tokens: tokens() });
    await operate({ op: 'reveal_all' }, { player: 3, other: 4, spectator: 4 });
    for (const member of table.members()) {
      expect(names(member)[0]).toBe('fog:cells');
      expect([GOBLIN, OGRE].map((id) => member.storyOf(id))).toEqual([['appeared 3,3'], ['appeared 8,3']]);
    }
    expect(table.player.storyOf(SCOUT)).toEqual([]);
    expect(table.other.storyOf(SCOUT)).toEqual(['appeared 12,3']);
    expect(table.spectator.storyOf(SCOUT)).toEqual(['appeared 12,3']);
    expectNothingOf(table.members(), AMBUSHER, GHOST);
  });

  it('says nothing of a token already in the clear, and nothing of any where none stands', async () => {
    await table.set({ tokens: tokens(), revealed: box(3, 3) });
    await operate({ op: 'reveal', cells: box(3, 3, 4, 1) }, 1);
    for (const member of table.members()) expect(names(member)).toEqual(['fog:cells']);
  });

  it('works the same from a script', async () => {
    await table.set({ tokens: tokens() });
    const res = await table.told(() => table.rest.gm.post(`${mapPath()}/fog/operation`).send({ op: 'reveal', cells: box(3, 3) }), 2);
    expect(res.status).toBe(200);
    for (const member of table.members()) {
      expect(names(member)).toEqual(['fog:cells', 'token:appeared']);
      expect(member.storyOf(GOBLIN)).toEqual(['appeared 3,3']);
    }
    expectNothingOf(table.members(), OGRE, SCOUT, AMBUSHER, GHOST);
  });

  it('shows someone on the spirit plane what is there alone', async () => {
    await table.set({ tokens: tokens() });
    await prisma.campaign.update({ where: { id: table.campaignId }, data: { spiritLayerEnabled: true } });
    await operate({ op: 'reveal', cells: box(3, 3) }, 2);
    for (const member of table.members()) expect(member.storyOf(GHOST)).toEqual(['appeared 3,3']);
    expectNothingOf(table.members(), GOBLIN);
  });
});

describe('covering squares', () => {
  it('takes away the tokens on them, after the fog', async () => {
    await table.set({ tokens: tokens(), revealed: box(3, 3, 10, 1) });
    await operate({ op: 'hide', cells: box(3, 3, 2, 1) }, 2);
    for (const member of table.members()) {
      expect(names(member)).toEqual(['fog:cells', 'token:disappeared']);
      expect(member.events('token:disappeared')[0].data).toEqual({ tokenId: GOBLIN, mapId: table.mapId });
    }
    expectNothingOf(table.members(), OGRE, SCOUT, AMBUSHER, GHOST);
  });

  it('takes every token away with the whole map but a player’s own, and says nothing of what they never had', async () => {
    await table.set({ tokens: tokens(), revealed: [...box(3, 3), ...box(12, 3)] });
    await operate({ op: 'hide_all' }, { player: 2, other: 3, spectator: 3 });
    for (const member of table.members()) expect(member.storyOf(GOBLIN)).toEqual(['gone']);
    expect(table.player.storyOf(SCOUT)).toEqual([]);
    expect(table.other.storyOf(SCOUT)).toEqual(['gone']);
    expect(table.spectator.storyOf(SCOUT)).toEqual(['gone']);
    expectNothingOf(table.members(), OGRE, AMBUSHER, GHOST);
  });

  it('has the last word when a reveal comes right before it', async () => {
    await table.set({ tokens: tokens() });
    for (let round = 0; round < 4; round++) {
      table.gm.client.emit('fog:operation', { mapId: table.mapId, operation: { op: 'reveal_all' } });
      table.gm.client.emit('fog:operation', { mapId: table.mapId, operation: { op: 'hide_all' } });
    }
    await Promise.all(table.members().map((member) => member.came(8, 'fog:cells')));
    await table.settled();
    for (const member of table.members()) {
      expect(member.holds(GOBLIN)).toBe(false);
      expect(member.holds(OGRE)).toBe(false);
    }
    expect(table.player.holds(SCOUT, true)).toBe(true);
  });
});

describe('a page that has just joined', () => {
  it('is given the fog it asks for and the tokens it may see', async () => {
    await table.set({ tokens: tokens(), revealed: box(3, 3) });
    await table.told(() => {
      for (const who of ['player', 'spectator', 'gm'] as const) table[who].client.emit('fog:request_state', { mapId: table.mapId });
    }, { player: 3, spectator: 2 });
    expect(names(table.player)).toEqual(['fog:cells', 'token:appeared', 'token:appeared']);
    expect(table.player.storyOf(GOBLIN)).toEqual(['appeared 3,3']);
    expect(table.player.storyOf(SCOUT)).toEqual(['appeared 12,3']);
    expect(names(table.spectator)).toEqual(['fog:cells', 'token:appeared']);
    expect(table.spectator.storyOf(GOBLIN)).toEqual(['appeared 3,3']);
    expect(names(table.gm)).toEqual(['fog:updated']);
    expectNothingOf(table.members(), OGRE, AMBUSHER, GHOST);
  });

  it('is given the fog alone on a lit map where they see nothing', async () => {
    await table.set({ tokens: tokens(), revealed: box(3, 3), lightingEnabled: true });
    await table.told(() => table.spectator.client.emit('fog:request_state', { mapId: table.mapId }), { gm: 0, spectator: 1 });
    expect(names(table.spectator)).toEqual(['fog:cells']);
  });
});

describe('the map’s own settings', () => {
  it('fog switched on covers the map before the tokens are taken away', async () => {
    await table.set({ tokens: tokens(), revealed: box(3, 3), fogEnabled: false });
    await editMap({ fogEnabled: true }, 3);
    for (const member of table.members()) {
      expect(names(member)).toEqual(['map:settings:updated', 'fog:cells', 'map.changed']);
      expect(member.storyOf(GOBLIN)).toEqual(['map']);
      expect(member.storyOf(OGRE)).toEqual(['map without']);
      expect(member.heardOf(OGRE)).toBe(false);
    }
    expect(table.player.storyOf(SCOUT)).toEqual(['map']);
    expect(table.other.storyOf(SCOUT)).toEqual(['map without']);
  });

  it('fog switched off sends the tokens it covered', async () => {
    await table.set({ tokens: tokens() });
    await editMap({ fogEnabled: false }, 2);
    for (const member of table.members()) {
      expect(names(member)).toEqual(['map:settings:updated', 'map.changed']);
      expect([GOBLIN, OGRE, SCOUT].map((id) => member.storyOf(id))).toEqual([['map'], ['map'], ['map']]);
    }
    expectNothingOf(table.members(), AMBUSHER, GHOST);
  });

  it.each([
    ['PUT /maps/:id', () => table.rest.gm.put(mapPath()).send({ lightingEnabled: true })],
    ['PUT /maps/:id/lighting', () => table.rest.gm.put(`${mapPath()}/lighting`).send({ enabled: true })],
  ])('dynamic lighting switched on by %s hands over to sight in one send', async (_route, light) => {
    await table.set({ tokens: tokens() });
    expect((await table.told(() => light(), 2)).status).toBe(200);
    for (const member of table.members()) expect(names(member)).toEqual(['map:settings:updated', 'map.changed']);
    expect(table.player.storyOf(SCOUT)).toEqual(['map']);
    expectNothingOf(table.members(), GOBLIN, OGRE, AMBUSHER, GHOST);
  });

  it('dynamic lighting switched off hands back to the fog in one send', async () => {
    await table.set({ tokens: tokens(), revealed: box(3, 3), lightingEnabled: true, globalIllumination: true });
    await editMap({ lightingEnabled: false }, 2);
    for (const member of table.members()) {
      expect(names(member)).toEqual(['map:settings:updated', 'map.changed']);
      expect(member.storyOf(GOBLIN)).toEqual(['map']);
    }
    expectNothingOf(table.members(), OGRE, AMBUSHER, GHOST);
  });

  it.each([
    ['a new size', { width: COLS + 1 }],
    ['a picture moved by squares', { imageCellSize: CELL * 2 }],
  ])('%s covers the map again and takes the tokens away', async (_what, change) => {
    await table.set({ tokens: tokens(), revealed: box(3, 3), imageCellSize: CELL });
    await editMap(change, 2);
    for (const member of table.members()) {
      expect(names(member).slice(0, 2)).toEqual(['fog:cells', 'map.changed']);
      expect(member.events('fog:cells')[0].data).toMatchObject({ revealedCells: [] });
    }
    expect(table.player.storyOf(SCOUT)).toEqual(['map']);
    expectNothingOf(table.members(), GOBLIN, OGRE, AMBUSHER, GHOST);
  });
});

// Each change is saved while the one before it may still be on its way to the
// players, so what a change covers is not always what they were given.
describe('changes that come right after one another', () => {
  /** Have these changes waiting for the map in this order, then let them go one straight after the other. The GM is told of each. */
  async function together(...changes: Array<() => void>): Promise<void> {
    let letGo!: () => void;
    const held = new Promise<void>((resolve) => { letGo = resolve; });
    let holding!: Promise<void>;
    await new Promise<void>((locked) => { holding = withMapsLocked([table.mapId], () => { locked(); return held; }); });
    try {
      for (const [before, change] of changes.entries()) {
        change();
        const deadline = Date.now() + 5000;
        while (writersWaitingFor(table.mapId) <= before) {
          if (Date.now() > deadline) throw new Error('a change never asked for the map');
          await new Promise((resolve) => { setTimeout(resolve, 5); });
        }
      }
    } finally {
      letGo();
      await holding;
    }
    await table.gm.came(changes.length);
    await table.settled();
  }
  const fog = (op: string, cells?: number[]) => () => { table.gm.client.emit('fog:operation', { mapId: table.mapId, operation: { op, ...(cells && { cells }) } }); };
  const drop = (x: number, y: number) => () => { table.gm.client.emit('token.move.end', { mapId: table.mapId, tokenId: GOBLIN, x, y }); };
  /** Never told that a token has gone that they were not given, and left without it. */
  const expectNoneNamedInVain = (...ids: string[]) => {
    for (const member of table.members()) {
      for (const id of ids) {
        const story = member.storyOf(id);
        expect(story.filter((told, i) => told === 'gone' && (i === 0 || story[i - 1] === 'gone'))).toEqual([]);
        expect(member.holds(id)).toBe(false);
      }
    }
  };

  it('a reveal and a hide name no token as gone that was never given', async () => {
    await table.set({ tokens: tokens() });
    await together(fog('reveal_all'), fog('hide_all'), fog('reveal', box(3, 3)), fog('hide', box(3, 3)));
    expectNoneNamedInVain(GOBLIN, OGRE);
    expectNothingOf(table.members(), AMBUSHER, GHOST);
  });

  it('nor do a reveal by a script and a hide at the table', async () => {
    await table.set({ tokens: tokens() });
    let answered: Promise<{ status: number }> | undefined;
    await together(() => { answered = table.rest.gm.post(`${mapPath()}/fog/operation`).send({ op: 'reveal_all' }).then((res) => res); }, fog('hide_all'));
    expect((await answered)?.status).toBe(200);
    expectNoneNamedInVain(GOBLIN, OGRE);
  });

  it('nor does a hide over a token just put down in the clear', async () => {
    await table.set({ tokens: [token(GOBLIN, 13, 7)], revealed: box(3, 3) });
    await together(drop(3, 3), fog('hide_all'));
    expectNoneNamedInVain(GOBLIN);
  });

  it('nor does putting a token down under the fog from a square just revealed', async () => {
    await table.set({ tokens: [token(GOBLIN, 3, 3)] });
    await together(fog('reveal', box(3, 3)), drop(13, 7));
    expectNoneNamedInVain(GOBLIN);
    for (const member of table.members()) expect(JSON.stringify(member.events())).not.toContain('"x":13');
  });

  it('nor does a hide over a token a script has just moved there, which the map sent next leaves out', async () => {
    await table.set({ tokens: [token(GOBLIN, 13, 7)], revealed: box(3, 3) });
    expect((await table.rest.gm.put(`${mapPath()}/tokens/${GOBLIN}`).send({ position: { x: 3, y: 3 } })).status).toBe(200);
    await operate({ op: 'hide_all' }, { gm: 2, player: 1, other: 1, spectator: 1 });
    expectNoneNamedInVain(GOBLIN);
    expectNothingOf(table.members(), GOBLIN);
  });

  it('but a token they had goes though a script has just changed it', async () => {
    await table.set({ tokens: [token(GOBLIN, 3, 3)], revealed: box(3, 3) });
    expect((await table.rest.gm.put(`${mapPath()}/tokens/${GOBLIN}`).send({ name: 'Renamed' })).status).toBe(200);
    await operate({ op: 'hide_all' }, { gm: 2, player: 2, other: 2, spectator: 2 });
    for (const member of table.members()) expect(member.holds(GOBLIN, true)).toBe(false);
  });
});

// The map is read, and only then sent: one read before the fog covered it and
// sent after would put its tokens back on a page that had been told they went.
describe('a map on its way to the pages while its fog is covered', () => {
  afterEach(() => { jest.restoreAllMocks(); });
  /** Cover the whole of this map once the next telling has read it, and before anyone is told. */
  const coverMeanwhile = ({ mapId = table.mapId, answers = 0 } = {}) => whenPagesAreRead(async (read) => {
    const answer = await read();
    table.gm.client.emit('fog:operation', { mapId, operation: { op: 'hide_all' } });
    // Long enough for it to be saved and told, where nothing holds it back.
    await new Promise((resolve) => { setTimeout(resolve, 200); });
    return answer;
  }, 1, answers);
  const goTo = async (mapId: string) => {
    expect((await table.rest.gm.put(`/api/campaigns/${table.campaignId}/maps/${mapId}/set-current`).send({})).status).toBe(200);
  };
  /** Make the change, and wait until they have each been sent the map, the fog over it and word that the goblin has gone. */
  const coveredBy = (change: () => Promise<unknown>) => table.told(change, 3);
  /** Left with every square covered, and without the goblin, which they were sent on the way. */
  const expectLeftCovered = (had: boolean) => {
    for (const member of table.members()) {
      expect(member.events('fog:cells').at(-1)?.data).toMatchObject({ revealedCells: [] });
      expect(member.storyOf(GOBLIN)).toContain('map');
      expect(member.holds(GOBLIN, had)).toBe(false);
    }
  };

  it.each<[string, () => Promise<unknown>, boolean, number]>([
    // The script is answered with the map, which is read for that alone.
    ['a token is changed by a script', () => table.rest.gm.put(`${mapPath()}/tokens/${GOBLIN}`).send({ name: 'Renamed' }), true, 1],
    ['one hidden is shown', async () => { table.gm.client.emit('spirit_layer.token.toggle', { mapId: table.mapId, tokenId: GOBLIN, visible: true }); }, false, 0],
    ['the GM sends the map', async () => { table.gm.client.emit('map.change', { mapId: table.mapId }); }, true, 0],
  ])('takes nothing back when %s', async (_what, change, had, answers) => {
    await table.set({ tokens: [token(GOBLIN, 3, 3, { visible: had })], revealed: box(3, 3) });
    const reads = coverMeanwhile({ answers });
    await coveredBy(change);
    expect(reads.calls).toBe(1);
    expectLeftCovered(had);
  });

  it('takes nothing back when a token comes from another map', async () => {
    await table.set({ tokens: [], revealed: box(3, 3) });
    const { id: from } = await table.anotherMap({ tokens: toJson([token(GOBLIN, 3, 3)]) });
    // The map it leaves is not the table's: the second telling is of the one it comes to.
    let reads = 0;
    whenPagesAreRead(async (read) => {
      const answer = await read();
      reads += 1;
      if (reads === 2) {
        table.gm.client.emit('fog:operation', { mapId: table.mapId, operation: { op: 'hide_all' } });
        await new Promise((resolve) => { setTimeout(resolve, 200); });
      }
      return answer;
    }, 2);
    await coveredBy(async () => {
      expect((await table.rest.gm.post(`/api/campaigns/${table.campaignId}/maps/${from}/tokens/move`).send({ tokenIds: [GOBLIN], targetMapId: table.mapId })).status).toBe(200);
    });
    expectLeftCovered(false);
  });

  it('takes nothing back when the table goes to a map as the GM covers it', async () => {
    await table.set({ tokens: [] });
    const { id: next } = await table.anotherMap({ tokens: toJson([token(GOBLIN, 3, 3)]), fogData: toJson(fogWith(box(3, 3))) });
    const reads = coverMeanwhile({ mapId: next });
    await coveredBy(() => goTo(next));
    expect(reads.calls).toBe(1);
    expectLeftCovered(false);
  });

  it('and gives nothing when the GM covers a map just before the table goes to it', async () => {
    await table.set({ tokens: [] });
    const { id: next } = await table.anotherMap({ tokens: toJson([token(GOBLIN, 3, 3)]), fogData: toJson(fogWith(box(3, 3))) });
    table.gm.client.emit('fog:operation', { mapId: next, operation: { op: 'hide_all' } });
    const covered = async () => {
      const row = await prisma.map.findUniqueOrThrow({ where: { id: next }, select: { fogData: true } });
      return !JSON.stringify(row.fogData).includes('true');
    };
    while (!(await covered())) await new Promise((resolve) => { setTimeout(resolve, 5); });
    await table.told(() => goTo(next), 1);
    for (const member of table.members()) expect(member.storyOf(GOBLIN)).toEqual(['map without']);
    expectNothingOf(table.members(), GOBLIN);
  });
});

it('the order names a combatant and its character once the fog is off it, and not after', async () => {
  const { id: characterId } = await prisma.character.create({ data: { name: 'Orla', userId: table.ids.other, campaignId: table.campaignId, data: {} } });
  await table.set({ tokens: [token('orla', 3, 3, { characterId, controlledBy: table.ids.other })] });
  type Order = { combatants: { characterId: string | null }[] };
  const lastOrder = (listener: Listener) => listener.events('initiative.state').map(({ data }) => (data as Order).combatants[0]?.characterId).at(-1);
  try {
    await table.told(() => table.gm.client.emit('initiative.add', { tokenId: 'orla', mapId: table.mapId }), 1);
    expect([lastOrder(table.player), lastOrder(table.other)]).toEqual([undefined, characterId]);
    // The fog, the token and the order.
    await operate({ op: 'reveal', cells: box(3, 3) }, { gm: 2, player: 3, other: 1, spectator: 3 });
    expect(lastOrder(table.player)).toBe(characterId);
    await operate({ op: 'hide', cells: box(3, 3) }, { gm: 2, player: 3, other: 1, spectator: 3 });
    expect([lastOrder(table.player), lastOrder(table.other)]).toEqual([undefined, characterId]);
  } finally {
    await table.told(() => table.gm.client.emit('initiative.end'));
    await prisma.character.delete({ where: { id: characterId } });
  }
});

it('fog changed on a map the GM is preparing reaches the GM alone', async () => {
  await table.set({ tokens: tokens() });
  const prepared = await table.anotherMap({ tokens: toJson([token('sentry', 3, 3)]) });
  await table.told(() => table.gm.client.emit('fog:operation', { mapId: prepared.id, operation: { op: 'reveal_all' } }));
  expect(names(table.gm)).toEqual(['fog:updated']);
  for (const member of table.members()) expect(names(member)).toEqual([]);
});
