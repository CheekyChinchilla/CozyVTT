/**
 * What players and spectators are told of a token that moves on a map with
 * fog of war and no dynamic lighting. Where it goes into the fog they are
 * told it has gone and never where to; where it comes out they are given it;
 * and nothing is said of one that stays under it, its drag included. Its
 * controller is told everything, wherever it stands.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { toJson } from '../../utils/prisma-json';
import { foggedTable, soon, square, token, type FoggedTable, type Listener, type Sent } from '../../__tests__/helpers/foggedTable';
import { failReadsOfTellings, whenPagesAreRead } from '../../__tests__/helpers/tellingReads';
import { atAStandstill } from '../../__tests__/helpers/atRest';
import { DRAG_LIMITS } from '../handlers/tokens';
import { noteSightChange } from '../sightChanges';

jest.setTimeout(30000);

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('fogged-moves'); });
afterAll(async () => { await table?.close(); });

const GOBLIN = 'goblin';
const SCOUT = 'scout';

/** The revealed squares: columns 2 to 6 of row 3. */
const CLEAR = [2, 3, 4, 5, 6].map((x) => square(x, 3));

type Mover = 'gm' | 'player';
const say = (who: Mover, event: string, body: Record<string, unknown>) =>
  table[who].client.emit(event, { mapId: table.mapId, ...body });
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });

const drop = (who: Mover, tokenId: string, x: number, y: number, sent: Sent = {}): Promise<unknown> =>
  table.told(() => say(who, 'token.move.end', { tokenId, x, y }), sent);
/** Wait until each of them has been told `count` things of the token, and anything more that was on its way has come. */
async function allTold(listeners: Listener[], tokenId: string, count: number): Promise<void> {
  await Promise.all(listeners.map((listener) => listener.toldOf(tokenId, count)));
  await table.settled();
}
/** Pick a token up and carry it over these places, each frame past the throttle's wait. */
async function carry(who: Mover, tokenId: string, ...places: Array<[number, number]>): Promise<void> {
  say(who, 'token.move.start', { tokenId });
  await pause(80);
  await carryOn(who, tokenId, ...places);
}
async function carryOn(who: Mover, tokenId: string, ...places: Array<[number, number]>): Promise<void> {
  for (const [x, y] of places) {
    say(who, 'token.move', { tokenId, x, y });
    await pause(80);
  }
}
const fog = (op: string, cells: number[], sent: Sent): Promise<unknown> =>
  table.told(() => table.gm.client.emit('fog:operation', { mapId: table.mapId, operation: { op, cells } }), sent);
const stories = (listeners: Listener[], id: string) => listeners.map((listener) => listener.storyOf(id));
const each = <T>(listeners: Listener[], story: T) => listeners.map(() => story);
const others = () => [table.other, table.spectator];

const goblinAt = (x: number, y: number, over: Record<string, unknown> = {}) => [token(GOBLIN, x, y, over)];
const scoutAt = (x: number, y: number) => [token(SCOUT, x, y, { controlledBy: table.ids.player })];

