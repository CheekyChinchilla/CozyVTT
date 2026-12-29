/**
 * The moment between a change of a lit map's walls or lights and the map
 * being sent again for it. The map goes out within that moment of the first
 * change, whatever comes after it, and until it has gone a player is not told
 * of the going of a token that change let them see and nobody has sent them.
 *
 * Requires PostgreSQL at DATABASE_URL.
 */

import { foggedTable, LATER_MS, sightSentLater, soon, square, token, type FoggedTable } from '../../__tests__/helpers/foggedTable';
import { mapsWithSightToTell } from '../sightChanges';

jest.setTimeout(30000);

let table: FoggedTable;
beforeAll(async () => { table = await foggedTable('sight-window'); });
afterEach(() => { jest.restoreAllMocks(); });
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
  await table.player.came(1, 'wall:updated');
  expect(table.player.events('wall:updated')).toHaveLength(1);
  expect(table.player.events('map.changed')).toEqual([]);
};

describe('a token a door has just opened onto', () => {
  beforeEach(sightSentLater);
  /** Until the GM has been told of the door and of what was done after it, and the player sent the map. */
  const mapSent = async () => {
    await Promise.all([table.gm.came(2), table.player.came(1, 'map.changed')]);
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
  sightSentLater();
  await start(false);
  const turned = () => table.player.events('wall:updated').length;
  const sent = () => [table.other, table.player].every((listener) => listener.events('map.changed').length > 0);
  // Turned well inside the wait the turn before it began, on a slow machine
  // too, until the map has come to both, and for a few waits at most.
  let turns = 0;
  const from = Date.now();
  while (!sent() && Date.now() - from < 4 * LATER_MS) {
    turns += 1;
    turnDoor('player', turns % 2 === 1 ? 'door-open' : 'door-closed');
    for (let waited = 0; waited < LATER_MS / 2 && turned() < turns; waited += 10) await pause(10);
    await pause(60);
  }
  expect(table.player.events('error')).toEqual([]);
  expect(turned()).toBeGreaterThan(4);
  expect(sent()).toBe(true);
  if (turns % 2 === 0) {
    turns += 1;
    turnDoor('player', 'door-open');
  }
  await soon(() => turned() >= turns);
  // The map sent for it, which waits as long as that one's does.
  await pause(LATER_MS);
  await soon(() => !mapsWithSightToTell().includes(table.mapId));
  await table.settled();
  // The last one is the map with the door as it was left: open.
  expect(table.player.holds(GOBLIN)).toBe(true);
});
