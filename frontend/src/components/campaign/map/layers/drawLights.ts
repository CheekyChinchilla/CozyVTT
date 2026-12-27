// ============================================
// Dynamic lighting layer — opaque darkness with the coverage mask
// subtracted (offscreen compositing: bright 1.0, dim 0.5, dim + dim =
// bright), warm token/light glows, and the GM's light-source icons.
//
// Pure: no React. The offscreen canvases persist between frames
// (allocating ~5MB per frame causes GC jank), so the caller passes
// mutable holders that this module fills/reuses. The map-space ones are
// drawn again only when what they are made from changes (compositeCache).
// ============================================

import type { Token } from '@/types';
import type { LightSource } from '@/types/walls';
import { gridSquaresToPx } from '../coords';
import { sightRadiusInCells } from '@/utils/storedGeometry';
import { ownReach, tokenCentre } from '@/utils/tokenCentre';
import type { LightToolMode } from '@/components/campaign/GmLightControls';
import { fogColour } from './drawFog';
import { mapSizePx, type Viewport } from './types';
import type { VisionSource } from '../vision';
import { applyViewport, pixelsUnder, wholePixelsIn, withinBackingLimit } from '../layerCanvas';
import { BRIGHT, DIM } from '@/utils/visibilityRule';

/** Mutable holder for a persistent offscreen canvas (a React ref works). */
export interface CanvasHolder {
  current: HTMLCanvasElement | null;
}

export interface LightingDrawState {
  /** Tokens whose vision contributes coverage (the viewer's tokens). */
  myTokens: readonly Token[];
  enabledLights: readonly LightSource[];
  /** Precomputed via computeVisionState — order must match inputs. */
  tokenVision: readonly VisionSource[];
  /**
   * Line of sight per viewer token, unbounded by sight radius. Light is only
   * allowed to reveal ground inside this — see the clip below.
   */
  tokenSight: readonly VisionSource[];
  lightVision: readonly VisionSource[];
  /** Everything in line of sight counts as lit; the map's setting. */
  globalIllumination: boolean;
  /**
   * Persistent offscreen canvases (fog composite + light coverage + sight
   * mask), the size of the map in map pixels, or smaller on a map over
   * MAX_BACKING_PIXELS (map/layerCanvas.ts). They are drawn into in map
   * pixels through their scale, and drawn from at the map's size.
   */
  lightingCanvas: CanvasHolder;
  coverageCanvas: CanvasHolder;
  lightCanvas: CanvasHolder;
  /**
   * Explored memory: one pixel per grid cell, alpha 1 where the viewer has
   * been, or null when there is nothing to remember. Remembered ground shows
   * as a grey, darker copy of the terrain until it is in sight again.
   */
  explored: HTMLCanvasElement | null;
  /** The terrain canvas, the same size as the screen, copied for the memory pass. */
  terrainCanvas: HTMLCanvasElement | null;
  /** Two screen-sized scratch canvases for the memory pass, allocated on first use. */
  memoryMaskCanvas: CanvasHolder;
  memoryCanvas: CanvasHolder;
  /**
   * The ratio the visible canvases are drawn at (map/layerCanvas.ts). The
   * memory pass works in their pixels, and the blur is measured in them.
   */
  dpr: number;
  /**
   * What the lighting canvases were last drawn from (a React ref works).
   * While it matches, they are reused, so a pan, a ping or a ruler step
   * repaints the overlay without drawing them again.
   */
  compositeCache: CompositeHolder;
}

/**
 * What the map-space lighting composite is made from, compared by value from
 * one frame to the next. Fog is drawn apart and is not part of it.
 */
export interface LightingComposite {
  /** The three canvases it is drawn into; new ones start empty. */
  canvases: readonly HTMLCanvasElement[];
  /**
   * Every sight, darkvision and light polygon, by identity: the vision cache
   * keeps each one until its source moves or the walls change.
   */
  polygons: readonly VisionSource['poly'][];
  /** Each enabled light's x, y, bright radius and dim radius. */
  lights: readonly number[];
  /** Each viewer token's position and size, for the square it always sees. */
  viewers: readonly number[];
  globalIllumination: boolean;
  /** The explored raster, by identity: it is made again when the cells change. */
  explored: HTMLCanvasElement | null;
  /** The map's width and height in squares, and its grid size. */
  map: readonly number[];
}

