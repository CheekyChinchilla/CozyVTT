/**
 * What a handler run after a wait asks again (oneAfterAnother, withSheetInHand)
 * is what its route's guards asked as the request came. The two are written
 * beside each other, so nothing else would notice one of them changing alone.
 * A route that waits another way is found in the source, and asks as well.
 */

import { mountedRoutes, routeKey, type MountedRoute } from './helpers/routeInventory';
import { createTestApp } from './helpers/test-app';
import { routesCalling, waitingReads } from './helpers/waitingReads';
import { requireAdmin, requireAuth } from '../middleware/auth';
import type { Standing } from '../middleware/stillAllowed';
import { requireCampaignMember, requireGM } from '../middleware/rbac';

const guards = new Map<unknown, Standing>([
  [requireAuth, 'signedIn'], [requireCampaignMember, 'member'], [requireGM, 'gm'], [requireAdmin, 'admin'],
]);

/** What a route's handler says its guards ask, where it is run after a wait. */
const saidOf = ({ handlers }: MountedRoute): unknown => handlers.flatMap((handler) => (typeof handler === 'function' && 'standing' in handler ? [handler.standing] : []))[0];
/** What the last of its guards asks, which is the most any of them does. */
const askedOf = ({ handlers }: MountedRoute): Standing | undefined => handlers.flatMap((handler) => guards.get(handler) ?? []).at(-1);

const waiting = mountedRoutes(createTestApp()).filter((route) => saidOf(route) !== undefined);

it('finds the routes whose handler is run after a wait', () => {
  expect(waiting.length).toBeGreaterThan(15);
  expect(new Set(waiting.map(saidOf))).toEqual(new Set<Standing>(['signedIn', 'member', 'gm', 'admin']));
});

it.each(waiting.map((route): [string, MountedRoute] => [routeKey(route), route]))('%s asks again what its guards asked', (_name, route) => {
  expect(saidOf(route)).toBe(askedOf(route));
});

const asking = new Set(routesCalling(['middleware/stillAllowed.ts refusalNow']).map((route) => JSON.stringify(route)));

it.each([
  ['reads after a wait', waitingReads()],
  ['goes through what the whole server has', routesCalling(['services/assetUsage.ts findUsesOfEach', 'utils/rowsAtOnce.ts sheetsOnSystem'])],
])('has each route that %s ask again who sent the request', (_what, found) => {
  expect(found).not.toHaveLength(0);
  expect(found.filter((route) => !asking.has(JSON.stringify(route)))).toEqual([]);
});