describe('a token put down', () => {
  it('under the fog goes from every player’s page, and they are not told where to', async () => {
    await table.set({ tokens: goblinAt(3, 3), revealed: CLEAR });
    await drop('gm', GOBLIN, 13, 7, 1);
    expect(stories([table.gm], GOBLIN)).toEqual([['moved 13,7']]);
    for (const member of table.members()) {
      expect(member.events()).toEqual([{ event: 'token:disappeared', data: { tokenId: GOBLIN, mapId: table.mapId } }]);
    }
  });

  it('out of the fog is given to them as the map fetch gives it', async () => {
    await table.set({ tokens: goblinAt(13, 7), revealed: CLEAR });
    await drop('gm', GOBLIN, 4, 3, 2);
    for (const member of table.members()) {
      expect(member.storyOf(GOBLIN)).toEqual(['moved 4,3', 'appeared 4,3']);
      expect(member.events('token:appeared')[0].data).toMatchObject({ mapId: table.mapId, token: { name: 'Name of goblin' } });
      expect(member.heardOf('GM notes')).toBe(false);
      expect(JSON.stringify(member.events('token:appeared'))).not.toContain('"hp"');
    }
  });

  it('from one revealed square to another moves', async () => {
    await table.set({ tokens: goblinAt(3, 3), revealed: CLEAR });
    await drop('gm', GOBLIN, 5, 3, 2);
    for (const member of table.members()) {
      expect(member.storyOf(GOBLIN)[0]).toBe('moved 5,3');
      expect(member.holds(GOBLIN, true)).toBe(true);
    }
  });

  it('from one place under the fog to another says nothing', async () => {
    await table.set({ tokens: goblinAt(13, 7), revealed: CLEAR });
    await drop('gm', GOBLIN, 14, 2);
    expect(stories([table.gm], GOBLIN)).toEqual([['moved 14,2']]);
    for (const member of table.members()) expect(member.events()).toEqual([]);
  });

  it('is judged by the square its centre is in, whatever its size', async () => {
    await table.set({ tokens: goblinAt(10, 6, { size: { width: 3, height: 3 } }), revealed: CLEAR });
    await drop('gm', GOBLIN, 4, 3);
    for (const member of table.members()) expect(member.events()).toEqual([]);
    await drop('gm', GOBLIN, 4, 2, 2);
    for (const member of table.members()) expect(member.holds(GOBLIN)).toBe(true);
  });

  it('between squares, on a map with no grid, is judged the same way', async () => {
    await table.set({ tokens: goblinAt(10, 6), revealed: CLEAR, gridType: 'none' });
    await drop('gm', GOBLIN, 6.6, 3.2);
    for (const member of table.members()) expect(member.events()).toEqual([]);
    await drop('gm', GOBLIN, 6.4, 2.6, 2);
    for (const member of table.members()) expect(member.storyOf(GOBLIN)).toEqual(['moved 6.4,2.6', 'appeared 6.4,2.6']);
  });

  it('is told to its controller wherever it goes, and to nobody else under the fog', async () => {
    await table.set({ tokens: scoutAt(12, 3), revealed: CLEAR });
    await drop('player', SCOUT, 13, 3, { player: 1 });
    expect(stories([table.gm, table.player], SCOUT)).toEqual([['moved 13,3'], ['moved 13,3']]);
    for (const member of others()) expect(member.events()).toEqual([]);
    expect((await table.stored(SCOUT))?.position).toEqual({ x: 13, y: 3 });
    await drop('player', SCOUT, 6, 3, { player: 1, other: 2, spectator: 2 });
    expect(stories(others(), SCOUT)).toEqual(each(others(), ['moved 6,3', 'appeared 6,3']));
    await drop('player', SCOUT, 7, 3, 1);
    expect(table.player.storyOf(SCOUT)).toEqual(['moved 13,3', 'moved 6,3', 'moved 7,3']);
    for (const member of others()) {
      expect(member.storyOf(SCOUT).at(-1)).toBe('gone');
      expect(member.storyOf(SCOUT)).not.toContain('moved 7,3');
    }
  });

  it('that the GM hid is never named, in the clear or under the fog', async () => {
    await table.set({ tokens: goblinAt(3, 3, { visible: false }), revealed: CLEAR });
    await drop('gm', GOBLIN, 4, 3);
    await drop('gm', GOBLIN, 13, 7);
    for (const member of table.members()) expect(member.events()).toEqual([]);
  });

  it('on a map being prepared is told to the GM alone', async () => {
    await table.set({ tokens: [] });
    const { id } = await table.anotherMap({ tokens: toJson([token('sentry', 3, 3)]) });
    await table.told(() => table.gm.client.emit('token.move.end', { tokenId: 'sentry', mapId: id, x: 5, y: 5 }));
    expect(stories([table.gm], 'sentry')).toEqual([['moved 5,5']]);
    for (const member of table.members()) expect(member.events()).toEqual([]);
  });
});

