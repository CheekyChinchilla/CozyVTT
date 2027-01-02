// ============================================
// Background planes — the map image (Material Plane) and the spirit
// layer image (Ethereal Plane) with the GM/player alpha model.
//
// These are two separate draw calls because grid + manual fog render
// BETWEEN them in the pipeline (spirit imagery covers fog for viewers
// in the spirit realm).
//
// Both are drawn over `area`, which picturePlacement.ts works out, and cut at
// the map's edge: what fog and darkness do not cover is never drawn.
// Pure: no React, no component closures.
// ============================================

import type { PxRect } from '../coords';
import { drawPictureOver } from '../picturePlacement';
import { mapSizePx, type Viewport } from './types';

/** The whole map, which nothing is drawn past. */
const wholeMap = (viewport: Viewport): PxRect => ({ x: 0, y: 0, ...mapSizePx(viewport) });

export interface MapImageDrawState {
  mapImage: CanvasImageSource;
  /** What the picture covers, in map pixels. */
  area: PxRect;
  /** Campaign-wide spirit toggle. */
  spiritActive: boolean;
  isGM: boolean;
  gmViewBothPlanes: boolean;
}

export function drawMapImage(
  ctx: CanvasRenderingContext2D,
  state: MapImageDrawState,
  viewport: Viewport
): void {
  // Skip when GM is in single-plane mode and the spirit realm is currently
  // active — in that case only the spirit layer image is drawn.
  const gmSinglePlaneSpirit = state.isGM && !state.gmViewBothPlanes && state.spiritActive;
  if (!gmSinglePlaneSpirit) {
    drawPictureOver(ctx, state.mapImage, state.area, wholeMap(viewport));
  }
}

export interface SpiritLayerDrawState {
  spiritLayerImage: CanvasImageSource;
  /** What the map's own picture covers: the spirit layer's covers the same, whatever its own size. */
  area: PxRect;
  /** Fade multiplier during spirit toggle transitions (0..1). */
  spiritLayerOpacity: number;
  spiritActive: boolean;
  /** Viewer is in the spirit realm (global toggle OR personal crossing). */
  isInSpiritRealm: boolean;
  isGM: boolean;
  gmViewBothPlanes: boolean;
}

/**
 * Spirit layer image alpha model:
 *   GM single-plane: only the active plane, full fidelity
 *   GM dual-plane, spirit hidden from players: ghostly hint (0.32)
 *   GM dual-plane, spirit active: both planes (0.72)
 *   Player in spirit realm: spirit dominates (0.88)
 */
export function drawSpiritLayer(
  ctx: CanvasRenderingContext2D,
  state: SpiritLayerDrawState,
  viewport: Viewport
): void {
  let alpha = 0;
  if (state.isGM && !state.gmViewBothPlanes) {
    alpha = state.spiritActive ? 1.0 : 0;
  } else if (state.isGM && !state.spiritActive) {
    alpha = 0.32;
  } else if (state.isGM && state.spiritActive) {
    alpha = 0.72;
  } else if (!state.isGM && state.isInSpiritRealm) {
    alpha = 0.88;
  }

  if (alpha > 0) {
    ctx.save();
    ctx.globalAlpha = alpha * state.spiritLayerOpacity;
    drawPictureOver(ctx, state.spiritLayerImage, state.area, wholeMap(viewport));
    ctx.restore();
  }
}