/** Mutable holder for the last composite's inputs (a React ref works). */
export interface CompositeHolder {
  current: LightingComposite | null;
}

/**
 * Canvases the browser has given back blank. A 2D canvas whose GPU context
 * was lost is empty once restored, and a cached darkness drawn from it would
 * show a player the whole map, so the composite is drawn again.
 */
const blanked = new WeakSet<HTMLCanvasElement>();

/** The holder's canvas at this size, made again when it is another. */
export function ensureCanvas(holder: CanvasHolder, w: number, h: number): HTMLCanvasElement {
  if (!holder.current || holder.current.width !== w || holder.current.height !== h) {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.addEventListener('contextrestored', () => blanked.add(canvas));
    holder.current = canvas;
  }
  return holder.current;
}

function compositeOf(state: LightingDrawState, viewport: Viewport, canvases: readonly HTMLCanvasElement[]): LightingComposite {
  const polygons: VisionSource['poly'][] = [];
  for (const sources of [state.tokenSight, state.tokenVision, state.lightVision]) {
    for (const source of sources) polygons.push(source.poly);
  }
  const lights: number[] = [];
  for (const light of state.enabledLights) lights.push(light.x, light.y, light.brightRadius, light.dimRadius);
  const viewers: number[] = [];
  for (const token of state.myTokens) viewers.push(token.position.x, token.position.y, token.size.width, token.size.height);
  return {
    canvases,
    polygons,
    lights,
    viewers,
    globalIllumination: state.globalIllumination,
    explored: state.explored,
    map: [viewport.mapWidth, viewport.mapHeight, viewport.gridSize],
  };
}

function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((item, i) => item === b[i]);
}

function sameComposite(a: LightingComposite | null, b: LightingComposite): boolean {
  return a !== null
    && sameItems(a.canvases, b.canvases)
    && sameItems(a.polygons, b.polygons)
    && sameItems(a.lights, b.lights)
    && sameItems(a.viewers, b.viewers)
    && a.globalIllumination === b.globalIllumination
    && a.explored === b.explored
    && sameItems(a.map, b.map);
}

/** How far the darkness's edge is softened, in CSS pixels. */
const DARKNESS_BLUR_CSS_PX = 4;

/** What a stored light glows in where its own colour cannot be read, which a canvas would refuse. */
const UNREAD_LIGHT_COLOR = '#ffcc66';

/**
 * Player-view darkness pass. Assumes the caller has already decided the
 * viewer should see fog (actual player, or GM in preview mode).
 */