describe('a token carried', () => {
  it('under the fog is carried on the GM’s pages alone', async () => {
    await table.set({ tokens: goblinAt(13, 7), revealed: CLEAR });
    await carry('gm', GOBLIN, [12, 7], [11, 7]);
    await drop('gm', GOBLIN, 11, 7);
    for (const member of table.members()) expect(member.events()).toEqual([]);
  });

  it('into the fog goes at the frame that takes it in, and comes back at the one that brings it out', async () => {
    await table.set({ tokens: goblinAt(3, 3), revealed: CLEAR });
    await carry('gm', GOBLIN, [4, 3], [4, 4], [4, 5], [5, 3]);
    for (const member of table.members()) {
      expect(await member.toldOf(GOBLIN, 5)).toEqual(['start', 'moved 4,3', 'gone', 'appeared 5,3', 'moved 5,3']);
    }
    await carryOn('gm', GOBLIN, [9, 9]);
    await drop('gm', GOBLIN, 9, 9);
    for (const member of table.members()) {
      expect(member.holds(GOBLIN, true)).toBe(false);
      expect(JSON.stringify(member.events())).not.toMatch(/"[xy]":9/);
    }
  });

  it('out of the fog appears where it comes out, and is gone when it is dropped back in', async () => {
    await table.set({ tokens: goblinAt(13, 7), revealed: CLEAR });
    await carry('gm', GOBLIN, [9, 7], [5, 3]);
    for (const member of table.members()) {
      expect(await member.toldOf(GOBLIN, 2)).toEqual(['appeared 5,3', 'moved 5,3']);
      expect(member.heardOf('GM notes')).toBe(false);
    }
    await drop('gm', GOBLIN, 12, 7, 1);
    for (const member of table.members()) expect(member.storyOf(GOBLIN)).toEqual(['appeared 5,3', 'moved 5,3', 'gone']);
  });

  it('by its controller is followed by the others only where the fog is off', async () => {
    await table.set({ tokens: scoutAt(12, 3), revealed: CLEAR });
    await carry('player', SCOUT, [11, 3], [6, 3]);
    expect(await table.gm.toldOf(SCOUT, 3)).toEqual(['start', 'moved 11,3', 'moved 6,3']);
    await allTold(others(), SCOUT, 2);
    expect(stories(others(), SCOUT)).toEqual(each(others(), ['appeared 6,3', 'moved 6,3']));
    await drop('player', SCOUT, 6, 3, { player: 1, other: 2, spectator: 2 });
    for (const member of others()) expect(member.holds(SCOUT)).toBe(true);
  });

  it('and refused where it is dropped goes back under the fog', async () => {
    await table.set({ tokens: scoutAt(12, 3), revealed: CLEAR });
    await carry('player', SCOUT, [6, 3]);
    await drop('player', SCOUT, 99, 3, { player: 2, other: 1, spectator: 1 });
    expect(table.player.storyOf(SCOUT)).toEqual(['moved 12,3']);
    for (const member of others()) {
      expect(member.storyOf(SCOUT)).toEqual(['appeared 6,3', 'moved 6,3', 'gone']);
      expect(JSON.stringify(member.events())).not.toContain('"x":12');
    }
  });

  it('and let go by a page that closes goes back under the fog', async () => {
    await table.set({ tokens: scoutAt(12, 3), revealed: CLEAR });
    const second = await table.connect('player');
    for (const [event, body] of [['token.move.start', {}], ['token.move', { x: 6, y: 3 }]] as const) {
      second.client.emit(event, { mapId: table.mapId, tokenId: SCOUT, ...body });
      await pause(80);
    }
    await allTold(others(), SCOUT, 2);
    second.client.disconnect();
    await Promise.all([allTold(others(), SCOUT, 3), soon(() => table.player.storyOf(SCOUT).at(-1) === 'moved 12,3')]);
    expect(stories(others(), SCOUT)).toEqual(each(others(), ['appeared 6,3', 'moved 6,3', 'gone']));
    expect(table.player.storyOf(SCOUT).at(-1)).toBe('moved 12,3');
  });
});

