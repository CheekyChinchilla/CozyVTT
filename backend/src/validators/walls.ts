import { z } from 'zod';
import { CoordinateSchema } from './maps';
import { GRID_REPEAT } from '../utils/rules/mapGrid';
import { MAP_LIMITS, MAX_EXPLORATION_REPORT_CELLS, MAX_FOG_CELLS, TOO_MANY_WALLS_MESSAGE, TOO_MANY_LIGHTS_MESSAGE } from './mapLimits';

/** What an add answers when the id it names is already on the map. */
export const DUPLICATE_WALL_ID_MESSAGE = 'A wall segment with that id is already on this map';
export const DUPLICATE_LIGHT_ID_MESSAGE = 'A light source with that id is already on this map';

export const WallSegmentSchema = z.object({
  id: z.string().uuid(),
  // Bounded (validators/maps.ts); where on the map is the route's check.
  x1: CoordinateSchema,
  y1: CoordinateSchema,
  x2: CoordinateSchema,
  y2: CoordinateSchema,
  type: z.enum(['wall', 'door-closed', 'door-open', 'door-locked', 'window']),
});

/**
 * Ids are unique within a map's list: an edit, a delete and sight all find a
 * wall or light by id, and two sharing one were each handled as the other.
 */
function refuseRepeatedIds(what: 'wall segments' | 'light sources') {
  return (items: Array<{ id: string }>, ctx: z.RefinementCtx) => {
    const seen = new Set<string>();
    items.forEach((item, i) => {
      if (seen.has(item.id)) {
        ctx.addIssue({ code: 'custom', message: `Two ${what} have the same id (${item.id})`, path: [i, 'id'] });
      }
      seen.add(item.id);
    });
  };
}

/** Most wall segments, doors included, one map holds. */
export const MAX_WALL_SEGMENTS = MAP_LIMITS.maxWallSegments;
/** Most light sources one map holds. */
export const MAX_LIGHT_SOURCES = MAP_LIMITS.maxLightSources;

// What a wall or light past the map's cap answers (validators/mapLimits.ts).
export { TOO_MANY_WALLS_MESSAGE, TOO_MANY_LIGHTS_MESSAGE };

export const WallSegmentsArraySchema = z
  .array(WallSegmentSchema)
  .max(MAX_WALL_SEGMENTS, TOO_MANY_WALLS_MESSAGE)
  .superRefine(refuseRepeatedIds('wall segments'));

/** Most walls one is split into: a door or a window put in it, and what is left on either side. */
export const MAX_WALL_PARTS = 3;
export const WALL_PARTS_MESSAGE = `A wall is split into 1 to ${MAX_WALL_PARTS} walls`;

/** What a wall is split into. */
export const WallPartsSchema = z
  .array(WallSegmentSchema)
  .min(1, WALL_PARTS_MESSAGE)
  .max(MAX_WALL_PARTS, WALL_PARTS_MESSAGE)
  .superRefine(refuseRepeatedIds('wall segments'));

// ── Light Sources ────────────────────────────────────────────────────────────

/** Base shape for a light source (without cross-field refinement). */
const LightSourceBaseShape = z.object({
  id: z.string().uuid(),
  x: CoordinateSchema,
  y: CoordinateSchema,
  brightRadius: z.number().min(0).max(100),
  dimRadius: z.number().min(0.5).max(100),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Must be a colour written as #RRGGBB'),
  enabled: z.boolean(),
});

/** What a light whose dim radius is under its bright one is refused with. */
export const DIM_UNDER_BRIGHT_MESSAGE = "A light's dim radius cannot be smaller than its bright radius";

export const LightSourceSchema = LightSourceBaseShape.refine(
  (obj) => obj.dimRadius >= obj.brightRadius,
  { message: DIM_UNDER_BRIGHT_MESSAGE }
);