export function drawDynamicLighting(
  ctx: CanvasRenderingContext2D,
  state: LightingDrawState,
  viewport: Viewport
): void {
  const { w: mapWidthPx, h: mapHeightPx } = mapSizePx(viewport);

  if (state.myTokens.length === 0) {
    // Nobody on the map to look through: full darkness, whatever the lights.
    // A light is not a viewer, and the server sends this player nothing.
    ctx.save();
    ctx.fillStyle = fogColour(1);
    ctx.fillRect(0, 0, mapWidthPx, mapHeightPx);
    ctx.restore();
    return;
  }

  // Each lighting canvas holds the map at one pixel per map pixel, or fewer
  // on a map too big for one canvas; the scale makes them the same to draw.
  const size = withinBackingLimit(mapWidthPx, mapHeightPx);
  const offscreen = ensureCanvas(state.lightingCanvas, size.width, size.height);
  const coverage = ensureCanvas(state.coverageCanvas, size.width, size.height);
  const lightLayer = ensureCanvas(state.lightCanvas, size.width, size.height);

  // The composite is in map space, so it stays as it is while the view moves;
  // it is drawn again only when something it is made from changes.
  const composite = compositeOf(state, viewport, [offscreen, coverage, lightLayer]);
  let blank = false;
  for (const canvas of composite.canvases) if (blanked.delete(canvas)) blank = true;
  if (blank || !sameComposite(state.compositeCache.current, composite)) {
    drawComposite(state, viewport, { offscreen, coverage, lightLayer }, size.width / mapWidthPx, size.height / mapHeightPx);
    state.compositeCache.current = composite;
  }

  // ── Explored memory: remembered ground as a grey, darker copy ───
  // Canvas blend modes act within one canvas, and this overlay is transparent
  // where the map is, so the remembered tier is a desaturated, darkened copy
  // of the terrain canvas, kept only where the viewer has been and cannot
  // see now. Screen-sized, in the screen's pixels, so the mask is drawn
  // through the same transform as the layers, on every frame; skipped when
  // nothing is remembered, which is every GM view and every unlit map.
  if (state.explored && state.terrainCanvas) {
    const sw = state.terrainCanvas.width;
    const sh = state.terrainCanvas.height;

    const mask = ensureCanvas(state.memoryMaskCanvas, sw, sh);
    const maskCtx = mask.getContext('2d')!;
    maskCtx.setTransform(1, 0, 0, 1, 0, 0);
    maskCtx.clearRect(0, 0, sw, sh);
    maskCtx.imageSmoothingEnabled = false;
    applyViewport(maskCtx, viewport, state.dpr);
    maskCtx.drawImage(state.explored, 0, 0, mapWidthPx, mapHeightPx);
    // What is in sight now is not memory. Dim areas are 0.5 alpha, so three
    // subtractions leave 12.5%, visually nothing.
    maskCtx.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 3; i++) maskCtx.drawImage(coverage, 0, 0, mapWidthPx, mapHeightPx);
    maskCtx.globalCompositeOperation = 'source-over';
    maskCtx.setTransform(1, 0, 0, 1, 0, 0);

    const memory = ensureCanvas(state.memoryCanvas, sw, sh);
    const memCtx = memory.getContext('2d')!;
    memCtx.setTransform(1, 0, 0, 1, 0, 0);
    memCtx.clearRect(0, 0, sw, sh);
    memCtx.drawImage(state.terrainCanvas, 0, 0);
    memCtx.globalCompositeOperation = 'saturation';
    memCtx.fillStyle = '#808080';
    memCtx.fillRect(0, 0, sw, sh);
    memCtx.globalCompositeOperation = 'source-over';
    memCtx.fillStyle = fogColour(0.65);
    memCtx.fillRect(0, 0, sw, sh);
    memCtx.globalCompositeOperation = 'destination-in';
    memCtx.drawImage(mask, 0, 0);
    memCtx.globalCompositeOperation = 'source-over';

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(memory, 0, 0);
    ctx.restore();
  }

  // Composite onto main canvas with soft blur edge. A filter's length is in
  // the canvas's own pixels, so the ratio keeps the edge 4 CSS pixels wide.
  // The blur fades the darkness into the clear space past the map, which
  // showed a strip of the map's edge, so along the edges, as far as the blur
  // reaches (three of its lengths, in map pixels at this zoom), the darkness
  // is drawn unblurred instead. Each point is drawn once: drawn blurred and
  // then sharp, half-dark ground was darker along the edges. The two meet
  // between whole canvas pixels: a pixel each part-painted let the map show
  // through as a faint line.
  const band = (3 * DARKNESS_BLUR_CSS_PX) / viewport.zoom;
  const inner = wholePixelsIn(
    { x: band, y: band, w: mapWidthPx - 2 * band, h: mapHeightPx - 2 * band },
    viewport,
    state.dpr
  );
  ctx.save();
  ctx.beginPath();
  ctx.rect(inner.x, inner.y, inner.w, inner.h);
  ctx.clip();
  ctx.filter = `blur(${DARKNESS_BLUR_CSS_PX * state.dpr}px)`;
  ctx.drawImage(offscreen, 0, 0, mapWidthPx, mapHeightPx);
  ctx.filter = 'none';
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, mapWidthPx, mapHeightPx);
  ctx.rect(inner.x, inner.y, inner.w, inner.h);
  ctx.clip('evenodd');
  ctx.drawImage(offscreen, 0, 0, mapWidthPx, mapHeightPx);
  ctx.restore();

  // Cozy torch-glow: warm radial gradient around each controlled token, out to
  // the walls that stop its own sight, so none shows past a closed one.
  ctx.save();
  for (const [i, token] of state.myTokens.entries()) {
    const centre = tokenCentre(token, viewport.gridSize, viewport.mapHeight);
    const sight = state.tokenSight[i]?.poly;
    if (!centre || !sight || sight.points.length < 3) continue;
    const { x: cx, y: cy } = centre;
    const glowR = Math.max(
      gridSquaresToPx(2, viewport.gridSize),
      gridSquaresToPx(sightRadiusInCells(token.sightRadius), viewport.gridSize) * 0.25
    );
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, glowR);
    glow.addColorStop(0, 'rgba(255, 200, 100, 0.10)');
    glow.addColorStop(1, 'rgba(255, 200, 100, 0)');
    ctx.save();
    withOutline(ctx, sight, 'clip');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, glowR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Two-zone light glow: bright inner + dim outer. Additive compositing
  // lets overlapping dim zones read as bright.
  //
  // A glow is painted where the lit ground is: where the light falls, out to
  // the walls and closed doors that stop it (its own polygon, which ends at its
  // dim radius), and where the viewer sees that. It goes straight onto the
  // canvas, over the darkness, so one held to sight alone came through a closed
  // door and told a player that a light stood behind it, and where. All the
  // sight polygons go into ONE path, so the clip is their union.
  //
  // This runs on every frame of a pan, and a light's outline has a corner for
  // every wall end near it: a light that reaches no part of the screen is left
  // out, and the others are drawn from an outline traced once.
  ctx.save();
  ctx.beginPath();
  let clipped = false;
  for (const { poly } of state.tokenSight) {
    if (poly.points.length < 3) continue;
    traceCorners(ctx, poly);
    clipped = true;
  }
  // No viewer tokens means no line of sight at all, so no light is seen either.
  if (!clipped) ctx.rect(0, 0, 0, 0);
  ctx.clip();

  ctx.globalCompositeOperation = 'lighter';
  for (const [i, light] of state.enabledLights.entries()) {
    const reach = state.lightVision[i]?.poly;
    if (!reach || reach.points.length < 3) continue;
    const brightPx = gridSquaresToPx(light.brightRadius, viewport.gridSize);
    const dimPx = gridSquaresToPx(light.dimRadius, viewport.gridSize);
    if (!isOnScreen(ctx.canvas, light, Math.max(brightPx, dimPx), viewport, state.dpr)) continue;
    const color = /^#[0-9a-f]{6}$/i.test(light.color) ? light.color : UNREAD_LIGHT_COLOR;
    const r = parseInt(color.slice(1, 3), 16);
    const g = parseInt(color.slice(3, 5), 16);
    const b = parseInt(color.slice(5, 7), 16);

    if (brightPx > 0) {
      const brightGlow = ctx.createRadialGradient(
        light.x, light.y, 0, light.x, light.y, brightPx
      );
      brightGlow.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.12)`);
      brightGlow.addColorStop(0.7, `rgba(${r}, ${g}, ${b}, 0.06)`);
      brightGlow.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
      ctx.fillStyle = brightGlow;
      withOutline(ctx, reach, 'fill');
    }

    if (dimPx > brightPx) {
      const dimGlow = ctx.createRadialGradient(
        light.x, light.y, brightPx * 0.8, light.x, light.y, dimPx
      );
      dimGlow.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.05)`);
      dimGlow.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
      ctx.fillStyle = dimGlow;
      withOutline(ctx, reach, 'fill');
    }
  }
  ctx.globalCompositeOperation = 'source-over';
  ctx.restore(); // the sight clip around the light glows
  ctx.restore(); // the token torch-glow save
}