describe('a token a drag took from their pages', () => {
  /** Carry the goblin from the clear into the fog, which every player is told of at the frame. */
  async function carriedIn(): Promise<void> {
    await table.set({ tokens: goblinAt(3, 3), revealed: CLEAR });
    await carry('gm', GOBLIN, [4, 3], [9, 7]);
    for (const member of table.members()) {
      expect(await member.toldOf(GOBLIN, 3)).toEqual(['start', 'moved 4,3', 'gone']);
      member.clear();
    }
  }

  it('is not said to have gone again when it is put down there', async () => {
    await carriedIn();
    await drop('gm', GOBLIN, 9, 7);
    expect(table.gm.storyOf(GOBLIN).at(-1)).toBe('moved 9,7');
    for (const member of table.members()) expect(member.events()).toEqual([]);
  });

  it('nor when the frames go on for longer than who they go to is kept', async () => {
    await carriedIn();
    await pause(1050);
    await carryOn('gm', GOBLIN, [10, 7]);
    await drop('gm', GOBLIN, 10, 7);
    for (const member of table.members()) expect(member.events()).toEqual([]);
  });

  it.each<[string, () => Promise<unknown>]>([
    ['their page has read the map again', () => table.fetched()],
    ['their page has asked for the fog again', async () => {
      await table.told(() => {
        for (const { client } of table.members()) client.emit('fog:request_state', { mapId: table.mapId });
      }, { gm: 0, player: 2, other: 2, spectator: 2 });
      for (const member of table.members()) expect(member.storyOf(GOBLIN)).toEqual(['appeared 3,3']);
    }],
    ['the map was sent to them again', async () => {
      await table.told(() => table.rest.gm.put(`/api/campaigns/${table.campaignId}/maps/${table.mapId}`).send({ name: 'Renamed' }).expect(200), 1);
      for (const member of table.members()) expect(member.events('map.changed')).toHaveLength(1);
    }],
    ['the fog was changed', async () => {
      await fog('hide', [square(4, 3)], 1);
      await fog('reveal', [square(4, 3)], 1);
    }],
    ['a second page of the GM’s carried it through the clear', async () => {
      const second = await table.connect('gm');
      for (const [event, body] of [['token.move.start', {}], ['token.move', { x: 4, y: 4 }], ['token.move', { x: 5, y: 3 }]] as const) {
        second.client.emit(event, { mapId: table.mapId, tokenId: GOBLIN, ...body });
        await pause(80);
      }
      for (const member of table.members()) {
        await member.toldOf(GOBLIN, 3);
        expect(member.holds(GOBLIN)).toBe(true);
      }
    }],
  ])('is said to have gone once more where %s since', async (_what, since) => {
    await carriedIn();
    await since();
    await drop('gm', GOBLIN, 9, 7, 1);
    for (const member of table.members()) expect(member.storyOf(GOBLIN).at(-1)).toBe('gone');
  });

  it('and brought back is said to have gone when the next drag puts it down there', async () => {
    await carriedIn();
    await drop('gm', GOBLIN, 5, 3, 2);
    for (const member of table.members()) {
      expect(member.storyOf(GOBLIN)).toEqual(['moved 5,3', 'appeared 5,3']);
      member.clear();
    }
    await drop('gm', GOBLIN, 9, 7, 1);
    for (const member of table.members()) expect(member.storyOf(GOBLIN)).toEqual(['gone']);
  });
});

describe('a token carried while the fog changes', () => {
  it('goes at the next frame once the square it is over is covered', async () => {
    await table.set({ tokens: goblinAt(3, 3), revealed: CLEAR });
    await carry('gm', GOBLIN, [5, 3]);
    await fog('hide', [square(5, 3)], 1);
    for (const member of table.members()) member.clear();
    await carryOn('gm', GOBLIN, [5, 3]);
    for (const member of table.members()) expect(await member.toldOf(GOBLIN, 1)).toEqual(['gone']);
    await carryOn('gm', GOBLIN, [6, 3]);
    await allTold(table.members(), GOBLIN, 3);
    for (const member of table.members()) expect(member.holds(GOBLIN)).toBe(true);
    await drop('gm', GOBLIN, 5, 3, 1);
    for (const member of table.members()) expect(member.holds(GOBLIN)).toBe(false);
  });

  it('stays on their pages when the square it came from is covered', async () => {
    await table.set({ tokens: goblinAt(3, 3), revealed: CLEAR });
    await carry('gm', GOBLIN, [5, 3]);
    await fog('hide', [square(3, 3)], 2);
    await carryOn('gm', GOBLIN, [6, 3]);
    await soon(() => table.members().every((member) => member.storyOf(GOBLIN).at(-1) === 'moved 6,3'));
    for (const member of table.members()) {
      expect(member.holds(GOBLIN, true)).toBe(true);
      expect(member.storyOf(GOBLIN).at(-1)).toBe('moved 6,3');
    }
    await drop('gm', GOBLIN, 6, 3, 2);
    for (const member of table.members()) expect(member.holds(GOBLIN, true)).toBe(true);
  });

  it('is taken back when the square it came from is uncovered and it is carried on under the fog', async () => {
    await table.set({ tokens: goblinAt(13, 7), revealed: CLEAR });
    await carry('gm', GOBLIN, [12, 7]);
    await fog('reveal', [square(13, 7)], 2);
    for (const member of table.members()) expect(member.storyOf(GOBLIN)).toEqual(['appeared 13,7']);
    await carryOn('gm', GOBLIN, [11, 7]);
    for (const member of table.members()) expect(await member.toldOf(GOBLIN, 2)).toEqual(['appeared 13,7', 'gone']);
  });
});

