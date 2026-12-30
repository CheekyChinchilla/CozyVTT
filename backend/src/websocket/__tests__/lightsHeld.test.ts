/**
 * What a player's page is told of a map's lights, from what its connection
 * was last sent of them (lightsHeld.ts).
 */

import { forgetLights, lightsHeldBy, noteLights, tellLights } from '../lightsHeld';
import type { LightSource } from '../../types/walls';

const MAP = 'map-a';
const light = (id: string, over: Partial<LightSource> = {}): LightSource => ({ id, x: 100, y: 100, brightRadius: 2, dimRadius: 4, color: '#ffcc66', enabled: true, ...over });
const [LAMP, TORCH, FIRE] = [light('lamp'), light('torch', { x: 300 }), light('fire', { x: 500 })];

function pageOf(role: 'PLAYER' | 'SPECTATOR' | 'GM' = 'PLAYER') {
  const heard: Array<[string, unknown]> = [];
  return { id: 'page', role, connected: true, heard, emit: (event: string, data: unknown) => heard.push([event, data]) };
}

/** What a page that holds `had` hears when it is told it now has `has`. */
function told(had: LightSource[], has: LightSource[], extra?: Record<string, unknown>) {
  const page = pageOf();
  noteLights(page, MAP, had);
  const changed = tellLights(page, MAP, has, { extra });
  expect(changed).toBe(page.heard.length > 0);
  return page.heard;
}

describe('a page told of its lights', () => {
  it('hears nothing where it has them all as they are, in whatever order', () => {
    expect(told([LAMP, TORCH], [LAMP, TORCH])).toEqual([]);
    expect(told([LAMP, TORCH], [{ ...TORCH }, { ...LAMP }])).toEqual([]);
    expect(told([], [])).toEqual([]);
  });

  it('hears of the one light that came, changed or went', () => {
    expect(told([LAMP], [TORCH, LAMP])).toEqual([['light:added', { mapId: MAP, light: TORCH }]]);
    const brighter = { ...LAMP, brightRadius: 3 };
    expect(told([LAMP, TORCH], [brighter, TORCH])).toEqual([['light:updated', { mapId: MAP, light: brighter }]]);
    expect(told([LAMP, TORCH], [TORCH])).toEqual([['light:removed', { mapId: MAP, lightId: LAMP.id }]]);
  });

  it('is sent its whole list where more than one differs', () => {
    expect(told([LAMP, TORCH], [FIRE])).toEqual([['lights:replaced', { mapId: MAP, lights: [FIRE] }]]);
    expect(told([LAMP], [TORCH])).toEqual([['lights:replaced', { mapId: MAP, lights: [TORCH] }]]);
  });

  it('is sent its whole list where two lights share an id', () => {
    const twin = light('lamp', { x: 900 });
    expect(told([LAMP, twin], [LAMP, twin])).toEqual([]);
    expect(told([LAMP, twin], [LAMP])).toEqual([['lights:replaced', { mapId: MAP, lights: [LAMP] }]]);
  });

  it('has the operation id on what it hears', () => {
    expect(told([], [LAMP], { opId: 'op' })).toEqual([['light:added', { mapId: MAP, light: LAMP, opId: 'op' }]]);
    expect(told([], [LAMP, TORCH], { opId: 'op' })).toEqual([['lights:replaced', { mapId: MAP, lights: [LAMP, TORCH], opId: 'op' }]]);
  });

  it('goes by what it is taken to have where nothing was sent it, and is sent the whole list where that is not known', () => {
    const page = pageOf();
    expect(tellLights(page, MAP, [LAMP], { had: () => [LAMP] })).toBe(false);
    expect(page.heard).toEqual([]);
    const other = pageOf();
    expect(tellLights(other, MAP, [LAMP])).toBe(true);
    expect(other.heard).toEqual([['lights:replaced', { mapId: MAP, lights: [LAMP] }]]);
    // What it was sent counts, whatever it is taken to have.
    expect(tellLights(other, MAP, [LAMP], { had: () => [] })).toBe(false);
    expect(other.heard).toHaveLength(1);
  });
});

describe('what is kept of a page', () => {
  it('is its last list, of one map', () => {
    const page = pageOf();
    expect(lightsHeldBy(page, MAP)).toBeUndefined();
    noteLights(page, MAP, [LAMP]);
    tellLights(page, MAP, [LAMP, TORCH]);
    expect(lightsHeldBy(page, MAP)).toEqual([LAMP, TORCH]);
    noteLights(page, 'map-b', [FIRE]);
    expect(lightsHeldBy(page, MAP)).toBeUndefined();
    expect(lightsHeldBy(page, 'map-b')).toEqual([FIRE]);
  });

  it('is nothing in another role, for the GM, once its connection has closed, or once forgotten', () => {
    const page = pageOf('SPECTATOR');
    noteLights(page, MAP, [LAMP]);
    page.role = 'PLAYER';
    expect(lightsHeldBy(page, MAP)).toBeUndefined();

    const gm = pageOf('GM');
    noteLights(gm, MAP, [LAMP]);
    expect(lightsHeldBy(gm, MAP)).toBeUndefined();

    const closed = pageOf();
    noteLights(closed, MAP, [LAMP]);
    closed.connected = false;
    noteLights(closed, MAP, [LAMP, TORCH]);
    expect(lightsHeldBy(closed, MAP)).toBeUndefined();

    const left = pageOf();
    noteLights(left, MAP, [LAMP]);
    forgetLights(left);
    expect(lightsHeldBy(left, MAP)).toBeUndefined();
  });
});
