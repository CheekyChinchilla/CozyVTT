/**
 * The moment between a change of a lit map's walls or lights and the map
 * being sent again for it. The map goes out within that moment of the first
 * change, whatever comes after it, and until it has gone a player is not told
 * of the going of a token that change let them see and nobody has sent them.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { foggedTable, square, token, type FoggedTable } from '../../__tests__/helpers/foggedTable';
import * as background from '../../utils/backgroundWork';

jest.setTimeout(30000);

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('sight-window'); });
afterAll(async () => { await table?.close(); });

const GOBLIN = 'goblin';
const SCOUT = 'scout';
/** A door from top to bottom of the map, between columns 9 and 10. */
const DOOR = { id: '22222222-2222-4222-8222-222222222222', x1: 500, y1: 0, x2: 500, y2: 500, type: 'door-closed' };

/** The player's scout on the left of the door and a goblin at (x, 3), with fog over all but the squares they stand on where `fogged`. */
const start = (fogged: boolean, x = 13, door = DOOR) => table.set({
  lightingEnabled: true, globalIllumination: true, wallSegments: [door], fogEnabled: fogged, revealed: [square(3, 3), square(x, 3)],
  tokens: [token(SCOUT, 3, 3, { controlledBy: table.ids.player }), token(GOBLIN, x, 3)],
});
const say = (who: 'gm' | 'player', event: string, body: Record<string, unknown>) => table[who].client.emit(event, { mapId: table.mapId, ...body });
const turnDoor = (who: 'gm' | 'player', type: 'door-open' | 'door-closed') => say(who, 'wall:update', { segment: { ...DOOR, type } });
const hide = (x: number, y: number) => say('gm', 'fog:operation', { operation: { op: 'hide', cells: [square(x, y)] } });
const pause = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
/** Until the player has been told of the door: its change is saved, and the map not sent for it yet. */
const doorTold = async () => {
  for (let waited = 0; waited < 100 && table.player.events('wall:updated').length === 0; waited += 5) await pause(5);
  expect(table.player.events('wall:updated')).toHaveLength(1);
  expect(table.player.events('map.changed')).toEqual([]);
};

describe('a token a door has just opened onto', () => {
  /** The wait before the map is sent again, made long enough that a slow machine has the next change in before it ends. */
  const LONGER = 800;
  beforeEach(() => {
    const after = background.inBackgroundAfter;
    jest.spyOn(background, 'inBackgroundAfter').mockImplementation((what, ms, work) => after(what, what.startsWith('sight re-sent') ? LONGER : ms, work));
  });
  afterEach(() => { jest.restoreAllMocks(); });
  const mapSent = async () => {
    await pause(LONGER);
    await table.settled();
  };

  it('and the fog then covers is not named to a player who was never sent it', async () => {
    await start(true);
    turnDoor('gm', 'door-open');
    await doorTold();
    hide(13, 3);
    await mapSent();
    expect(table.player.storyOf(GOBLIN)).toEqual(['map without']);
    expect(table.player.heardOf(GOBLIN)).toBe(false);
  });

  it('and the GM then puts down out of their sight is not either', async () => {
    // A second wall, behind which nothing is seen though the door is open.
    await start(false);
    const { id, ...wall } = DOOR;
    await table.set({
      lightingEnabled: true, globalIllumination: true, fogEnabled: false, wallSegments: [DOOR, { ...wall, id: `${id.slice(0, -1)}3`, x1: 800, x2: 800, type: 'wall' }],
      tokens: [token(SCOUT, 3, 3, { controlledBy: table.ids.player }), token(GOBLIN, 13, 3)],
    });
    turnDoor('gm', 'door-open');
    await doorTold();
    say('gm', 'token.move.end', { tokenId: GOBLIN, x: 18, y: 3 });
    await mapSent();
    expect(table.player.storyOf(GOBLIN)).toEqual(['map without']);
    expect(table.player.heardOf(GOBLIN)).toBe(false);
  });

  it('and their own token then turns away from is not either', async () => {
    const corner = { id: '33333333-3333-4333-8333-333333333333', x1: 250, y1: 250, x2: 250, y2: 500, type: 'wall' };
    await table.set({
      lightingEnabled: true, globalIllumination: true, fogEnabled: false, wallSegments: [DOOR, corner, { ...corner, id: '44444444-4444-4444-8444-444444444444', x1: 0, y1: 250, x2: 250, y2: 250 }],
      tokens: [token(SCOUT, 6, 3, { controlledBy: table.ids.player }), token(GOBLIN, 13, 3)],
    });
    turnDoor('gm', 'door-open');
    await doorTold();
    say('gm', 'token.move.end', { tokenId: SCOUT, x: 2, y: 2 });
    await mapSent();
    expect(table.player.storyOf(SCOUT)[0]).toBe('moved 2,2');
    expect(table.player.heardOf(GOBLIN)).toBe(false);
  });

  it.each<[string, () => void]>([
    ['covers', () => hide(5, 3)],
    ['puts down behind the door', () => say('gm', 'token.move.end', { tokenId: GOBLIN, x: 13, y: 3 })],
  ])('leaves the page of a player who had another the GM %s as a door closes, with the map', async (_what, change) => {
    await start(true, 5, { ...DOOR, type: 'door-open' });
    turnDoor('gm', 'door-closed');
    await doorTold();
    change();
    await mapSent();
    expect(table.player.holds(GOBLIN, true)).toBe(false);
  });
});

it('a player who keeps opening and closing a door does not keep the map from being sent', async () => {
  await start(false);
  const sent = () => table.other.events('map.changed').length + table.player.events('map.changed').length;
  // Nine changes 60 ms apart: each inside the wait the one before it began.
  for (let turn = 0; turn < 9; turn += 1) {
    turnDoor('player', turn % 2 === 0 ? 'door-open' : 'door-closed');
    await pause(60);
  }
  expect(table.player.events('error')).toEqual([]);
  expect(table.player.events('wall:updated').length).toBeGreaterThan(4);
  expect(sent()).toBeGreaterThanOrEqual(2);
  await table.settled();
  // The last one is the map with the door as it was left: open.
  expect(table.player.holds(GOBLIN)).toBe(true);
});
