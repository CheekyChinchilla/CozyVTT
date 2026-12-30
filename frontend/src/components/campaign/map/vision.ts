// ============================================
// Vision state — raycast visibility polygons for the dynamic lighting
// pipeline, computed separately from drawing so they can be memoized
// per source.
//
// Pure: no React, no component closures.
// ============================================

import type { Token } from '@/types';
import type { LightSource, WallSegment } from '@/types/walls';
import { castSight, SIGHT_LIMITS, type VisibilityPolygon } from '@/utils/raycasting';
import { gridSquaresToPx } from './coords';
import { mapSizePx, type Viewport } from './layers/types';
import { tokenCentre } from '@/utils/tokenCentre';
import { sightRadiusInCells } from '@/utils/storedGeometry';

/**
 * A visibility polygon plus its source center. The center is kept so
 * door line-of-sight checks can nudge the test point toward the viewer:
 * closed doors lie ON the polygon boundary, making a raw midpoint test
 * unreliable — shifting 2px inward places it safely inside the visible
 * area.
 */
export interface VisionSource {
  poly: VisibilityPolygon;
  cx: number;
  cy: number;
}

export interface VisionState {
  /**
   * One entry per viewer-controlled token: what it makes out unaided, bounded
   * by its darkvision radius. Empty (no points) for a token with none, and for
   * every token when Global Illumination is on, since then the sight polygon
   * alone decides.
   */
  tokenVision: VisionSource[];
  /**
   * One entry per viewer-controlled token with **no** radius limit — pure line
   * of sight, bounded only by walls.
   *
   * This is what a light is allowed to reveal. A sight radius says how far you
   * can make something out in the dark; it does not stop you seeing a lit room
   * across a courtyard. Keeping the two separate is what stops a light behind a
   * wall lighting that room for someone who cannot see into it.
   */
  tokenSight: VisionSource[];
  /** One entry per enabled light source (dim radius applied). */
  lightVision: VisionSource[];
}

export interface VisionOptions {
  /** Everything in line of sight counts as lit, so no darkvision raycast is needed. */
  globalIllumination?: boolean;
}

const NO_REACH: VisibilityPolygon = { points: [] };

/**
 * Token center (canvas px) + sight radius (px) for a viewer token. The centre
 * is the one the server judges sight from, so what is sent and what is drawn
 * start from the same point. A token with no place on the map (placeOf) has
 * no centre, and castSight sees nothing from one that is no number.
 */
function tokenSource(token: Token, viewport: Viewport): { cx: number; cy: number; r: number } {
  const centre = tokenCentre(token, viewport.gridSize, viewport.mapHeight);
  return { cx: centre?.x ?? NaN, cy: centre?.y ?? NaN, r: gridSquaresToPx(sightRadiusInCells(token.sightRadius), viewport.gridSize) };
}

/**
 * Compute visibility polygons for the viewer's tokens and all enabled lights,
 * keeping none of them (VisionCache).
 */
export function computeVisionState(
  myTokens: readonly Token[],
  enabledLights: readonly LightSource[],
  wallSegments: readonly WallSegment[],
  viewport: Viewport,
  options: VisionOptions = {}
): VisionState {
  return createVisionCache().compute(myTokens, enabledLights, wallSegments, viewport, options);
}

/**
 * Memoized visibility computation. Raycasting a source
 * against every wall is the dominant per-frame cost on lit maps, so
 * cache each source's polygon and recompute ONLY when that source's
 * position/radius changes, the wall set changes or the map is another size.
 *
 * Wall-set identity is the invalidation key: `useWallHistory` hands back
 * a stable array reference until a wall mutation, so a plain reference
 * check clears the whole cache exactly when geometry changes. The map's
 * size is checked beside it: every polygon ends at the map's edges, and
 * changing only the size keeps the same wall array. During a
 * token drag only the moved viewer token misses; all other tokens and
 * every light stay cached.
 *
 * Instantiate ONE cache per MapCanvas (a ref) — never share across maps.
 */
export interface VisionCache {
  compute(
    myTokens: readonly Token[],
    enabledLights: readonly LightSource[],
    wallSegments: readonly WallSegment[],
    viewport: Viewport,
    options?: VisionOptions
  ): VisionState;
}