describe('a token carried when who sees it cannot be read once', () => {
  /** Shown to them by a frame, and the next one, taken under the fog, is lost to a failed read. */
  async function carriedWithALostFrame(from: Listener = table.gm): Promise<void> {
    await table.set({ tokens: goblinAt(13, 7), revealed: CLEAR });
    const send = (event: string, body: Record<string, unknown>) => from.client.emit(event, { mapId: table.mapId, tokenId: GOBLIN, ...body });
    send('token.move.start', {});
    await pause(80);
    send('token.move', { x: 5, y: 3 });
    await pause(80);
    for (const member of table.members()) expect(await member.toldOf(GOBLIN, 2)).toEqual(['appeared 5,3', 'moved 5,3']);
    await fog('reveal', [square(9, 9)], 1);
    const failing = failReadsOfTellings(1);
    send('token.move', { x: 13, y: 6 });
    await pause(80);
    await soon(() => failing.calls > 0);
    expect(failing.calls).toBe(1);
    failing.mend();
    for (const member of table.members()) member.clear();
  }

  it('goes from their pages at the next frame', async () => {
    await carriedWithALostFrame();
    await carryOn('gm', GOBLIN, [14, 7]);
    for (const member of table.members()) expect(await member.toldOf(GOBLIN, 1)).toEqual(['gone']);
  });

  it('goes from them when it is put down there', async () => {
    await carriedWithALostFrame();
    await drop('gm', GOBLIN, 14, 7, 1);
    expect(stories(table.members(), GOBLIN)).toEqual(each(table.members(), ['gone']));
  });

  it('goes from them when the page that carries it closes', async () => {
    const second = await table.connect('gm');
    await carriedWithALostFrame(second);
    second.client.disconnect();
    await allTold(table.members(), GOBLIN, 1);
    expect(stories(table.members(), GOBLIN)).toEqual(each(table.members(), ['gone']));
  });

  it('is told by the map alone where the first read failed', async () => {
    await table.set({ tokens: goblinAt(13, 7), revealed: CLEAR });
    const failing = failReadsOfTellings(1);
    say('gm', 'token.move.start', { tokenId: GOBLIN });
    await pause(80);
    await soon(() => failing.calls > 0);
    expect(failing.calls).toBe(1);
    failing.mend();
    await drop('gm', GOBLIN, 14, 7);
    expect(stories(table.members(), GOBLIN)).toEqual(each(table.members(), []));
    await drop('gm', GOBLIN, 5, 3, 2);
    expect(stories(table.members(), GOBLIN)).toEqual(each(table.members(), ['moved 5,3', 'appeared 5,3']));
  });
});

describe('a token carried while what players see keeps changing', () => {
  afterEach(() => { jest.restoreAllMocks(); });

  it('is followed by the GM’s other pages, and by players once it stops', async () => {
    await table.set({ tokens: goblinAt(3, 3), revealed: CLEAR });
    const second = await table.connect('gm');
    // Who sees it takes longer to work out than the next change takes to come.
    const decided = whenPagesAreRead(async (read) => { await pause(60); return read(); });
    const changing = setInterval(() => noteSightChange(table.mapId), 15);
    try {
      await carry('gm', GOBLIN, [4, 3], [5, 3]);
      for (let i = 0; i < 10; i += 1) await carryOn('gm', GOBLIN, [4 + (i % 2), 3]);
    } finally {
      clearInterval(changing);
    }
    const followed = () => second.storyOf(GOBLIN).filter((told) => told.startsWith('moved')).length;
    await soon(() => followed() > 1);
    expect(followed()).toBeGreaterThan(1);
    for (const member of table.members()) expect(member.storyOf(GOBLIN)).toEqual([]);
    // Not worked out again back to back: a few times, a wait, and a few more.
    // About seven in this second, and more on a slow machine; back to back would be seventeen.
    expect(decided.calls).toBeLessThan(15);
    await pause(350);
    await carryOn('gm', GOBLIN, [6, 3]);
    await soon(() => table.members().every((member) => member.storyOf(GOBLIN).at(-1) === 'moved 6,3'));
    for (const member of table.members()) expect(member.storyOf(GOBLIN).at(-1)).toBe('moved 6,3');
    second.client.disconnect();
  });
});

