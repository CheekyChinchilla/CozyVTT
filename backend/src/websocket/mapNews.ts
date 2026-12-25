// ============================================
// What the pages are told of a map itself: which of its columns they draw it
// from, and the map as it is for one page that had not heard of a change.
// ============================================

import type { Map as MapRow, Prisma } from '@prisma/client';
import { filterMapData } from '../utils/spirit-layer';
import { scaleInStep } from '../utils/rules/mapGrid';
import type { AuthenticatedSocket } from './auth';
import { roleIn } from './mapAccess';
import { emitNewestState } from './outgoingQueue';
import { sendAsRead, tableOf } from './readAgain';

/**
 * The columns whose change by PUT /maps/:id sends every member the map on
 * screen again: what the canvas draws from the row itself (the picture and how
 * it lies under the grid, the size, the grid and its scale, the name and the
 * spirit layer), and Lighting
 * and Global Illumination, which decide which tokens each player is sent. The
 * flags alone would leave a player holding a token the server would no longer
 * send, or missing one it now would.
 */
export const MAP_FIELDS_THAT_RESEND_THE_MAP = [
  'name', 'imageUrl', 'baseLayerUrl', 'width', 'height', 'gridSize', 'imageCellSize', 'imageOffsetX', 'imageOffsetY',
  'gridType', 'distanceUnit', 'distancePerCell', 'feetPerSquare', 'diagonalRule', 'spiritLayerUrl',
  'lightingEnabled', 'globalIllumination',
] as const satisfies readonly (keyof MapRow)[];

/** The columns everyone is sent whose change does not send the map again, each with the reason. */
export const MAP_FIELDS_THAT_DO_NOT_RESEND_THE_MAP = {
  id: 'never changes',
  campaignId: 'never changes',
  createdAt: 'never changes',
  drawnBackground: 'set when a drawn map is made, and never changed',
  updatedAt: 'changes with every edit, and tells a member nothing the edit does not',
  fogEnabled: 'reaches every reader in map:settings:updated, and decides no token',
  explorationEnabled: 'reaches every reader in map:settings:updated, and decides no token',
} as const satisfies Partial<Record<keyof MapRow, string>>;

/** The columns above, and the four flags, as a read of the map's row asks for them. */
export const DRAWN_FROM_SELECT = Object.fromEntries(MAP_FIELDS_THAT_RESEND_THE_MAP.map((key) => [key, true])) as Record<(typeof MAP_FIELDS_THAT_RESEND_THE_MAP)[number], true>;
const FLAGS_SELECT = { lightingEnabled: true, fogEnabled: true, globalIllumination: true, explorationEnabled: true } as const satisfies Prisma.MapSelect;

/**
 * What `map:settings:updated` gives the GM of a map the table is not on: the
 * columns it is drawn from, the four flags, and when it was last changed, by
 * which a page tells an older answer to its own save (newerMap.ts).
 */
export const PREPARED_MAP_SELECT = { ...DRAWN_FROM_SELECT, ...FLAGS_SELECT, updatedAt: true } as const satisfies Prisma.MapSelect;
const PREPARED_MAP_FIELDS = Object.keys(PREPARED_MAP_SELECT) as (keyof typeof PREPARED_MAP_SELECT)[];
type PreparedMapRow = Pick<MapRow, (typeof PREPARED_MAP_FIELDS)[number]>;

/** The data of that event, from the map's row or a read of those columns. */
export function preparedMapSettings(mapId: string, map: PreparedMapRow): { mapId: string } & PreparedMapRow {
  const settings = Object.fromEntries(PREPARED_MAP_FIELDS.map((field) => [field, map[field]])) as PreparedMapRow;
  return { mapId, ...scaleInStep(settings) };
}

/**
 * Send one GM's page the map as it stands, called with the map's lock held:
 * the table's map as every page is sent it, and any other as the GM's pages
 * are told of an edit of it. A connection that is no longer the GM's in this
 * campaign is sent nothing.
 */
export async function sendMapToGm(tx: Prisma.TransactionClient, socket: AuthenticatedSocket, campaignId: string, mapId: string): Promise<void> {
  const read = () => tx.map.findUnique({ where: { id: mapId, campaignId }, include: { campaign: { select: { currentMapId: true } } } });
  await sendAsRead([tableOf(campaignId)], read, (map) => {
    if (!map || roleIn(socket, campaignId) !== 'GM') return;
    // map.changed puts the page onto the map it carries, so only the table's.
    if (map.campaign.currentMapId === mapId) {
      emitNewestState(socket, 'map.changed', { mapId, mapData: filterMapData(map, 'GM', true, socket.userId), spiritVisible: true }, mapId);
    } else {
      emitNewestState(socket, 'map:settings:updated', preparedMapSettings(mapId, map), mapId);
    }
  });
}
