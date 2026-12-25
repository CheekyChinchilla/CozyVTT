/**
 * Drawings on a map as they are read and sent.
 *
 * One shape for every path that sends a drawing: the live table's events,
 * the REST read, and the lists sent again after a map is resized or a
 * member's role changes. Each reader is given what `drawingSentTo` allows their
 * role (utils/drawingRules.ts), so a drawing for the GM alone never leaves
 * the server for anyone else, whichever path it takes.
 */

import { Prisma, type MapDrawing } from '@prisma/client';
import { pointsCanMatter, drawingShare, type MarkupHeld, type MarkupShare, type DrawingPreview } from '../validators/drawings';
import { prisma } from '../config/database';
import { getSocketInstance, emitToMapReadersAs } from '../websocket/utils';
import { drawingSentTo } from '../utils/drawingRules';
import { DRAWING_LIMITS } from '../validators/drawingLimits';
import type { Region } from '../validators/maps';
import { withMapsLocked } from '../utils/mapTokens';
import { readJsonArray, toJson } from '../utils/prisma-json';
import { storedNumber } from '../utils/storedGeometry';
import { isStill, type PictureMove } from '../utils/picturePlacement';
import logger from '../utils/logger';

/** A drawing as the server sends it. */
export interface DrawingSent {
  id: string;
  /** Who drew it; null once their account is deleted. */
  authorId: string | null;
  audience: 'ALL' | 'GM';
  layer: 'MARKUP' | 'GROUND';
  kind: string;
  color: string;
  fillColor: string | null;
  width: number;
  rotation: number;
  sortKey: number;
  /** [[x, y], ...] in whole map pixels from the map's top-left corner. */
  points: Array<[number, number]>;
  text: string | null;
  createdAt: string;
}

// What each drawing event the server sends carries. The frontend declares
// the same fields, the same ones optional (keepInStep.test.ts), and the
// handlers hold what they send to these.

/** `drawing:added`: to each reader the drawing may be sent to, the sender included. */
export interface DrawingAddedBroadcast {
  mapId: string;
  drawing: DrawingSent;
  /** The add's own, echoed for its sender. */
  opId?: string;
  /** The preview the drawing ends. */
  previewId?: string;
}

/** `drawing:removed`: to the readers who had the drawing. */
export interface DrawingRemovedBroadcast {
  mapId: string;
  drawingId: string;
  opId?: string;
}

/**
 * `drawings:cleared`: to the readers who had any of them; `authorId` for one
 * member's, by their Clear mine or the GM's clear naming them.
 */
export interface DrawingsClearedBroadcast {
  mapId: string;
  layer: 'MARKUP' | 'GROUND';
  authorId?: string;
  opId?: string;
}

/** `drawing:previewed`: one frame of someone's stroke, as the server read it. */
export interface DrawingPreviewedBroadcast {
  mapId: string;
  userId: string | undefined;
  preview: DrawingPreview;
}

/** `drawings:state`: a map's drawings as the reader may be sent them, in drawing order. */
export interface DrawingsStateBroadcast {
  mapId: string;
  drawings: DrawingSent[];
}

/**
 * The points a stored drawing holds, as pairs of numbers, each side read as
 * a wall's or a light's is (storedNumber); a point with a side that gives no
 * number, and anything else in the column, is left out.
 */
function pointsOf(value: Prisma.JsonValue): Array<[number, number]> {
  return readJsonArray(value).flatMap((p): Array<[number, number]> => {
    if (!Array.isArray(p) || p.length !== 2) return [];
    const [x, y] = [storedNumber(p[0]), storedNumber(p[1])];
    return Number.isFinite(x) && Number.isFinite(y) ? [[x, y]] : [];
  });
}