describe('a token carried while who sees it is asked and never answered', () => {
  afterEach(() => { jest.restoreAllMocks(); });
  const never = () => new Promise<never>(() => { /* a connection that hangs */ });

  it('is followed again once that has taken too long', async () => {
    jest.replaceProperty(DRAG_LIMITS, 'decideMs', 300);
    await table.set({ tokens: goblinAt(3, 3), revealed: CLEAR });
    const second = await table.connect('gm');
    const asked = whenPagesAreRead(never, 1);
    await carry('gm', GOBLIN, [4, 3]);
    await soon(() => asked.calls > 0);
    expect(asked.calls).toBe(1);
    expect(second.storyOf(GOBLIN)).toEqual([]);
    await pause(400);
    await carryOn('gm', GOBLIN, [5, 3], [6, 3]);
    expect(await second.toldOf(GOBLIN, 2)).toEqual(['moved 5,3', 'moved 6,3']);
    for (const member of table.members()) expect(await member.toldOf(GOBLIN, 2)).toEqual(['moved 5,3', 'moved 6,3']);
    second.client.disconnect();
  });

  it('is put down, and told, all the same', async () => {
    jest.replaceProperty(DRAG_LIMITS, 'decideMs', 300);
    await table.set({ tokens: goblinAt(3, 3), revealed: CLEAR });
    whenPagesAreRead(never, 1);
    await carry('gm', GOBLIN, [4, 3]);
    await drop('gm', GOBLIN, 13, 7, 1);
    for (const member of table.members()) expect((await member.toldOf(GOBLIN, 1)).at(-1)).toBe('gone');
    expect((await table.stored(GOBLIN))?.position).toEqual({ x: 13, y: 7 });
  });
});

describe('a move told while the fog is covered', () => {
  /** Cover the whole map once the next move has read what it is told from, and before anyone is. */
  const coverMeanwhile = () => whenPagesAreRead(async (read) => {
    const answer = await read();
    table.gm.client.emit('fog:operation', { mapId: table.mapId, operation: { op: 'hide_all' } });
    // Long enough for it to be saved, where nothing holds it back, and for a
    // frame sent behind the move to be waiting for this answer.
    await pause(200);
    return answer;
  }, 1);
  afterEach(() => { jest.restoreAllMocks(); });

  it('leaves no player holding the token that was put down', async () => {
    await table.set({ tokens: goblinAt(13, 7), revealed: CLEAR });
    coverMeanwhile();
    // The move and the token, then the fog and word that it has gone.
    await drop('gm', GOBLIN, 4, 3, { gm: 2, player: 4, other: 4, spectator: 4 });
    for (const member of table.members()) expect(member.holds(GOBLIN)).toBe(false);
    expect(table.gm.storyOf(GOBLIN)).toEqual(['moved 4,3']);
  });

  it('or the one that is carried', async () => {
    await table.set({ tokens: goblinAt(13, 7), revealed: CLEAR });
    coverMeanwhile();
    // The GM is told of the fog, and of no frame of theirs.
    await table.told(async () => {
      say('gm', 'token.move.start', { tokenId: GOBLIN });
      await carryOn('gm', GOBLIN, [4, 3]);
    });
    for (const member of table.members()) expect(member.storyOf(GOBLIN)).toEqual([]);
  });

  it('or the one that is put back', async () => {
    await table.set({ tokens: scoutAt(4, 3), revealed: CLEAR });
    await carry('player', SCOUT, [5, 3]);
    coverMeanwhile();
    await drop('player', SCOUT, 99, 3, { gm: 2, player: 3, other: 3, spectator: 3 });
    for (const member of others()) expect(member.holds(SCOUT, true)).toBe(false);
    expect(table.player.storyOf(SCOUT)).toEqual(['moved 4,3']);
  });
});