interface CachedSource {
  x: number;
  y: number;
  r: number;
  src: VisionSource;
  /** What casting it cost (SightCast). */
  tests: number;
}

export function createVisionCache(): VisionCache {
  let lastWalls: readonly WallSegment[] | null = null;
  let lastSize = { w: 0, h: 0 };
  const tokenCache = new Map<string, CachedSource>();
  const sightCache = new Map<string, CachedSource>();
  const lightCache = new Map<string, CachedSource>();

  return {
    compute(myTokens, enabledLights, wallSegments, viewport, options = {}) {
      const { w: mapWidthPx, h: mapHeightPx } = mapSizePx(viewport);
      const globalIllumination = options.globalIllumination ?? false;

      // Any wall mutation (or a map switch) replaces the array reference;
      // a map made wider or taller may keep it.
      if (wallSegments !== lastWalls || mapWidthPx !== lastSize.w || mapHeightPx !== lastSize.h) {
        tokenCache.clear();
        sightCache.clear();
        lightCache.clear();
        lastWalls = wallSegments;
        lastSize = { w: mapWidthPx, h: mapHeightPx };
      }

      /** What is in sight from a point, `r` pixels far or without end for 0: as this source was last cast, or cast now. */
      const cast = (cache: Map<string, CachedSource>, id: string, x: number, y: number, r: number, testsAtMost: number): CachedSource => {
        const hit = cache.get(id);
        if (hit && hit.x === x && hit.y === y && hit.r === r) return hit;
        const { polygon, tests } = castSight({ x, y }, wallSegments as WallSegment[], mapWidthPx, mapHeightPx, r, testsAtMost);
        const made = { x, y, r, tests, src: { poly: polygon, cx: x, cy: y } };
        cache.set(id, made);
        return made;
      };

      // Line of sight, keyed by position only — see VisionState.tokenSight.
      // The tokens are looked through as the server looks through them
      // (viewersAmong in its spirit-layer.ts): in the map's order, those on one
      // spot once, and as many as SIGHT_LIMITS lets there be.
      const spots = new Map<string, VisionSource>();
      let [corners, tests] = [0, 0];
      const tokenSight: VisionSource[] = myTokens.map((token) => {
        const { cx, cy } = tokenSource(token, viewport);
        const spot = `${cx},${cy}`;
        const there = spots.get(spot);
        if (there) return there;
        if (corners >= SIGHT_LIMITS.cornersOfMember || tests >= SIGHT_LIMITS.testsOfMember) return { poly: NO_REACH, cx, cy };
        const made = cast(sightCache, token.id, cx, cy, 0, SIGHT_LIMITS.testsOfToken);
        corners += made.src.poly.points.length;
        tests += made.tests;
        spots.set(spot, made.src);
        return made.src;
      });

      // Darkvision reach, keyed by position and radius. A change of radius
      // misses this entry only; Global Illumination folds every radius to 0,
      // so toggling it recomputes each darkvision entry once and nothing else.
      // One that sees nothing makes nothing out in the dark.
      const tokenVision: VisionSource[] = myTokens.map((token, i) => {
        const { cx, cy, r } = tokenSource(token, viewport);
        if (globalIllumination || r <= 0 || tokenSight[i].poly.points.length === 0) return { poly: NO_REACH, cx, cy };
        return cast(tokenCache, token.id, cx, cy, r, SIGHT_LIMITS.testsOfToken).src;
      });
      const isMine = new Set(myTokens.map((token) => token.id));
      for (const cache of [sightCache, tokenCache]) for (const id of cache.keys()) if (!isMine.has(id)) cache.delete(id);

      const lightVision: VisionSource[] = enabledLights.map((light) =>
        cast(lightCache, light.id, light.x, light.y, gridSquaresToPx(light.dimRadius, viewport.gridSize), SIGHT_LIMITS.testsOfLight).src);
      const shines = new Set(enabledLights.map((light) => light.id));
      for (const id of lightCache.keys()) if (!shines.has(id)) lightCache.delete(id);

      return { tokenVision, tokenSight, lightVision };
    },
  };
}