export const LightSourcesArraySchema = z
  .array(LightSourceBaseShape)
  .max(MAX_LIGHT_SOURCES, TOO_MANY_LIGHTS_MESSAGE)
  .superRefine((lights, ctx) => {
    for (let i = 0; i < lights.length; i++) {
      if (lights[i].dimRadius < lights[i].brightRadius) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Light ${i + 1}: ${DIM_UNDER_BRIGHT_MESSAGE}`,
          path: [i, 'dimRadius'],
        });
      }
    }
  })
  .superRefine(refuseRepeatedIds('light sources'));

/** Partial schema for PATCH updates — all fields optional except id. */
export const LightSourceUpdateSchema = z.object({
  x: CoordinateSchema.optional(),
  y: CoordinateSchema.optional(),
  brightRadius: z.number().min(0).max(100).optional(),
  dimRadius: z.number().min(0.5).max(100).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  enabled: z.boolean().optional(),
}).refine(obj => Object.keys(obj).length > 0, { message: 'At least one field must be provided' });

// ── Fog Operations ───────────────────────────────────────────────────────────

/**
 * What a reveal or hide naming more cells than the largest map has answers.
 * A cell is a grid square, so no box on any map names more.
 */
export const TOO_MANY_FOG_CELLS_MESSAGE =
  `A fog operation can name at most ${MAX_FOG_CELLS.toLocaleString('en-US')} cells. Use reveal_all or hide_all for the whole map.`;

const FogCellsSchema = z.array(z.number().int().nonnegative()).max(MAX_FOG_CELLS, TOO_MANY_FOG_CELLS_MESSAGE);

export const FogOperationSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('reveal'),
    cells: FogCellsSchema,
  }),
  z.object({
    op: z.literal('hide'),
    cells: FogCellsSchema,
  }),
  z.object({ op: z.literal('reveal_all') }),
  z.object({ op: z.literal('hide_all') }),
]);

// ── Explored memory ──────────────────────────────────────────────────────────

/** A side of a map explored ground is kept for: one stored before the size limits may be longer than a map can be made now. */
const ExploredSideSchema = z.number().int().min(MAP_LIMITS.minSide).max(MAX_FOG_CELLS);
/** An offset of any kind of map: it stays under one repeat of the grid, at the largest cell size (picturePlacementProblem). */
const PictureOffsetSchema = z.number().min(0)
  .max(MAP_LIMITS.maxImageCellSize * Math.max(...Object.values(GRID_REPEAT).flatMap(({ x, y }) => [x, y])));

/**
 * What decides which place a numbered cell of a map is, and which part of
 * its picture that place shows. The page says it as `drawnMapOf` in its
 * map/picturePlacement.ts.
 */
export const DrawnMapSchema = z.object({
  width: ExploredSideSchema,
  height: ExploredSideSchema,
  imageCellSize: z.number().min(MAP_LIMITS.minImageCellSize).max(MAP_LIMITS.maxImageCellSize).nullable(),
  imageOffsetX: PictureOffsetSchema,
  imageOffsetY: PictureOffsetSchema,
});
export type DrawnMap = z.output<typeof DrawnMapSchema>;

/**
 * What a message naming a map's cells by number may say of the map its page
 * drew. A page from before 1.10.0, or a script, says none of it.
 */
export const SeenMapSchema = DrawnMapSchema.partial();

/** Whether what a message says of the map it was drawn from is what the map is now. One that says nothing is taken as it is. */
export function isOfMapAsItIs(seen: z.output<typeof SeenMapSchema>, map: DrawnMap): boolean {
  return (Object.keys(DrawnMapSchema.shape) as (keyof DrawnMap)[]).every((key) => seen[key] === undefined || seen[key] === map[key]);
}

/**
 * Whether a fog operation may be applied to the map as it is now, from what
 * it says of the map it was drawn from. Hiding everything is right on any
 * map, and left undone it would leave players seeing what the GM covered.
 */
export function fogOperationFits(op: z.output<typeof FogOperationSchema>, seen: z.output<typeof SeenMapSchema>, map: DrawnMap): boolean {
  return op.op === 'hide_all' || isOfMapAsItIs(seen, map);
}

/**
 * A player's vision covered these fog cells. Bounded so a client cannot push
 * a whole large map every frame; the handler unions it with what is stored.
 * With them, the map the page drew as it saw them.
 */
export const ExplorationRevealSchema = SeenMapSchema.extend({
  mapId: z.string().uuid(),
  cells: z.array(z.number().int().nonnegative()).max(MAX_EXPLORATION_REPORT_CELLS),
  /** Whose memory to write. Only a GM may name someone else (Player Preview). */
  userId: z.string().uuid().optional(),
});