/** A stored drawing as it is sent. */
export function drawingSent(row: MapDrawing): DrawingSent {
  return {
    id: row.id,
    authorId: row.authorId,
    audience: row.audience,
    layer: row.layer,
    kind: row.kind,
    color: row.color,
    fillColor: row.fillColor,
    width: row.width,
    rotation: row.rotation,
    sortKey: row.sortKey,
    points: pointsOf(row.points),
    text: row.text,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * A drawing as a campaign archive carries it, in its map file's
 * `drawings`: the fields `drawing:add` takes, without its id, its author or
 * its time, which the importing server sets, and the share of the map's
 * markup layer it counts to (drawingShare, by the campaign's GM, `gmId`),
 * which the import gives back to it.
 */
export function drawingForArchive(row: MapDrawing, gmId: string | null) {
  return {
    share: drawingShare(row, gmId),
    audience: row.audience,
    layer: row.layer,
    kind: row.kind,
    color: row.color,
    fillColor: row.fillColor,
    width: row.width,
    rotation: row.rotation,
    sortKey: row.sortKey,
    points: pointsOf(row.points),
    text: row.text,
  };
}

/**
 * The order a map's drawings are drawn in, and so sent in: by `sortKey`,
 * then the order they were made, then their id, so every page draws two
 * drawings made in the same millisecond the same way round.
 */
export const DRAWING_ORDER = [
  { sortKey: 'asc' }, { createdAt: 'asc' }, { id: 'asc' },
] as const satisfies Prisma.MapDrawingOrderByWithRelationInput[];

type Reader = Pick<typeof prisma, 'mapDrawing'> | Prisma.TransactionClient;

/**
 * The campaign's GM the shares of its maps' markup layers count by: the
 * one seated first, so a campaign an older version left with two GM rows
 * counts by the same one from one add to the next.
 */
export async function campaignGmId(
  db: Pick<typeof prisma, 'campaignMembership'> | Prisma.TransactionClient, campaignId: string,
): Promise<string | null> {
  const gm = await db.campaignMembership.findFirst({
    where: { campaignId, role: 'GM' },
    orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
    select: { userId: true },
  });
  return gm?.userId ?? null;
}

/** A map's drawings as a member of this role is sent them, in drawing order. */
export async function drawingsFor(mapId: string, role: string | undefined, db: Reader = prisma): Promise<DrawingSent[]> {
  const rows = await db.mapDrawing.findMany({
    where: { mapId, ...(role === 'GM' ? {} : { audience: 'ALL' as const }) },
    orderBy: [...DRAWING_ORDER],
  });
  return rows.map(drawingSent);
}

/**
 * What one share of a map's markup layer holds, for an add of `adding`
 * points (drawingShare): the GM's, every drawing for the GM alone and the
 * campaign's GM's (`gmId`) for everyone, or the players', every other
 * drawing for everyone. Read under the map's lock, so
 * drawings sent together are counted one after another. The drawings are
 * counted first, which reads no point. Their points are added up only when
 * they could decide the add (pointsCanMatter), since adding them up reads
 * every drawing's points whole while the lock is held.
 */
export async function markupHeld(
  tx: Prisma.TransactionClient, mapId: string, adding: number, share: MarkupShare, gmId: string | null,
): Promise<MarkupHeld> {
  const inShare = share === 'GM'
    ? gmId === null ? Prisma.sql`audience = 'GM'` : Prisma.sql`(audience = 'GM' OR "authorId" = ${gmId})`
    : gmId === null ? Prisma.sql`audience = 'ALL'` : Prisma.sql`(audience = 'ALL' AND ("authorId" IS NULL OR "authorId" <> ${gmId}))`;
  const [counted] = await tx.$queryRaw<Array<{ drawings: number }>>`
    SELECT COUNT(*)::int AS drawings FROM "MapDrawing" WHERE "mapId" = ${mapId} AND layer = 'MARKUP' AND ${inShare}`;
  const drawings = counted?.drawings ?? 0;
  if (!pointsCanMatter(share, drawings, adding)) return { share, drawings, points: null };
  const [summed] = await tx.$queryRaw<Array<{ points: number }>>`
    SELECT COALESCE(SUM(CASE WHEN jsonb_typeof(points) = 'array' THEN jsonb_array_length(points) ELSE 0 END), 0)::int AS points
    FROM "MapDrawing" WHERE "mapId" = ${mapId} AND layer = 'MARKUP' AND ${inShare}`;
  return { share, drawings, points: summed?.points ?? 0 };
}

/**
 * Whether a stored drawing's points are all pairs of numbers, as `drawing:add`
 * stores them. The cases keep each question from a value it would fail on.
 */
const POINTS_ARE_NUMBERS = Prisma.sql`CASE WHEN jsonb_typeof(points) = 'array' THEN NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(points) AS e(p)
    WHERE CASE
      WHEN jsonb_typeof(e.p) <> 'array' THEN true
      WHEN jsonb_array_length(e.p) <> 2 THEN true
      ELSE jsonb_typeof(e.p->0) <> 'number' OR jsonb_typeof(e.p->1) <> 'number'
    END
  ) ELSE false END`;

/**
 * The points of a drawing that holds others too, moved as moveDrawings moves
 * the rest: a side that gives a number (storedNumber) and moves becomes the
 * moved one, and everything else stays as it is stored.
 */
function movedPoints(stored: Prisma.JsonArray, { x, y }: PictureMove, region: Region): unknown[] {
  const side = (held: unknown, move: PictureMove['x'], min: number, max: number) => {
    const at = storedNumber(held);
    return isStill(move) || !Number.isFinite(at) ? held : Math.min(Math.max(Math.round(at * move.by + move.plus), min), max);
  };
  return stored.map((p) => (Array.isArray(p) && p.length === 2
    ? [side(p[0], x, region.minX, region.maxX), side(p[1], y, region.minY, region.maxY)]
    : p));
}

/**
 * Move every drawing on a map, on every layer, as Edit Map moves its walls
 * when its picture is drawn elsewhere: each point by `move` (pictureMove in
 * utils/picturePlacement.ts), rounded to whole pixels as walls are (half up),
 * and kept inside `region` (drawingRegion); a side nothing moves along stays
 * as it is stored; each width by the mean of the two factors, kept to
 * DRAWING_LIMITS' 1 to 64.
 * One statement for the whole map, so the most drawing a map holds is moved
 * in one round trip inside the map's lock; the points of a drawing that holds
 * anything but pairs of numbers, which would stop that statement, are moved
 * on their own (movedPoints). Returns how many drawings it changed.
 *
 * TODO(play): a point past `region` is brought in across and down each on its
 * own, so a line or a stroke that reaches far past the map tilts, and crosses
 * the map somewhere else. It should end at the region on the line it was
 * drawn on, as a wall does (wallMoved).
 */
export async function moveDrawings(
  tx: Prisma.TransactionClient,
  mapId: string,
  move: PictureMove,
  region: Region
): Promise<number> {
  const { x, y } = move;
  // A number near the largest or the smallest there is stops the statement when
  // it is multiplied, so each is first brought to where every sum on it fits.
  const side = (at: 0 | 1, { by, plus }: PictureMove['x'], min: number, max: number) => (isStill({ by, plus })
    ? Prisma.sql`e.p->${at}::int`
    : Prisma.sql`LEAST(GREATEST(floor(LEAST(GREATEST(round((e.p->>${at}::int)::numeric, 6), -1e15), 1e15)::float8 * ${by}::float8 + ${plus}::float8 + 0.5), ${min}::float8), ${max}::float8)::int`);
  const kw = (x.by + y.by) / 2;
  const others = await tx.$queryRaw<Array<{ id: string; points: Prisma.JsonValue }>>`
    SELECT id, points FROM "MapDrawing" WHERE "mapId" = ${mapId} AND NOT (${POINTS_ARE_NUMBERS})`;
  for (const { id, points } of others) {
    if (!Array.isArray(points)) continue;
    await tx.mapDrawing.update({ where: { id }, data: { points: toJson(movedPoints(points, move, region)) } });
  }
  return tx.$executeRaw`
    UPDATE "MapDrawing" SET
      points = CASE WHEN id = ANY(${others.map((row) => row.id)}::text[]) THEN points ELSE COALESCE((
        SELECT jsonb_agg(jsonb_build_array(
          ${side(0, x, region.minX, region.maxX)}, ${side(1, y, region.minY, region.maxY)}
        ) ORDER BY e.ord)
        FROM jsonb_array_elements(points) WITH ORDINALITY AS e(p, ord)
      ), '[]'::jsonb) END,
      width = LEAST(GREATEST(floor(width * ${kw}::float8 + 0.5), ${DRAWING_LIMITS.minWidth}::float8), ${DRAWING_LIMITS.maxWidth}::float8)::int
    WHERE "mapId" = ${mapId}`;
}

/**
 * Send everyone who may read a map its drawings again, as each may be sent
 * them, as `drawings:state`: after Edit Map has moved them, and after a
 * role change that alters which of them a member may have. The list is read
 * and sent under the map's lock, so a drawing added or erased while it is
 * read is in it or is sent after it, and never undone on a page by an older
 * list; the caller must not hold the lock. Best-effort: the change is saved
 * by then, so a failure is logged and nothing else.
 */
export async function resendDrawings(campaignId: string, mapId: string): Promise<void> {
  try {
    const io = getSocketInstance();
    await withMapsLocked([mapId], async (tx) => {
      const all = await drawingsFor(mapId, 'GM', tx);
      await emitToMapReadersAs(io, campaignId, mapId, 'drawings:state', (role) => ({
        event: 'drawings:state', data: { mapId, drawings: all.filter((d) => drawingSentTo(role, d)) } satisfies DrawingsStateBroadcast,
      }));
    });
  } catch (error) {
    logger.warn('Drawings not sent again; the change stands', { err: error, mapId });
  }
}