/** Whether any of a circle on the map shows on a canvas the map is drawn on through `applyViewport`. */
function isOnScreen(canvas: HTMLCanvasElement, centre: { x: number; y: number }, radius: number, viewport: Viewport, dpr: number): boolean {
  const under = pixelsUnder({ x: centre.x - radius, y: centre.y - radius, w: 2 * radius, h: 2 * radius }, viewport, dpr);
  return under.x < canvas.width && under.y < canvas.height && under.x + under.w > 0 && under.y + under.h > 0;
}

/**
 * The outline of each visibility polygon drawn on the screen, traced once. By
 * identity: the vision cache keeps a polygon until its source moves or the
 * walls change, and one it lets go of takes its outline with it.
 */
const outlines = new WeakMap<VisionSource['poly'], Path2D>();

/**
 * Fills, or holds the drawing to, a visibility polygon of three points or
 * more. Traced into the context each time where there is no Path2D, as in jsdom.
 */
function withOutline(ctx: CanvasRenderingContext2D, poly: VisionSource['poly'], use: 'fill' | 'clip'): void {
  if (typeof Path2D === 'undefined') {
    tracePoly(ctx, poly);
    ctx[use]();
    return;
  }
  let outline = outlines.get(poly);
  if (!outline) {
    outline = new Path2D();
    traceCorners(outline, poly);
    outlines.set(poly, outline);
  }
  ctx[use](outline);
}