describe('a frame on its way while the GM changes the token', () => {
  const path = () => `/api/campaigns/${table.campaignId}/maps/${table.mapId}/tokens`;
  const put = (body: Record<string, unknown>) => async () => { await table.rest.gm.put(`${path()}/${GOBLIN}`).send(body).expect(200); };
  /** Who the drag goes to is read, the GM makes this change, and only then is a frame sent by what was read. */
  const changedMeanwhile = (change: () => Promise<unknown> | unknown) => {
    let done = () => { /* set below */ };
    const over = new Promise<void>((resolve) => { done = resolve; });
    whenPagesAreRead(async (read) => {
      const answer = await read();
      await change();
      // Everyone has been told of it.
      await atAStandstill();
      done();
      return answer;
    }, 1);
    return over;
  };
  async function carryPast(change: () => Promise<unknown> | unknown, from: [number, number], to: [number, number], sent: Sent = {}): Promise<void> {
    await table.set({ tokens: goblinAt(...from), revealed: CLEAR });
    jest.restoreAllMocks();
    const changed = changedMeanwhile(change);
    // The GM is told of the change, and of no frame of theirs.
    await table.told(async () => {
      say('gm', 'token.move.start', { tokenId: GOBLIN });
      await carryOn('gm', GOBLIN, to);
      await changed;
    }, sent);
  }
  afterEach(() => { jest.restoreAllMocks(); });

  it.each<[string, () => Promise<unknown> | unknown]>([
    ['hides it with the toggle', async () => {
      say('gm', 'spirit_layer.token.toggle', { tokenId: GOBLIN, visible: false });
      await table.gm.came(1, 'spirit_layer.token.toggled');
    }],
    ['hides it with an edit', put({ visible: false })],
    ['puts it on the spirit plane', put({ layer: 'spirit' })],
    ['deletes it', () => table.rest.gm.delete(`${path()}/${GOBLIN}`).expect(200)],
    ['sends it to another map', async () => {
      const { id } = await table.anotherMap();
      await table.rest.gm.post(`${path()}/move`).send({ tokenIds: [GOBLIN], targetMapId: id }).expect(200);
    }],
  ])('says nothing of where it is carried once the GM %s', async (_what, change) => {
    await carryPast(change, [3, 3], [5, 3], 1);
    for (const member of table.members()) expect(member.storyOf(GOBLIN)).toEqual(['map without']);
    await carryPast(change, [13, 7], [5, 3]);
    for (const member of table.members()) expect(member.storyOf(GOBLIN)).toEqual([]);
  });

  it('says nothing of a spirit once the GM hides the spirit plane', async () => {
    await table.set({ tokens: goblinAt(3, 3, { layer: 'spirit' }), revealed: CLEAR });
    // The switch, the map and the notice in the chat.
    await table.told(() => say('gm', 'spirit_layer.toggle', { visible: true }), 3);
    await carry('gm', GOBLIN, [4, 3]);
    await table.player.toldOf(GOBLIN, 2);
    expect(table.player.storyOf(GOBLIN)).toEqual(['map', 'start', 'moved 4,3']);
    await table.told(() => say('gm', 'spirit_layer.toggle', { visible: false }), 3);
    for (const member of table.members()) member.clear();
    await carryOn('gm', GOBLIN, [5, 3]);
    await table.settled();
    for (const member of table.members()) expect(member.storyOf(GOBLIN)).toEqual([]);
  });

  it('gives it as it is now, without the name the GM has covered', async () => {
    await carryPast(put({ obscured: true }), [13, 7], [5, 3], 2);
    // The pick-up is told at the same time, to those who have the token by then.
    const story = (member: Listener) => member.storyOf(GOBLIN).filter((told) => told !== 'start');
    await soon(() => table.members().every((member) => story(member).length >= 2));
    for (const member of table.members()) {
      expect(story(member)).toEqual(['appeared 5,3', 'moved 5,3']);
      expect(member.heardOf('Name of goblin')).toBe(false);
    }
  });
});

it('a map with no fog tells every player of every move, as before', async () => {
  await table.set({ tokens: goblinAt(13, 7), fogEnabled: false });
  await drop('gm', GOBLIN, 14, 2, 1);
  for (const member of table.members()) expect(member.storyOf(GOBLIN)).toEqual(['moved 14,2']);
});
