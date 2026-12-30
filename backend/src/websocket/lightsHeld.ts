// ============================================
// The lights each player's page has
//
// Which of a map's lights a player is sent turns on more than the lights, so
// one list may stay as it is while the map changes, and another change with
// no light touched. What each connection was last sent is kept, and a page is
// told only of a difference: an event that changes nothing it has would tell
// it that the GM had changed something it is not sent.
// ============================================

import type { LightSource } from '../types/walls';
import { lightsSentTo, sameLight } from '../utils/spirit-layer';
import { emitNewestState } from './outgoingQueue';
import { oncePerMemberInSteps, type ForEachMember } from './utils';

/** The lights each member is sent of a map as it was read, or as it would be with other `lights`. `seesSpirits` is whether a member sees the spirit plane (planesOn). */
export function lightsOf(
  map: Parameters<typeof lightsSentTo>[0], seesSpirits: (userId: string | undefined) => boolean, lights: unknown = map.lights
): ForEachMember<LightSource[]> {
  return oncePerMemberInSteps((role, userId) => lightsSentTo({ ...map, lights }, role, seesSpirits(userId), userId));
}

/** A page's live connection, as much of it as this needs. */
export interface LightsPage {
  id: string;
  role?: string;
  connected: boolean;
  emit(event: string, data: unknown): unknown;
}

/**
 * What each connection was last sent of a map's lights, and the role it had
 * then. `told` is what it was last sent of them in the map's turn, undefined
 * where that was nothing: an answer to its own request (answerLights) may be
 * ahead of a change saved and not told yet. One map each, and at most as many
 * lights as a map holds, twice. The GM's have every light and are told of
 * every change, so nothing is kept of them. Let go when the connection closes
 * (forgetLights).
 */
interface Held { mapId: string; role: string | undefined; lights: readonly LightSource[]; told: readonly LightSource[] | undefined }
const held = new WeakMap<LightsPage, Held>();

function heldOf(page: LightsPage, mapId: string): Held | undefined {
  const last = held.get(page);
  return last && last.mapId === mapId && last.role === page.role ? last : undefined;
}

/** The lights of a map a page was last sent, or undefined where that is not known: none yet, another map's since, or those of another role. */
export function lightsHeldBy(page: LightsPage, mapId: string): readonly LightSource[] | undefined {
  return heldOf(page, mapId)?.lights;
}

/**
 * The lights of a map a page was last told of in the map's turn, or undefined
 * as lightsHeldBy. Whether a change made others of them is asked by these: the
 * page's own request may have been answered with the lights as the change left
 * them, and it is still to be sent the tokens that shows it.
 */
export function lightsToldTo(page: LightsPage, mapId: string): readonly LightSource[] | undefined {
  return heldOf(page, mapId)?.told;
}

export function forgetLights(page: LightsPage): void {
  held.delete(page);
}

/** A page has been sent these in the map's turn. */
export function noteLights(page: LightsPage, mapId: string, lights: readonly LightSource[]): void {
  hold(page, mapId, lights, lights);
}

function hold(page: LightsPage, mapId: string, lights: readonly LightSource[], told: readonly LightSource[] | undefined): void {
  if (page.role === 'GM' || !page.connected) forgetLights(page);
  else held.set(page, { mapId, role: page.role, lights, told });
}

/** Answer a page that asks for a map's lights, outside the map's turn: with the whole list, whatever it was sent before. */
export function answerLights(page: LightsPage, mapId: string, lights: readonly LightSource[]): void {
  hold(page, mapId, lights, lightsToldTo(page, mapId));
  emitNewestState(page, 'lights:replaced', { mapId, lights }, mapId);
}

/** Whether every light of a list has an id of its own. */
const eachItsOwn = (lights: readonly LightSource[]) => new Set(lights.map((l) => l.id)).size === lights.length;

/** Which lights of `before` are gone in `has`, and which of `has` are not as they were, by their ids. */
function changedLights(before: readonly LightSource[], has: readonly LightSource[]): { gone: LightSource[]; other: LightSource[]; wasThere: (id: string) => boolean } {
  const old = new Map(before.map((l) => [l.id, l]));
  const now = new Set(has.map((l) => l.id));
  return {
    gone: before.filter((l) => !now.has(l.id)),
    other: has.filter((l) => { const was = old.get(l.id); return !was || !sameLight(was, l); }),
    wasThere: (id) => old.has(id),
  };
}

/** Whether two lists of lights a page may hold are the same to it, in whatever order. */
export function sameLights(before: readonly LightSource[], has: readonly LightSource[]): boolean {
  if (before.length !== has.length) return false;
  if (!eachItsOwn(before) || !eachItsOwn(has)) return before.every((l, i) => sameLight(l, has[i]));
  return changedLights(before, has).other.length === 0;
}

/**
 * Tell a page, not the GM's, that the lights it has of a map are now `has`:
 * nothing where they are the ones it holds; the one light that came
 * (`light:added`), changed (`light:updated`) or went (`light:removed`); and
 * otherwise the whole list (`lights:replaced`). `had` works out what to take it
 * to hold where nothing was sent it yet; without that, or where it answers that
 * nobody can tell, it is sent the whole list. `extra` (an operation id) rides on
 * the event. Returns whether it was told anything.
 */
export function tellLights(
  page: LightsPage, mapId: string, has: readonly LightSource[], { had, extra }: { had?: () => readonly LightSource[] | undefined; extra?: Record<string, unknown> } = {}
): boolean {
  const before = lightsHeldBy(page, mapId) ?? had?.();
  noteLights(page, mapId, has);
  if (before && sameLights(before, has)) return false;
  if (before && eachItsOwn(before) && eachItsOwn(has)) {
    const { gone, other, wasThere } = changedLights(before, has);
    if (gone.length + other.length === 1) {
      const [light] = other;
      if (!light) page.emit('light:removed', { mapId, lightId: gone[0].id, ...extra });
      else if (wasThere(light.id)) page.emit('light:updated', { mapId, light, ...extra });
      else page.emit('light:added', { mapId, light, ...extra });
      return true;
    }
  }
  emitNewestState(page, 'lights:replaced', { mapId, lights: has, ...extra }, mapId);
  return true;
}