/** Trace a visibility polygon, of three points or more, as a path on the given context. */
function tracePoly(c: CanvasRenderingContext2D, poly: VisionSource['poly']): void {
  c.beginPath();
  traceCorners(c, poly);
}

/** Adds a visibility polygon, of three points or more, to a path. */
function traceCorners(path: Pick<CanvasPath, 'moveTo' | 'lineTo' | 'closePath'>, poly: VisionSource['poly']): void {
  path.moveTo(poly.points[0].x, poly.points[0].y);
  for (let i = 1; i < poly.points.length; i++) path.lineTo(poly.points[i].x, poly.points[i].y);
  path.closePath();
}

/**
 * The map-space composite, in map pixels through each canvas's scale: the
 * light the viewer can see, the coverage mask, and the darkness with the
 * coverage and the remembered ground out of sight cut from it.
 */
function drawComposite(
  state: LightingDrawState,
  viewport: Viewport,
  canvases: { offscreen: HTMLCanvasElement; coverage: HTMLCanvasElement; lightLayer: HTMLCanvasElement },
  scaleX: number,
  scaleY: number
): void {
  const { w: mapWidthPx, h: mapHeightPx } = mapSizePx(viewport);
  const { offscreen, coverage, lightLayer } = canvases;

  const offCtx = offscreen.getContext('2d')!;
  offCtx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
  // Must clear before reuse — persists between frames
  offCtx.clearRect(0, 0, mapWidthPx, mapHeightPx);

  // ── Light coverage offscreen ────────────────────────────────────
  // Per-pixel "light intensity" map: alpha 1.0 = bright, 0.5 = dim,
  // 0 = dark. Token vision and bright zones contribute alpha 1.0; dim
  // zones contribute 0.5. Alphas sum via 'lighter' compositing and are
  // clamped at 1.0 — so two overlapping dim zones (0.5 + 0.5) become
  // bright. This is the "dim overlap → bright" house rule.
  const covCtx = coverage.getContext('2d')!;
  covCtx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
  covCtx.clearRect(0, 0, mapWidthPx, mapHeightPx);
  covCtx.globalCompositeOperation = 'lighter';
  covCtx.fillStyle = 'rgba(255, 255, 255, 1)';

  // ── Light coverage, on its own canvas ───────────────────────────
  // Built separately so it can be intersected with the viewer's line of sight
  // before it joins the coverage mask.
  //
  // Clipping a light to its OWN polygon gives it wall shadows, which is
  // necessary but not sufficient: it says where the light falls, not who can
  // see where it falls. Adding that straight to the coverage mask meant any lit
  // ground anywhere was subtracted from the fog, so a lamp inside a sealed room
  // lit that room for a player standing outside it. Light reveals what you
  // could already have seen; it never sees on your behalf.
  const lightCtx = lightLayer.getContext('2d')!;
  lightCtx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
  lightCtx.clearRect(0, 0, mapWidthPx, mapHeightPx);
  lightCtx.globalCompositeOperation = 'lighter';

  for (let li = 0; li < state.enabledLights.length; li++) {
    const light = state.enabledLights[li];
    const poly = state.lightVision[li]?.poly;
    if (!poly || poly.points.length < 3) continue;

    const dimRadiusPx = gridSquaresToPx(light.dimRadius, viewport.gridSize);
    const brightRadiusPx = gridSquaresToPx(light.brightRadius, viewport.gridSize);

    lightCtx.save();
    tracePoly(lightCtx, poly);
    lightCtx.clip();

    // Each zone adds half, so inside the bright radius the two make a whole.
    // Its edge fades over a band centred on the radius, so bright blends into
    // dim and dim into dark, where a hard circle read as a sticker on the map.
    // Only the picture is feathered: which tokens are seen is decided by the
    // radii themselves (visibilityRule).
    const zone = (radiusPx: number) => {
      const band = Math.min(gridSquaresToPx(0.6, viewport.gridSize), radiusPx * 0.35);
      const inner = radiusPx - band / 2;
      const outer = radiusPx + band / 2;
      const fade = lightCtx.createRadialGradient(light.x, light.y, inner, light.x, light.y, outer);
      fade.addColorStop(0, 'rgba(255, 255, 255, 0.5)');
      fade.addColorStop(1, 'rgba(255, 255, 255, 0)');
      lightCtx.fillStyle = fade;
      lightCtx.beginPath();
      lightCtx.arc(light.x, light.y, outer, 0, Math.PI * 2);
      lightCtx.fill();
    };
    if (dimRadiusPx > 0) zone(dimRadiusPx);
    if (brightRadiusPx > 0) zone(brightRadiusPx);
    lightCtx.restore();
  }

  // Keep only the lit ground the viewer actually has line of sight to.
  //
  // The union of the sight polygons is built on the coverage canvas first,
  // borrowed as scratch — it is about to be cleared and rebuilt anyway, and a
  // fourth full-map canvas would cost real memory on a large map. The union has
  // to be assembled before the intersection rather than applied polygon by
  // polygon: a second `destination-in` would erase what the first had kept,
  // leaving only the overlap of two tokens' views instead of their sum.
  covCtx.globalCompositeOperation = 'source-over';
  for (const { poly } of state.tokenSight) {
    if (poly.points.length >= 3) {
      tracePoly(covCtx, poly);
      covCtx.fill();
    }
  }
  lightCtx.globalCompositeOperation = 'destination-in';
  lightCtx.drawImage(coverage, 0, 0, mapWidthPx, mapHeightPx);
  lightCtx.globalCompositeOperation = 'source-over';

  // ── Coverage mask proper ────────────────────────────────────────
  covCtx.clearRect(0, 0, mapWidthPx, mapHeightPx);
  covCtx.globalCompositeOperation = 'lighter';

  if (state.globalIllumination) {
    // Everything in line of sight is as good as lit.
    covCtx.fillStyle = `rgba(255, 255, 255, ${BRIGHT})`;
    for (const { poly } of state.tokenSight) {
      if (poly.points.length >= 3) {
        tracePoly(covCtx, poly);
        covCtx.fill();
      }
    }
  } else {
    // Darkvision shows the dark as dim, out to its reach...
    covCtx.fillStyle = `rgba(255, 255, 255, ${DIM})`;
    for (const { poly } of state.tokenVision) {
      if (poly.points.length >= 3) {
        tracePoly(covCtx, poly);
        covCtx.fill();
      }
    }
    // ...and a token always knows where it stands: its own square is dim
    // even with no darkvision and no light, so it can see and drag itself.
    for (const token of state.myTokens) {
      const centre = tokenCentre(token, viewport.gridSize, viewport.mapHeight);
      if (!centre) continue;
      const selfPx = gridSquaresToPx(ownReach(token.size), viewport.gridSize);
      covCtx.beginPath();
      covCtx.arc(centre.x, centre.y, selfPx, 0, Math.PI * 2);
      covCtx.fill();
    }
  }

  // ...then the light the viewer can see, added on top.
  covCtx.drawImage(lightLayer, 0, 0, mapWidthPx, mapHeightPx);
  covCtx.globalCompositeOperation = 'source-over';

  // ── Build fog with coverage subtracted ──────────────────────────
  offCtx.fillStyle = fogColour(1);
  offCtx.fillRect(0, 0, mapWidthPx, mapHeightPx);
  offCtx.globalCompositeOperation = 'destination-out';
  offCtx.drawImage(coverage, 0, 0, mapWidthPx, mapHeightPx);
  if (state.explored) {
    // Remembered ground out of sight is dimmed by the memory pass, not
    // blacked out here. Only out of sight: ground in sight is remembered too,
    // and taking all of it out of the darkness left dim light as clear as
    // bright. The light layer is spent by now and serves as scratch: the
    // explored raster, less what is in sight, as the memory mask is built.
    lightCtx.globalCompositeOperation = 'source-over';
    lightCtx.clearRect(0, 0, mapWidthPx, mapHeightPx);
    lightCtx.imageSmoothingEnabled = false;
    lightCtx.drawImage(state.explored, 0, 0, mapWidthPx, mapHeightPx);
    lightCtx.imageSmoothingEnabled = true;
    lightCtx.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 3; i++) lightCtx.drawImage(coverage, 0, 0, mapWidthPx, mapHeightPx);
    lightCtx.globalCompositeOperation = 'source-over';
    offCtx.drawImage(lightLayer, 0, 0, mapWidthPx, mapHeightPx);
  }
  offCtx.globalCompositeOperation = 'source-over';
}

export interface LightIconsDrawState {
  lights: readonly LightSource[];
  selectedLightId: string | null;
  lightMode: LightToolMode;
  /** False in a player preview, which draws nothing here. */
  isGM: boolean;
}

/**
 * The markers the GM selects and moves lights by. They are a GM tool, so they
 * are drawn in the GM's own view only. A player preview leaves them out: at a
 * table watching one projected screen, a marker would show where every light
 * on the map is, lit or not, which is exactly what the darkness is hiding.
 */
export function drawLightIcons(
  ctx: CanvasRenderingContext2D,
  state: LightIconsDrawState,
  viewport: Viewport
): void {
  if (!state.isGM) return;
  ctx.save();
  for (const light of state.lights) {
    const isSelected = state.selectedLightId === light.id;

    // Bright + dim radius circles when in select mode or selected
    if (isSelected || state.lightMode === 'light-select') {
      const enabledColor = light.enabled;
      ctx.save();
      ctx.lineWidth = 1 / viewport.zoom;
      // Dim radius (outer, dashed)
      ctx.setLineDash([4 / viewport.zoom, 4 / viewport.zoom]);
      ctx.beginPath();
      ctx.arc(light.x, light.y, gridSquaresToPx(light.dimRadius, viewport.gridSize), 0, Math.PI * 2);
      ctx.strokeStyle = enabledColor ? light.color + '33' : 'rgba(100, 100, 100, 0.2)';
      ctx.stroke();
      // Bright radius (inner, solid)
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(light.x, light.y, gridSquaresToPx(light.brightRadius, viewport.gridSize), 0, Math.PI * 2);
      ctx.strokeStyle = enabledColor ? light.color + '55' : 'rgba(100, 100, 100, 0.3)';
      ctx.stroke();
      ctx.restore();
    }

    // Light icon circle
    const iconR = 8 / viewport.zoom;
    ctx.beginPath();
    ctx.arc(light.x, light.y, iconR, 0, Math.PI * 2);
    ctx.fillStyle = light.enabled ? light.color : '#666666';
    ctx.globalAlpha = light.enabled ? 0.85 : 0.5;
    ctx.fill();
    ctx.strokeStyle = isSelected ? '#ffffff' : 'rgba(0,0,0,0.6)';
    ctx.lineWidth = (isSelected ? 2 : 1) / viewport.zoom;
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Small "disabled" X indicator
    if (!light.enabled) {
      const xLen = 4 / viewport.zoom;
      ctx.beginPath();
      ctx.moveTo(light.x - xLen, light.y - xLen);
      ctx.lineTo(light.x + xLen, light.y + xLen);
      ctx.moveTo(light.x + xLen, light.y - xLen);
      ctx.lineTo(light.x - xLen, light.y + xLen);
      ctx.strokeStyle = 'rgba(255,100,100,0.8)';
      ctx.lineWidth = 1.5 / viewport.zoom;
      ctx.stroke();
    }
  }
  ctx.restore();
}
