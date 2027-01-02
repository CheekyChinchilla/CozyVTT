// ============================================
// Paint: the GM painting a drawn map's picture on the map itself.
//
// While Paint is on, the picture is held in one canvas of its own pixels,
// which the terrain layer draws in the picture's place, so the grid, the
// tokens, the walls and the lights stay drawn over the paint. A stroke is
// gathered in map pixels and drawn on the overlay as it goes, then painted
// into the picture on the lift; a second finger, the browser taking the
// pointer or Esc drops it, and nothing is painted. Undo and redo keep the
// tiles a stroke touches (paintHistory.ts), never the whole picture, each
// read and packed as the stroke first reaches it (canvasTileStore.ts), so
// the lift only paints the stroke in. The canvas is made to be read often,
// so the tiles, the fill and the eyedropper read it straight, and quickly
// in WebKit and Chromium alike; the map draws it as it is (ARCHITECTURE.md
// says what that costs).
//
// The canvas is kept, keyed by the map's id, while Paint is on and while
// what was painted is not saved, so Paint turned off keeps the work on
// screen. Meanwhile the page lets go of the map's own decoded picture
// (holdsPicture), so the picture is held once, not twice. With nothing left
// to save, the canvas stays on screen until the map's picture has loaded
// again, then is let go of (its pixels freed at once); at once when another
// map is shown, and when the viewer is no longer the GM.
//
// What is painted and not saved is kept as a draft in the browser
// (paintDrafts.ts): the tiles each change touches, written at least every
// ten seconds, at once when the page is hidden, and as the picture is let
// go of with paint not saved; offered back when Paint opens on the map
// again, and cleared by Save and by Discard.
//
// Paint not saved is asked about before anything takes it off the screen
// (usePaintGuards.ts): isUnsaved, whenSaved and discard are for that. A map
// that leaves the screen without asking (deleted from elsewhere, or the
// viewer no longer the GM) leaves the painting behind as `leftover`, kept
// as a draft and offered as a picture to download.
//
// Paint is the first of the map's tools: while it is on it takes every left
// press, and the keys the other tools take (key()). It owns the map's input
// (map/inputOwner.ts), which MapCanvas reads at each place it keeps the
// other tools out.
// ============================================

import { useCallback, useEffect, useRef, useState } from 'react';
import type { CampaignMap } from '@/types';
import type { MapControls, MapTool, PointerAt } from '../tools/types';
import type { MapLayer } from '../useRenderLoop';
import { mapKeyAction } from '../keyboard';
import { isArrowKey } from '../selection';
import { gridExtentPx, gridSquaresToPx, mapGrid, type GridOfMap } from '../coords';
import { drawPictureOver, pictureArea, placementOf, sizeOfPicture } from '../picturePlacement';
import { createPaintHistory, PAINT_TILE, type PaintBox, type PaintHistory, type PaintHistoryCounts, type PaintStep, type PaintStepNote, type TileRect } from './paintHistory';
import { gridCorner, roomBox, roomWalls, scaleWalls, wallsOnMap, wallsToAdd, type WallLine } from './paintRoom';
import { drawTextureTile, textureSize, tilePattern, type ShadedTexture, type TextureKind } from './paintTextures';
import { drawStamp, stampCentre, stampReach, type StampKind, type StampTurn } from './paintStamps';
import { handleAt, isInside, movedBox, pastedBox, resizedBox, selectedBox, type SelectBox, type SelectHandle } from './paintSelection';
import { createCanvasTileStore, type CanvasTileStore, type KeptTile } from './canvasTileStore';
import { releaseCanvas, type MakeCanvas } from './blankPicture';
import { PAINT_TOOL_KEYS } from './paintToolKeys';
import { DRAWN_MAP_BACKGROUND, MOST_DRAWN_SQUARES, drawnPictureSize } from './drawnMapSize';
import { nextWidth, strokeBox, strokePaint, toPicture, type PaintPoint } from './paintStroke';
import { hexToRgba, readColour } from './pixelColour';
import { floodFillTiled } from './floodFill';
import { drawShape, scaleShape, shapeBox, shapeTexture, stepAngle, type PaintPreview, type PaintShape, type PaintShapeKind, type PreviewTile, type ShapeStyle } from './paintShapes';
import { labelFontSize, snapToSquares } from '../drawingGeometry';
import { DRAWING_LIMITS } from '@/constants/drawingLimits';
import { MAP_LIMITS } from '@/constants/mapLimits';
import { usePaintStore } from '@/stores/paintStore';
import type { Asset } from '@/types';
import mapService from '@/services/map.service';
import { api } from '@/services/api';
import { replaceDrawnPicture, uploadDrawnPicture, DrawnPictureRefused } from '@/services/drawnPicture';
import { apiErrorMessage, errorSummary } from '@/utils/errors';
import { savePaint, PNG_NOT_MADE } from './savePaint';
import { saveBlob } from '@/utils/download';
import { pictureIsDrawn, type MapPictureKind } from './mapPicture';
import { pictureToPng } from './blankPicture';
import {
  DRAFT_INTERVAL_MS, DRAFT_LOOKUP_MS, DRAFTS_UNAVAILABLE, draftKey, draftsFailedMessage, keepDraftAside, newestDraft, packDraftTiles, paintTab, putDraftTiles,
  draftTileBox, type DraftHeader, type DraftStore, type DraftTile, type PaintTab, type PictureSize,
} from './paintDrafts';

/** The tools Paint offers. */
export type PaintTool = 'select' | 'brush' | 'eraser' | PaintShapeKind | 'room' | 'stamp' | 'fill' | 'text' | 'eyedropper';

/** The tools that act on a tap or a click: a finger's drag pans under them, or slides Stamp's stamp. */
const TAP_TOOLS: ReadonlySet<PaintTool> = new Set<PaintTool>(['polygon', 'stamp', 'fill', 'text', 'eyedropper']);
/** The tools whose stamp or brush a mouse or a pen shows where it hovers. */
const HOVER_TOOLS: ReadonlySet<PaintTool> = new Set<PaintTool>(['stamp', 'brush', 'eraser']);

/** The map's width and height in map pixels. */
const sizeInPx = (map: GridOfMap): [number, number] => {
  const { w, h } = gridExtentPx(mapGrid(map));
  return [w, h];
};

/** Text's letters: as tall as Draw's labels for the width, in the app's own type. */
const textFont = (size: number) => `600 ${size}px 'Inter', system-ui, sans-serif`;

/** A line of text being written, at its top-left corner in map pixels. */
export interface PaintTextBox {
  at: PaintPoint;
  draft: string;
}

/** The tools dragged from corner to corner (paintShapes.ts). */
const SHAPE_TOOLS: ReadonlySet<PaintTool> = new Set<PaintShapeKind>(['line', 'rect', 'ellipse']);
const isShapeTool = (tool: PaintTool): tool is PaintShapeKind => SHAPE_TOOLS.has(tool);

export interface PaintSettings {
  tool: PaintTool;
  colour: string;
  /**
   * The second colour, which fills a shape, a room and a stamp: to start
   * with, the map's own colour, read off the picture's top-left pixel as
   * Paint opens on it.
   */
  second: string;
  /** Picture pixels, 1 to 64. */
  width: number;
  /** A rectangle or an ellipse: outlined, filled, or both. */
  style: ShapeStyle;
  /** A line in 15 degree steps (Shift does it for one line). */
  straight: boolean;
  /** Shapes' corners and lines' ends on the grid's corners and the middles of its squares. */
  snap: boolean;
  /** How far, in percent, a colour may be from the one clicked for the fill to take it in. */
  tolerance: number;
  /** The stamp a tap paints, how far it is turned, and whether it goes where the grid puts it or where it is clicked. */
  stamp: StampKind;
  turn: StampTurn;
  stampSnap: boolean;
  /** A stamp's size, in squares across (STAMP_SIZE). */
  stampSize: number;
  /** The texture the brush, a shape's fill, a room's floor and the fill bucket paint in, or none. */
  texture: TextureKind | null;
}

export const DEFAULT_PAINT_SETTINGS: PaintSettings = {
  tool: 'brush',
  colour: DRAWING_LIMITS.namedColors[7],
  second: DRAWN_MAP_BACKGROUND,
  width: 6,
  style: 'outline',
  straight: false,
  snap: false,
  tolerance: 10,
  stamp: 'door',
  turn: 0,
  stampSnap: true,
  stampSize: 1,
  texture: null,
};

/** The tool each letter key chooses while Paint is on. */
const TOOL_KEYS: ReadonlyMap<string, PaintTool> = new Map((Object.keys(PAINT_TOOL_KEYS) as PaintTool[]).map((tool) => [PAINT_TOOL_KEYS[tool].toLowerCase(), tool]));

/** The most the undo tiles may take, packed; the oldest steps go first past it. */
export const PAINT_UNDO_BUDGET_BYTES = 48 * 1024 * 1024;
/** The most steps that may be undone, within the budget. */
export const PAINT_UNDO_STEPS = 50;

/** Why Paint did not open, said to the GM. */
export const PAINT_TOO_LARGE = `This map is too large to paint: it has more than ${MOST_DRAWN_SQUARES.toLocaleString('en-US')} squares. Choose fewer squares in Edit Map.`;
export const PAINT_NO_CANVAS = 'This browser could not open a picture that large to paint.';
export const FILL_TOO_LARGE = 'This device could not fill an area that large.';


/** What a measurement of Paint's memory reads, in development builds. */
export interface PaintStats {
  pictureWidth: number;
  pictureHeight: number;
  /** The picture canvas's pixels, four bytes each. */
  pictureBytes: number;
  undo: PaintHistoryCounts;
}

declare global {
  interface Window {
    /** Development builds only: what Paint holds now, for measuring memory. */
    cozyPaintStats?: () => PaintStats | null;
  }
}

interface Surface {
  mapId: string;
  /** The map's name as Paint opened, for the questions about it. */
  mapName: string;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  history: PaintHistory<KeptTile>;
  store: CanvasTileStore;
  /** Counts every change, undo and redo; differs from `saved` while there is paint to save. */
  revision: number;
  saved: number;
  /**
   * The address of the picture the canvas holds: the one it was made from,
   * then each one saved. A map whose picture is now another was changed
   * elsewhere (Edit Map, another tab or device).
   */
  baseUrl: string;
  /**
   * The address a save under way is giving the map, once its picture is
   * written, until the save is done: the server sends the table's map with
   * it before the save answers, which is this page's own picture and no
   * change from elsewhere.
   */
  savingUrl: string | null;
  /** The tiles painted since the picture was made or last saved, by `column,row`. */
  changed: Map<string, TileRect>;
  /**
   * Those tiles as the picture saved had them, packed, each kept as a change
   * first reached it: what a draft leaves out, so it holds only the paint.
   */
  asSaved: Map<string, Uint8Array<ArrayBuffer>>;
  /** Of those, the ones changed since the draft was last written. */
  unwritten: Map<string, TileRect>;
  /** The next draft write begins the draft anew, dropping any tiles kept from before. */
  draftFresh: boolean;
  /** Another tab's draft this canvas was restored from, dropped once this tab's own has been written. */
  takenFrom: string | null;
  /** This tab's draft of the map is this canvas's, written by it or restored from: set by its first write. */
  ownsDraft: boolean;
  /** The rooms painted and not saved, whose walls Save adds to the map. */
  rooms: PendingRoom[];
  /** The rooms a save under way took, until it has added their walls: the draft keeps them meanwhile. */
  roomsSaving: PendingRoom[];
  /** The map's own colour, kept with the map, or read off the picture's top-left pixel for one drawn before it was kept: what the eraser paints. */
  background: string;
  /** The map's size in map pixels while it was last on screen: the picture's scale once the page has moved on. */
  mapPx: [number, number];
}

/**
 * A room's walls, waiting for Save to add them to the map. In the picture's
 * pixels, as its floor is, so they follow the floor when the map's size
 * changes. Undo takes them back with the floor and Redo puts them back (`live`).
 */
interface PendingRoom {
  walls: WallLine[];
  live: boolean;
}

/** The walls of the rooms painted and not saved, undone ones left out. */
const liveWalls = (rooms: readonly PendingRoom[]): WallLine[] => rooms.filter((room) => room.live).flatMap((room) => room.walls);

/**
 * Said when the picture saved but some of its rooms' walls were not added to
 * the map, with each different reason once, as sentences. `mapFull` is a map
 * that now holds as many walls as it may: the wall tool refuses it more too,
 * so it is told to make room first.
 */
export function roomWallsNotAdded(missed: number, of: number, reasons: readonly string[], mapFull = false): string {
  const which = missed === of ? (of === 1 ? 'the wall' : `the ${of} walls`) : `${missed} of the ${of} walls`;
  const why = [...new Set(reasons.map((reason) => reason.trim().replace(/\.$/, '')).filter(Boolean))].join('. ');
  const draw = `${mapFull ? 'Remove walls the map no longer needs, then draw' : 'Draw'} ${missed === 1 ? 'it' : 'them'} with the wall tool.`;
  return `The picture was saved, but ${which} of your rooms ${missed === 1 ? 'was' : 'were'} not added to the map${why ? `: ${why}` : ''}. ${draw}`;
}

/** A pending room, with the note that takes its walls back on Undo and puts them back on Redo. */
function pendingRoom(walls: WallLine[]): { room: PendingRoom; note: PaintStepNote } {
  const room: PendingRoom = { walls, live: true };
  return { room, note: { undone: () => { room.live = false; }, redone: () => { room.live = true; } } };
}

/** Paint not saved on a map that left the screen without asking, until the GM says what to do with it. */
export interface PaintLeftover {
  mapId: string;
  mapName: string;
  /** The map is no longer on screen, or the viewer is no longer the GM. */
  reason: 'map' | 'not-gm';
  canvas: HTMLCanvasElement;
}

/** How Paint opens: on the picture as it is, or with a draft's tiles, of a picture `size` in size, put back. */
type OpenWith = 'fresh' | { draft: DraftTile[]; from: string; size: PictureSize; walls: readonly WallLine[] };

/** A draft offered back as Paint opens, and whether it was painted on another picture than the map's now. */
export interface DraftOffer {
  header: DraftHeader;
  older: boolean;
}

/** A line, a rectangle or an ellipse being dragged: in map pixels, its outline too. */
interface ShapeUnderWay {
  mapId: string;
  shape: PaintShape;
  step: PaintStep;
  /** A room: a rectangle on the grid's corners, outlined and filled, whose walls wait for Save. */
  room?: boolean;
}

/**
 * The box Select has chosen, in map pixels, and the press moving it. Its
 * pixels are lifted off the picture as it starts to move or resize, shown
 * on the overlay meanwhile, and put down as one change when it is let go.
 */
interface Selection {
  mapId: string;
  /** Where it is now; null while the first drag has made no box yet. */
  box: SelectBox | null;
  drag:
    | { kind: 'mark'; from: PaintPoint }
    | { kind: 'move'; from: PaintPoint; start: SelectBox }
    | { kind: 'resize'; handle: SelectHandle; start: SelectBox }
    | null;
  /**
   * Its pixels once lifted, at the picture's own size, with the box they
   * came from (null for a paste) and the colour that box is left in.
   */
  lifted: { canvas: HTMLCanvasElement; from: SelectBox | null; hole: string } | null;
}

/** Pixels lifted and moved or resized, or pasted: paint on the map not yet put down. */
function selectionPending(selection: Selection | null): boolean {
  const box = selection?.box;
  const from = selection?.lifted?.from;
  if (!selection?.lifted || !box) return false;
  return !from || from.x0 !== box.x0 || from.y0 !== box.y0 || from.x1 !== box.x1 || from.y1 !== box.y1;
}

/** Let go of a selection's lifted pixels, unless they are what was copied, kept for Paste. */
const releaseLifted = (canvas: HTMLCanvasElement, clipboard: HTMLCanvasElement | undefined) => {
  if (canvas !== clipboard) releaseCanvas(canvas);
};

/** Paint on `s` not saved. */
const paintUnsaved = (s: Surface | null) => s !== null && s.revision !== s.saved;

// TODO(maps): a polygon being clicked out with three corners or more, and a
// curve waiting to be bent, count for nothing here, so a reload or leaving
// the map asks nothing and drops them, and no draft keeps them. They should
// count as paint not saved while they could be painted, as a moved selection does.
/** Paint on `s` not saved, or `selection` moved or pasted on its map. */
const unsavedWith = (s: Surface | null, selection: Selection | null) =>
  paintUnsaved(s) || (s !== null && selection?.mapId === s.mapId && selectionPending(selection));

/** What Select offers besides the drag: for the panel's buttons and the keys. */
export interface PaintSelectionActions {
  /** There is a selection. */
  has: boolean;
  /** Something has been copied or cut. */
  canPaste: boolean;
  copy(): void;
  cut(): void;
  paste(): void;
  /** Paint the selection over with the map's own colour, or drop the pixels lifted. */
  remove(): void;
  selectAll(): void;
}

interface Stroke {
  mapId: string;
  colour: string;
  /** The brush's texture, painted in shades of `colour`. */
  texture?: TextureKind;
  /** Picture pixels. */
  width: number;
  points: PaintPoint[];
  /** The undo step its tiles are kept in, as it reaches them. */
  step: PaintStep;
}

export interface PaintSurfaceOptions {
  /** The map on screen. */
  map: Pick<CampaignMap, 'id' | 'name' | 'width' | 'height' | 'gridSize' | 'gridType' | 'imageUrl' | 'imageCellSize' | 'imageOffsetX' | 'imageOffsetY' | 'drawnBackground'> | null;
  campaignId: string | undefined;
  /** Told of a save: the map as pointed at its new picture, and the picture. */
  onSaved: (map: CampaignMap, picture: Asset) => void;
  /** Told of the map as Save read it, when it differs from the page's: the page shows that one. */
  onMapRead: (map: CampaignMap) => void;
  /**
   * The other maps of the campaign whose picture is the one at `address`
   * (by its asset), besides `mapId`: a save writes over that picture, so
   * they are pointed at its new address too.
   */
  mapsSharing?: (mapId: string, address: string) => string[];
  /**
   * The picture drawn for it, with the address it was loaded from: null for
   * a map with none, and while the page has let go of it (holdsPicture).
   * Paint opens only on one at the map's own address, never on the picture
   * before it, still drawn while a new one loads or after it failed.
   */
  picture: { image: HTMLImageElement; url: string } | null;
  /** What the map's picture is (mapPicture.ts): Paint is offered on a drawn one, and starts blank on none or one gone. */
  pictureKind: MapPictureKind;
  /** The picture at the map's own address failed to load. */
  pictureFailed: boolean;
  isGM: boolean;
  mapControls: MapControls;
  markDirty: (...layers: MapLayer[]) => void;
  /** Tells the GM why Paint did not open, or a save failed. */
  refuse: (message: string) => void;
  /** Tells the GM something to bear in mind, such as that no draft can be kept. */
  warn?: (message: string) => void;
  /**
   * Where drafts are kept; null in a browser that keeps none, which is said
   * once. Left out, no draft is kept and nothing is said.
   */
  drafts?: DraftStore | null;
  /** The signed-in user, whose drafts they are. */
  userId?: string;
  /** This tab, as drafts tell tabs apart; the page's own unless given. */
  tab?: PaintTab;
  make?: MakeCanvas;
}

const stillPoint = (a: PaintPoint | undefined, b: PaintPoint) => !!a && a[0] === b[0] && a[1] === b[1];

/** The texture a stroke is painted in, and the colour it is shaded from; null for none. */
const strokeTexture = (stroke: Stroke): ShadedTexture | null => (stroke.texture ? { kind: stroke.texture, colour: stroke.colour } : null);

export function usePaintSurface(options: PaintSurfaceOptions) {
  const { map, picture, pictureKind, pictureFailed, campaignId, onSaved, onMapRead, mapsSharing, isGM, mapControls, markDirty, refuse, warn, drafts, userId, tab, make } = options;
  // What Paint opens on: the picture at the map's own address, once it has
  // loaded, so a save never writes the picture before it, still drawn while a
  // new one loads or after it failed, over the new one. A map with no
  // picture, or one gone from the server, starts blank. Nothing else opens,
  // and Paint is offered where it opens (offered, below).
  const startsBlank = pictureKind === 'none' || pictureKind === 'gone';
  const ownPicture = !startsBlank && picture !== null && !!map?.imageUrl && picture.url === map.imageUrl ? picture : null;
  const opensOn = startsBlank || (pictureKind === 'drawn' && ownPicture !== null);
  /** The map's own picture is drawn again, or has failed to load, or the map has none: nothing is loading. */
  const pictureSettled = !map?.imageUrl || ownPicture !== null || pictureFailed;
  const [on, setOn] = useState(false);
  const onRef = useRef(false);
  const [surface, setSurface] = useState<Surface | null>(null);
  const surfaceRef = useRef<Surface | null>(null);
  const [settings, setSettings] = useState<PaintSettings>(DEFAULT_PAINT_SETTINGS);
  const settingsRef = useRef(settings);
  const strokeRef = useRef<Stroke | null>(null);
  const shapeRef = useRef<ShapeUnderWay | null>(null);
  const selectionRef = useRef<Selection | null>(null);
  /**
   * A polygon being clicked out, corner by corner, and where the pointer is
   * now, in map pixels. One too small to paint is kept while Mapmaker is put
   * away, unseen, and goes on when it is opened again on its map.
   */
  const polygonRef = useRef<{ mapId: string; points: PaintPoint[]; cursor: PaintPoint | null } | null>(null);
  /** Where a mouse or a pen hovers with Stamp, Brush or Eraser chosen, for the stamp's or the brush's preview. */
  const hoverRef = useRef<{ mapId: string; at: PaintPoint } | null>(null);
  /**
   * A finger's drag with Stamp chosen: the stamp's preview follows it, and
   * it is painted where the finger lifts; a second finger drops it.
   */
  const stampPressRef = useRef<{ mapId: string; at: PaintPoint } | null>(null);
  /**
   * A finger down and not yet a tap or a drag, where it landed: with Stamp
   * chosen, the stamp's preview shows where a tap would paint it.
   */
  const pressingRef = useRef<{ mapId: string; at: PaintPoint } | null>(null);
  /** A curve dragged end to end, waiting for a second drag to bend it (`bending` while that drag is under way). */
  const curveRef = useRef<{ mapId: string; shape: PaintShape; bending: boolean } | null>(null);
  /** What Copy or Cut took, for Paste, on any map Paint opens on. */
  const clipboardRef = useRef<{ canvas: HTMLCanvasElement; box: SelectBox } | null>(null);
  /** Put the selection down (or, with false, let it go), from callbacks made before it. */
  const endSelectionRef = useRef<(place?: boolean) => void>(() => undefined);
  /** Close the polygon being clicked out, and paint the curve waiting to be bent, from callbacks made before them. */
  const finishPolygonRef = useRef<() => void>(() => undefined);
  const finishCurveRef = useRef<() => void>(() => undefined);
  /** The map whose own colour the second colour last started at. */
  const secondStartedFor = useRef<string | null>(null);
  /** Whether there is a selection, and something to paste, for the panel's buttons. */
  const [selectionShown, setSelectionShown] = useState(false);
  /** The selection's pixels are moved or pasted and not yet put down, for Save, Undo and the guards. */
  const [selectionUnsaved, setSelectionUnsaved] = useState(false);
  const [canPaste, setCanPaste] = useState(false);
  const [textBox, setTextBox] = useState<PaintTextBox | null>(null);
  const textRef = useRef<(PaintTextBox & { mapId: string }) | null>(null);
  /** The tool before the eyedropper, which a pick goes back to. */
  const lastToolRef = useRef<PaintTool>(DEFAULT_PAINT_SETTINGS.tool);
  /** Strokes and shapes lifted while an undo was under way, shown until they are painted. */
  const waitingRef = useRef<PaintPreview[]>([]);
  const [saving, setSaving] = useState(false);
  /** The question about paint not saved over a picture changed elsewhere is open. */
  const [asking, setAsking] = useState(false);
  const savingRef = useRef(false);
  /** The save under way, which a question about leaving waits for. */
  const saveRun = useRef<Promise<boolean> | null>(null);
  /**
   * The map as last rendered, for the scale: Edit Map can change its size
   * while Paint holds its picture, which is then stretched over the new size.
   */
  const mapRef = useRef(map);
  useEffect(() => {
    mapRef.current = map;
    const s = surfaceRef.current;
    if (s && map && s.mapId === map.id) s.mapPx = sizeInPx(map);
  });
  /**
   * Picture pixels to a map pixel, across and down, from the map's size now,
   * or, once the page has moved on to another map, from its size then.
   */
  const xy = useCallback((s: Surface): [number, number] => {
    const m = mapRef.current;
    const [width, height] = m && m.id === s.mapId ? sizeInPx(m) : s.mapPx;
    return [s.canvas.width / width, s.canvas.height / height];
  }, []);
  /** Each texture's tile, by texture, colour and size: drawn once and kept, a few dozen at most. */
  const texturesRef = useRef(new Map<string, HTMLCanvasElement>());
  /** The tile of `kind` in shades of `colour`, a square of the grid on the picture's scale; null when none can be drawn. */
  const textureTile = useCallback((s: Surface, kind: TextureKind, colour: string): HTMLCanvasElement | null => {
    const m = mapRef.current;
    if (!m || m.id !== s.mapId) return null;
    const n = textureSize(gridSquaresToPx(1, m.gridSize) * xy(s)[0]);
    const key = `${kind}|${colour}|${n}`;
    const kept = texturesRef.current.get(key);
    if (kept) return kept;
    if (texturesRef.current.size >= 32) texturesRef.current.clear();
    const tile = drawTextureTile(kind, colour, n, make ?? (() => document.createElement('canvas')));
    if (tile) texturesRef.current.set(key, tile);
    return tile;
  }, [make, xy]);
  /** A texture as a pattern on the picture, repeating from its top-left corner, so it lines up with the grid. */
  const texturePattern = useCallback((s: Surface, texture: ShadedTexture): CanvasPattern | null => {
    const tile = textureTile(s, texture.kind, texture.colour);
    return tile ? tilePattern(s.ctx, tile, 1) : null;
  }, [textureTile]);
  /** A texture's tile as the overlay draws it, in map pixels, so it lines up with texturePattern's on the picture; null for none. */
  const previewTile = useCallback((s: Surface, texture: ShadedTexture | null): PreviewTile | null => {
    const tile = texture ? textureTile(s, texture.kind, texture.colour) : null;
    return tile ? { image: tile, scale: 1 / xy(s)[0] } : null;
  }, [textureTile, xy]);
  /** A stroke on its way, as the overlay draws it until it lands: in map pixels, in its texture. */
  const strokePreview = useCallback((s: Surface, stroke: Stroke): PaintPreview => ({
    kind: 'stroke', points: stroke.points, width: stroke.width / xy(s)[0], colour: stroke.colour, tile: previewTile(s, strokeTexture(stroke)),
  }), [xy, previewTile]);
  /** A shape on its way, in map pixels, as the overlay draws it until it lands: its fill in its texture. */
  const shapePreview = useCallback((s: Surface, shape: PaintShape): PaintPreview => ({
    kind: 'shape', shape, tile: previewTile(s, shapeTexture(shape)),
  }), [previewTile]);
  /** Bumped when the history changes, so the panel's Undo and Redo follow. */
  const [, setVersion] = useState(0);
  const bump = useCallback(() => setVersion((v) => v + 1), []);

  // ---- Drafts ----
  const draftsRef = useRef(drafts);
  const userIdRef = useRef(userId);
  const campaignIdRef = useRef(campaignId);
  const warnRef = useRef(warn);
  const tabRef = useRef(tab ?? paintTab());
  useEffect(() => {
    draftsRef.current = drafts;
    userIdRef.current = userId;
    campaignIdRef.current = campaignId;
    warnRef.current = warn;
  });
  /** Every read and write of the store, one after another, so a write never lands after the remove that follows it. */
  const draftChain = useRef<Promise<unknown>>(Promise.resolve());
  /** A write has failed, or the store did not answer: no more are tried while the page is open. */
  const draftsOff = useRef(false);
  /** What the GM is told of it, once there is paint to keep. */
  const noDraftsWhy = useRef(DRAFTS_UNAVAILABLE);
  const toldNoDrafts = useRef(false);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Say once that this browser keeps no drafts. */
  const tellNoDrafts = useCallback(() => {
    if (toldNoDrafts.current) return;
    toldNoDrafts.current = true;
    warnRef.current?.(noDraftsWhy.current);
  }, []);
  /**
   * Run `job` on the store after everything before it. A failure turns
   * drafts off for the page; the GM is told once there is paint to keep.
   */
  const inDraftQueue = useCallback(<T,>(job: (store: DraftStore) => Promise<T>): Promise<T | undefined> => {
    const store = draftsRef.current;
    if (!store || draftsOff.current) return Promise.resolve(undefined);
    const run = draftChain.current.then(() => job(store));
    draftChain.current = run.catch((err: unknown) => {
      draftsOff.current = true;
      noDraftsWhy.current = draftsFailedMessage(err);
      console.warn('[paint] No draft can be kept:', errorSummary(err));
      const s = surfaceRef.current;
      if (s && s.revision !== s.saved) tellNoDrafts();
    });
    return run.catch(() => undefined);
  }, [tellNoDrafts]);
  /** This tab's draft of a map. */
  const keyOf = useCallback((mapId: string): string | null =>
    userIdRef.current && campaignIdRef.current ? draftKey(userIdRef.current, campaignIdRef.current, mapId, tabRef.current.id()) : null, []);
  /** The draft offered for the map on screen, as last looked for: by user, campaign and map. */
  const [found, setFound] = useState<{ key: string; header: DraftHeader | null } | null>(null);
  /** The draft offered no longer offered, once `key` is dropped. */
  const forgetFound = useCallback((key: string) => {
    setFound((now) => (now?.header?.key === key ? { key: now.key, header: null } : now));
  }, []);
  /** Canvases made, counted: a lookup that answers after one was made on its map is out of date. */
  const canvasesMade = useRef(0);
  /** The latest writeDraft, for the timer and the page going. */
  const writeDraftRef = useRef<(s: Surface | null) => void>(() => undefined);
  /** Write what is new to the draft within DRAFT_INTERVAL_MS. */
  const scheduleDraft = useCallback(() => {
    if (draftTimer.current !== null) return;
    draftTimer.current = setTimeout(() => {
      draftTimer.current = null;
      writeDraftRef.current(surfaceRef.current);
    }, DRAFT_INTERVAL_MS);
  }, []);
  /**
   * Write the tiles changed since the last write, packed off the picture
   * now. Nothing while all is saved; a browser that keeps no drafts is
   * told so once. A write that finds the draft gone writes the whole
   * painting again soon after; one that goes on from another tab's draft
   * drops that one once it has landed.
   */
  const writeDraft = useCallback((s: Surface | null) => {
    if (draftTimer.current !== null) {
      clearTimeout(draftTimer.current);
      draftTimer.current = null;
    }
    if (!s || s.revision === s.saved || s.unwritten.size === 0 || draftsRef.current === undefined) return;
    if (draftsRef.current === null || draftsOff.current) {
      tellNoDrafts();
      return;
    }
    const key = keyOf(s.mapId);
    const user = userIdRef.current;
    const campaign = campaignIdRef.current;
    if (!key || !user || !campaign) return;
    let tiles: DraftTile[];
    try {
      tiles = packDraftTiles(s.ctx, [...s.unwritten.values()], (t) => s.asSaved.get(`${t.tx},${t.ty}`));
    } catch (err) {
      console.warn('[paint] Could not read the picture for its draft:', errorSummary(err));
      return;
    }
    s.unwritten.clear();
    const fresh = s.draftFresh;
    s.draftFresh = false;
    const takenFrom = s.takenFrom;
    s.takenFrom = null;
    const header: DraftHeader = {
      key, userId: user, campaignId: campaign, mapId: s.mapId, tabId: tabRef.current.id(), baseUrl: s.baseUrl,
      width: s.canvas.width, height: s.canvas.height, savedAt: Date.now(),
      ...(liveWalls([...s.roomsSaving, ...s.rooms]).length > 0 ? { walls: liveWalls([...s.roomsSaving, ...s.rooms]) } : {}),
    };
    void inDraftQueue(async (store) => {
      // A canvas's first write goes over this tab's draft of the map only
      // when the canvas came from it. One it never saw (found after Paint
      // stopped waiting for it, or older than the draft restored) is kept
      // aside, and offered once nothing of this canvas is held.
      const first = !s.ownsDraft;
      s.ownsDraft = true;
      if (first && takenFrom !== key) {
        const unseen = (await store.list()).find((draft) => draft.key === key);
        if (unseen) {
          const aside = await keepDraftAside(store, unseen);
          const shown = `${user}|${campaign}|${s.mapId}`;
          setFound((now) => (now?.key === shown ? { key: shown, header: aside } : now));
        }
      }
      const whole = await store.put(header, tiles, fresh);
      if (takenFrom && takenFrom !== key) {
        await store.remove(takenFrom);
        forgetFound(takenFrom);
      }
      if (!whole && surfaceRef.current === s) {
        for (const [at, tile] of s.changed) s.unwritten.set(at, tile);
        s.draftFresh = true;
        scheduleDraft();
      }
    });
  }, [inDraftQueue, tellNoDrafts, keyOf, scheduleDraft, forgetFound]);
  useEffect(() => {
    writeDraftRef.current = writeDraft;
  }, [writeDraft]);
  /** Tiles a change has just painted: in the draft within DRAFT_INTERVAL_MS. */
  const touched = useCallback((s: Surface, tiles: readonly TileRect[]) => {
    for (const tile of tiles) {
      const at = `${tile.tx},${tile.ty}`;
      s.changed.set(at, tile);
      s.unwritten.set(at, tile);
    }
    if (draftsRef.current === null || draftsOff.current) tellNoDrafts();
    scheduleDraft();
  }, [scheduleDraft, tellNoDrafts]);
  /** This tab's draft of a map dropped, as Save and Discard do. */
  const clearDraft = useCallback((mapId: string) => {
    const key = keyOf(mapId);
    if (!key) return;
    forgetFound(key);
    void inDraftQueue((store) => store.remove(key));
  }, [inDraftQueue, keyOf, forgetFound]);
  /** Another draft dropped, as Discard it does to the one offered. */
  const dropDraft = useCallback((key: string) => {
    forgetFound(key);
    void inDraftQueue((store) => store.remove(key));
  }, [inDraftQueue, forgetFound]);
  /**
   * The drafts of what a canvas holds dropped, as Save and Discard do: this
   * tab's, and the closed tab's it was restored from, if its own has not
   * been written yet to drop that one.
   */
  const clearDrafts = useCallback((s: Surface) => {
    clearDraft(s.mapId);
    if (s.takenFrom) dropDraft(s.takenFrom);
    s.takenFrom = null;
  }, [clearDraft, dropDraft]);
  // The newest draft of the map on screen, this tab's or a closed tab's,
  // looked for as it is shown to the GM. A press of Paint waits for it at
  // most DRAFT_LOOKUP_MS, so Paint is never held up; one found later, behind
  // a large write still under way for instance, is offered at the next press
  // while no canvas has been made on the map since (a canvas made meanwhile
  // keeps such a draft aside as it first writes, and that is offered). A
  // store that takes as long to answer the lookup itself, once its turn has
  // come, does not answer at all: drafts are off for the page.
  const mapIdShown = map?.id ?? null;
  const lookupKey = mapIdShown && isGM && userId && campaignId && drafts ? `${userId}|${campaignId}|${mapIdShown}` : null;
  useEffect(() => {
    if (!lookupKey || !mapIdShown || !userId || !campaignId) return undefined;
    let live = true;
    const madeBefore = canvasesMade.current;
    const waited = setTimeout(() => {
      setFound((now) => (now?.key === lookupKey ? now : { key: lookupKey, header: null }));
    }, DRAFT_LOOKUP_MS);
    const where = { userId, campaignId, mapId: mapIdShown };
    void inDraftQueue(async (store) => {
      let stuck: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          newestDraft(store, tabRef.current, where),
          new Promise<'late'>((resolve) => { stuck = setTimeout(() => resolve('late'), DRAFT_LOOKUP_MS); }),
        ]);
      } finally {
        clearTimeout(stuck);
      }
    }).then((header) => {
      clearTimeout(waited);
      if (header === 'late') {
        console.warn('[paint] The draft store did not answer; no draft is kept on this page.');
        draftsOff.current = true;
      }
      if (!live || canvasesMade.current !== madeBefore) return;
      setFound({ key: lookupKey, header: header === 'late' ? null : header ?? null });
    });
    return () => {
      live = false;
      clearTimeout(waited);
    };
  }, [lookupKey, mapIdShown, userId, campaignId, inDraftQueue]);
  /** Whether the map on screen's draft has been looked for: Paint opens once it has. */
  const draftKnown = lookupKey === null || found?.key === lookupKey;
  const draftFound = lookupKey !== null && found?.key === lookupKey ? found.header : null;
  /** The draft being offered back, while the question is open. */
  const [offer, setOffer] = useState<DraftOffer | null>(null);

  useEffect(() => {
    settingsRef.current = settings;
    if (settings.tool !== 'eyedropper') lastToolRef.current = settings.tool;
  }, [settings]);
  useEffect(() => {
    onRef.current = on;
  }, [on]);

  const show = useCallback((next: Surface | null) => {
    surfaceRef.current = next;
    setSurface(next);
  }, []);

  /**
   * Canvases let go of, whose pixels are freed once the page has rendered
   * without them: until then the map may still be drawn from one, and a
   * canvas 0 pixels wide cannot be drawn.
   */
  const toRelease = useRef<HTMLCanvasElement[]>([]);

  /** Let go of the picture and every undo tile. */
  const dispose = useCallback(() => {
    const s = surfaceRef.current;
    if (!s) return;
    textRef.current = null;
    setTextBox(null);
    (strokeRef.current ?? shapeRef.current)?.step.drop();
    strokeRef.current = null;
    shapeRef.current = null;
    if (selectionRef.current?.lifted) releaseLifted(selectionRef.current.lifted.canvas, clipboardRef.current?.canvas);
    selectionRef.current = null;
    setSelectionShown(false);
    setSelectionUnsaved(false);
    curveRef.current = null;
    s.history.clear();
    s.store.dispose();
    toRelease.current.push(s.canvas);
    show(null);
    waitingRef.current = [];
    markDirty('terrain', 'overlay');
  }, [show, markDirty]);


  const [leftover, setLeftover] = useState<PaintLeftover | null>(null);
  /**
   * Let go of everything but the picture, which stays as `leftover` for the
   * GM to download or discard: its map left the screen without asking.
   */
  const strand = useCallback((s: Surface, reason: PaintLeftover['reason']) => {
    textRef.current = null;
    setTextBox(null);
    (strokeRef.current ?? shapeRef.current)?.step.drop();
    strokeRef.current = null;
    shapeRef.current = null;
    if (selectionRef.current?.lifted) releaseLifted(selectionRef.current.lifted.canvas, clipboardRef.current?.canvas);
    selectionRef.current = null;
    setSelectionShown(false);
    setSelectionUnsaved(false);
    polygonRef.current = null;
    curveRef.current = null;
    s.history.clear();
    s.store.dispose();
    show(null);
    waitingRef.current = [];
    setLeftover((before) => {
      if (before) toRelease.current.push(before.canvas);
      return { mapId: s.mapId, mapName: s.mapName, reason, canvas: s.canvas };
    });
    markDirty('terrain', 'overlay');
  }, [show, markDirty]);

  /**
   * Open Paint on the map on screen, at its squares times its grid size
   * (held to the drawn-map size rule), whatever its picture's own size: a
   * new drawn map's picture is one pixel a square. The picture is drawn in
   * where the map shows it, or a map with none starts blank.
   */
  const open = useCallback((how?: OpenWith): boolean => {
    if (!map || !isGM) return false;
    const held = surfaceRef.current;
    // Paint held over a picture changed elsewhere: asked about first.
    if (held && held.mapId === map.id && (map.imageUrl ?? '') !== held.baseUrl && unsavedWith(held, selectionRef.current)) {
      setAsking(true);
      return false;
    }
    if (held && held.mapId === map.id && (map.imageUrl ?? '') === held.baseUrl) {
      setOn(true);
      onRef.current = true;
      return true;
    }
    if (!opensOn) return false;
    const size = drawnPictureSize(map.width, map.height, map.gridSize);
    // A draft of this map kept from before is offered back first; until it
    // has been looked for, Paint waits (the page opens it once it has).
    if (how === undefined && !(held && held.mapId === map.id)) {
      if (!draftKnown) {
        usePaintStore.getState().openWhenShown(map.id);
        return false;
      }
      if (draftFound) {
        const older = draftFound.baseUrl !== (map.imageUrl ?? '') || !size.fits || draftFound.width !== size.width || draftFound.height !== size.height;
        setOffer({ header: draftFound, older });
        return false;
      }
    }
    if (held) dispose();
    if (!size.fits) {
      refuse(PAINT_TOO_LARGE);
      return false;
    }
    const { width, height } = size;
    const canvas = (make ?? (() => document.createElement('canvas')))();
    canvas.width = width;
    canvas.height = height;
    // Read often: undo's tiles, the fill and the eyedropper read it straight.
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      releaseCanvas(canvas);
      refuse(PAINT_NO_CANVAS);
      return false;
    }
    // Where the map shows the picture. Lining up is not offered for a drawn
    // map, but a script may have lined one up: what is saved is the size of
    // the map, so the squares its picture leaves bare are painted too.
    const placement = placementOf(map);
    if (!ownPicture || placement) {
      // Blank, in the colour the map was made in, as the eraser paints.
      ctx.fillStyle = map.drawnBackground ?? DRAWN_MAP_BACKGROUND;
      ctx.fillRect(0, 0, width, height);
    }
    if (ownPicture) {
      const squares = { width: map.width, height: map.height, gridType: map.gridType, gridSize: size.pixelsPerSquare };
      drawPictureOver(ctx, ownPicture.image, pictureArea(squares, placement, sizeOfPicture(ownPicture.image)), { x: 0, y: 0, w: width, h: height });
    }
    // Each tile as the picture saved had it, as a change first reaches it:
    // every change keeps its tiles before it is made, the fill's included.
    const remember = (tile: TileRect, kept: KeptTile): KeptTile => {
      const at = `${tile.tx},${tile.ty}`;
      const into = made?.asSaved;
      if (into && kept.packed && !into.has(at)) into.set(at, kept.packed);
      return kept;
    };
    const tileStore = createCanvasTileStore(ctx);
    const store: CanvasTileStore = {
      ...tileStore,
      capture: (tile) => remember(tile, tileStore.capture(tile)),
      keep: (tile, pixels) => remember(tile, tileStore.keep(tile, pixels)),
    };
    // The map's own colour: what the eraser paints, and the second colour to
    // start with the first time this map is opened, the GM's after. Kept with
    // a map drawn in CozyVTT; read off the picture's top-left pixel for one
    // drawn before it was kept.
    const background = map.drawnBackground ?? readColour(ctx, 0, 0) ?? DRAWN_MAP_BACKGROUND;
    if (secondStartedFor.current !== map.id) {
      secondStartedFor.current = map.id;
      setSettings((prev) => ({ ...prev, second: background }));
    }
    let made: Surface | null = null;
    const history: PaintHistory<KeptTile> = createPaintHistory(store, {
      width,
      height,
      budgetBytes: PAINT_UNDO_BUDGET_BYTES,
      maxSteps: PAINT_UNDO_STEPS,
      onChange: () => {
        bump();
        // For measuring memory on the dev server; a production build drops console.debug.
        if (import.meta.env.MODE !== 'test') console.debug('[paint] undo', history.counts());
      },
      onTouched: (tiles) => {
        if (made) touched(made, tiles);
      },
    });
    const surface: Surface = {
      mapId: map.id, mapName: map.name, canvas, ctx, history, store, revision: 0, saved: 0,
      // The address of the pixels drawn in; a map started blank, its own.
      baseUrl: ownPicture ? ownPicture.url : map.imageUrl ?? '',
      savingUrl: null,
      changed: new Map(),
      asSaved: new Map(),
      unwritten: new Map(),
      // A draft restored is written again as this tab's own, whole, and the
      // one it came from dropped once that has landed. A draft left from
      // before and not restored is not mixed into this one.
      draftFresh: true,
      takenFrom: how !== undefined && how !== 'fresh' ? how.from : null,
      ownsDraft: false,
      rooms: [],
      roomsSaving: [],
      background,
      mapPx: sizeInPx(map),
    };
    made = surface;
    canvasesMade.current += 1;
    show(surface);
    // A draft's painting, put back over the picture as one change, which
    // Undo takes back: paint not saved, in the draft as the tiles it reached.
    if (how !== undefined && how !== 'fresh') {
      const step = history.begin();
      for (const tile of how.draft) {
        const box = draftTileBox(tile, how.size, { width, height });
        if (box) step.cover(box);
      }
      // A history just made has no undo under way: the change lands at once.
      // The draft's rooms' walls wait for Save again, and go with the restore on Undo.
      const restored = how.walls.length > 0 ? pendingRoom(scaleWalls(how.walls, width / how.size.width, height / how.size.height)) : null;
      if (restored) surface.rooms.push(restored.room);
      let put = 0;
      void step.land(() => {
        put = putDraftTiles(ctx, how.draft, how.size, { width, height }, make);
        if (put > 0) surface.revision += 1;
      }, restored?.note);
      // Nothing of the draft could be read: nothing to undo, or to keep.
      if (put === 0) {
        history.clear();
        surface.changed.clear();
        surface.unwritten.clear();
        surface.rooms = [];
      }
    }
    setOn(true);
    onRef.current = true;
    markDirty('terrain', 'overlay');
    return true;
  }, [map, isGM, opensOn, ownPicture, refuse, make, dispose, show, bump, markDirty, touched, draftKnown, draftFound]);

  /** The latest open, for an answer given after an await, on the map as it is then. */
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  }, [open]);

  /**
   * Paint off. Paint not saved stays on screen, to go on with; with nothing
   * to save, the canvas is let go of once the map's own picture is back.
   */
  const close = useCallback(() => {
    // A line of text being written is painted, as the next press would; a
    // selection is put down; a polygon of three corners or more is closed and
    // a curve waiting to be bent is painted, as Enter does them. A polygon of
    // fewer corners cannot be painted, so it is kept to go on with.
    if (textRef.current) commitTextRef.current();
    endSelectionRef.current();
    const polygon = polygonRef.current;
    if (polygon && polygon.points.length >= 3) finishPolygonRef.current();
    else if (polygon) polygon.cursor = null;
    finishCurveRef.current();
    (strokeRef.current ?? shapeRef.current)?.step.drop();
    strokeRef.current = null;
    shapeRef.current = null;
    // No brush or stamp is left showing where the pointer was.
    hoverRef.current = null;
    stampPressRef.current = null;
    pressingRef.current = null;
    setOn(false);
    onRef.current = false;
    markDirty('overlay');
  }, [markDirty]);

  /** Drop the stroke or shape under way, painting nothing, and let go of the tiles it kept. */
  const dropStroke = useCallback((): boolean => {
    const under = strokeRef.current ?? shapeRef.current;
    if (!under) return false;
    strokeRef.current = null;
    shapeRef.current = null;
    under.step.drop();
    markDirty('overlay');
    return true;
  }, [markDirty]);

  // Another map, or no longer the GM: the picture goes. (Asking first about
  // paint not saved is the page's, before the map changes.)
  const mapId = map?.id ?? null;
  useEffect(() => {
    const s = surfaceRef.current;
    if (s && (s.mapId !== mapId || !isGM)) {
      // Pixels moved or pasted and not yet put down join the painting kept.
      endSelectionRef.current();
      writeDraft(s);
      if (unsavedWith(s, selectionRef.current)) strand(s, isGM ? 'map' : 'not-gm');
      else dispose();
      setOn(false);
      onRef.current = false;
    } else if (!s && on && !isGM) {
      setOn(false);
      onRef.current = false;
    }
  }, [mapId, isGM, on, dispose, writeDraft, strand]);
  // A polygon kept while Mapmaker is put away goes with its map, and with the GM.
  useEffect(() => {
    const polygon = polygonRef.current;
    if (polygon && (polygon.mapId !== mapId || !isGM)) polygonRef.current = null;
  }, [mapId, isGM]);
  // A draft offered for a map no longer on screen, or to a viewer no longer
  // the GM, is no longer asked about: its answer would act on nothing.
  useEffect(() => {
    setOffer((offered) => (offered && (offered.header.mapId !== mapId || !isGM) ? null : offered));
  }, [mapId, isGM]);
  // And when the map goes from the page.
  const leftoverRef = useRef(leftover);
  useEffect(() => {
    leftoverRef.current = leftover;
  }, [leftover]);
  const disposeRef = useRef(dispose);
  useEffect(() => {
    disposeRef.current = dispose;
  }, [dispose]);
  useEffect(() => () => {
    writeDraftRef.current(surfaceRef.current);
    if (draftTimer.current !== null) clearTimeout(draftTimer.current);
    disposeRef.current();
    if (leftoverRef.current) releaseCanvas(leftoverRef.current.canvas);
    for (const canvas of toRelease.current) releaseCanvas(canvas);
    toRelease.current = [];
  }, []);
  // The pixels of a canvas let go of, once this render no longer draws with it.
  const drawnCanvas = surface?.canvas ?? null;
  const leftoverCanvas = leftover?.canvas ?? null;
  useEffect(() => {
    if (toRelease.current.length === 0) return;
    toRelease.current = toRelease.current.filter((canvas) => {
      if (canvas === drawnCanvas || canvas === leftoverCanvas) return true;
      releaseCanvas(canvas);
      return false;
    });
  });

  // What the rest of the page reads.
  const unsaved = paintUnsaved(surface) || selectionUnsaved;
  // The map's picture was changed elsewhere since the canvas was made or
  // last saved: the canvas is no longer what the map shows. The picture a
  // save under way uploaded is this page's own.
  const stale = surface !== null && map !== null && surface.mapId === map.id && (map.imageUrl ?? '') !== surface.baseUrl
    && (map.imageUrl ?? '') !== surface.savingUrl;
  // Paint not saved over a picture changed elsewhere: kept, and the GM is
  // asked what to do with it, here and each time Paint is pressed until
  // they say. With nothing to save, the canvas simply goes.
  const stranded = stale && unsaved;
  useEffect(() => {
    if (!stale) return;
    strokeRef.current?.step.drop();
    shapeRef.current?.step.drop();
    strokeRef.current = null;
    shapeRef.current = null;
    setOn(false);
    onRef.current = false;
    if (stranded) setAsking(true);
    else dispose();
  }, [stale, stranded, dispose]);
  // With nothing to save, the canvas goes once the map's own picture is
  // drawn again (or has failed to load), or at once on a map with none.
  useEffect(() => {
    if (surface && !on && !unsaved && pictureSettled) dispose();
  }, [surface, on, unsaved, pictureSettled, dispose]);
  // The page hidden (another tab or app, a phone's screen off) may not come
  // back: what is new goes into the draft at once. Pixels moved or pasted
  // and not yet put down are put down first, as showing another map does,
  // so the draft holds them; a box chosen and not moved stays as it is.
  useEffect(() => {
    const now = () => {
      const s = surfaceRef.current;
      const selection = selectionRef.current;
      if (s && selection?.mapId === s.mapId && selectionPending(selection)) endSelectionRef.current();
      writeDraft(s);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') now();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', now);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', now);
    };
  }, [writeDraft]);
  const sessionMapId = surface?.mapId ?? null;
  useEffect(() => {
    usePaintStore.getState().setSession(sessionMapId, unsaved);
  }, [sessionMapId, unsaved]);
  useEffect(() => () => usePaintStore.getState().setSession(null, false), []);

  // Development builds: a measurement of what Paint holds.
  useEffect(() => {
    if (!import.meta.env.DEV) return undefined;
    window.cozyPaintStats = () => {
      const s = surfaceRef.current;
      if (!s) return null;
      return {
        pictureWidth: s.canvas.width,
        pictureHeight: s.canvas.height,
        pictureBytes: s.canvas.width * s.canvas.height * 4,
        undo: s.history.counts(),
      };
    };
    return () => {
      delete window.cozyPaintStats;
    };
  }, []);

  /**
   * Land a change whose tiles are kept already, after any undo under way,
   * showing `preview` on the overlay until it is painted.
   */
  const land = useCallback((step: PaintStep, preview: PaintPreview | null, apply: () => void, note?: PaintStepNote) => {
    const s = surfaceRef.current;
    if (!s) return;
    if (preview) waitingRef.current.push(preview);
    void step.land(() => {
      apply();
      s.revision += 1;
    }, note).finally(() => {
      waitingRef.current = waitingRef.current.filter((w) => w !== preview);
      bump();
      markDirty('terrain', 'overlay');
    });
    markDirty('terrain', 'overlay');
  }, [bump, markDirty]);

  /** Paint a lifted stroke into the picture, after any undo under way; its tiles are kept already. */
  const commit = useCallback((stroke: Stroke) => {
    const s = surfaceRef.current;
    if (!s || s.mapId !== stroke.mapId) {
      stroke.step.drop();
      return;
    }
    const points = toPicture(stroke.points, ...xy(s));
    const texture = strokeTexture(stroke);
    const pattern = texture ? texturePattern(s, texture) : null;
    land(stroke.step, strokePreview(s, stroke), () => {
      strokePaint(s.ctx, points, stroke.width, pattern ?? stroke.colour);
    });
  }, [land, xy, texturePattern, strokePreview]);

  /**
   * Fill the area at map pixel `point` with the colour, tile by tile
   * (floodFill.ts): each tile is read off the picture as the fill reaches
   * it, its pixels as they were packed for undo before its first change,
   * and written back. Not while an undo is putting tiles
   * back: the pixels read would be the ones it is replacing. A device that
   * cannot read the picture is told so; a part already filled stays, and
   * Undo takes it back.
   */
  const fillAt = useCallback((point: PaintPoint) => {
    const s = surfaceRef.current;
    if (!s || s.history.busy()) return;
    const look = settingsRef.current;
    const { width, height } = s.canvas;
    // With a texture, each pixel filled takes the tile's pixel at its place.
    const tile = look.texture ? textureTile(s, look.texture, look.colour) : null;
    const texturePixels = tile ? tile.getContext('2d')?.getImageData(0, 0, tile.width, tile.height) ?? null : null;
    const step = s.history.begin();
    let box: PaintBox | null = null;
    let changedTiles = 0;
    try {
      box = floodFillTiled({
        width,
        height,
        tileSize: PAINT_TILE,
        read: (tile) => s.store.read(tile),
        changing: (tile, pixels) => {
          changedTiles += 1;
          step.keep(tile, s.store.keep(tile, pixels));
        },
        write: (tile, pixels) => s.ctx.putImageData(pixels, tile.x, tile.y),
      }, point[0] * xy(s)[0], point[1] * xy(s)[1], hexToRgba(look.colour), Math.round(look.tolerance * 2.55), texturePixels);
    } catch (err) {
      console.warn('[paint] A fill could not read the picture:', errorSummary(err));
      refuse(FILL_TOO_LARGE);
    }
    // Nothing changed: nothing to undo. A fill cut short by a failure keeps what it filled, for Undo.
    if (!box && changedTiles === 0) {
      step.drop();
      return;
    }
    void step.land(() => {
      s.revision += 1;
    }).finally(() => {
      bump();
      markDirty('terrain');
    });
  }, [bump, markDirty, refuse, xy, textureTile]);

  const closeText = useCallback(() => {
    textRef.current = null;
    setTextBox(null);
  }, []);

  const setTextDraft = useCallback((draft: string) => {
    const open = textRef.current;
    if (!open) return;
    textRef.current = { ...open, draft };
    setTextBox({ at: open.at, draft });
  }, []);

  /**
   * Paint the line of text being written, if it has any words, once the
   * app's type has loaded, in the colour, as tall as Draw's labels for the
   * width. Its box closes at once.
   */
  const commitText = useCallback(() => {
    const open = textRef.current;
    closeText();
    const text = open?.draft.trim();
    const s = surfaceRef.current;
    if (!open || !text || !s || s.mapId !== open.mapId) return;
    const look = settingsRef.current;
    const size = labelFontSize(look.width);
    const font = textFont(size);
    const [x, y] = toPicture([open.at], ...xy(s))[0];
    const loaded = typeof document !== 'undefined' && document.fonts ? document.fonts.load(font).catch(() => undefined) : Promise.resolve();
    void loaded.then(() => {
      if (surfaceRef.current !== s) return;
      s.ctx.save();
      s.ctx.font = font;
      const width = s.ctx.measureText(text).width;
      s.ctx.restore();
      const step = s.history.begin();
      step.cover({ x0: x - 2, y0: y - 2, x1: x + width + 2, y1: y + size * 1.4 + 2 });
      land(step, null, () => {
        s.ctx.save();
        try {
          s.ctx.globalAlpha = 1;
          s.ctx.globalCompositeOperation = 'source-over';
          s.ctx.font = font;
          s.ctx.fillStyle = look.colour;
          s.ctx.textBaseline = 'top';
          s.ctx.fillText(text, x, y);
        } finally {
          s.ctx.restore();
        }
      });
    });
  }, [closeText, land, xy]);

  const commitTextRef = useRef(commitText);
  useEffect(() => {
    commitTextRef.current = commitText;
  }, [commitText]);

  /**
   * Save the picture as the map's (savePaint.ts), once any undo under way
   * has landed. What is painted while the save is under way stays not
   * saved: the picture saved is the one as Save was pressed.
   */
  const saveNow = useCallback(async (overwrite: boolean): Promise<boolean> => {
    const s = surfaceRef.current;
    if (!s || !map || !campaignId || savingRef.current || s.mapId !== map.id) return false;
    // A selection moved and not let go is part of the picture saved.
    endSelectionRef.current();
    savingRef.current = true;
    setSaving(true);
    // The tiles painted until the picture is taken go with this save, and
    // come back if it fails; those painted while it is under way stay for
    // the draft after it.
    let taken: { changed: Map<string, TileRect>; unwritten: Map<string, TileRect>; asSaved: Map<string, Uint8Array<ArrayBuffer>>; rooms: PendingRoom[] } | null = null;
    try {
      await s.history.settled();
      // The map as the server has it now: a picture changed elsewhere,
      // which this page may not have been told of yet (its connection was
      // down, or the word is on its way), is asked about first.
      const latest = await mapService.getMap(campaignId, s.mapId);
      const previous = latest.imageUrl ?? '';
      if (previous !== s.baseUrl && !overwrite) {
        if ((map.imageUrl ?? '') !== previous) onMapRead(latest);
        setAsking(true);
        return false;
      }
      const asOf = s.revision;
      // The picture is taken for the PNG now (savePaint makes it first, at
      // once): a tile changed from here on is kept as it is in the picture
      // saved, so a draft after the save holds only what was painted since.
      taken = { changed: s.changed, unwritten: s.unwritten, asSaved: s.asSaved, rooms: s.rooms };
      s.changed = new Map();
      s.asSaved = new Map();
      s.unwritten = new Map();
      s.roomsSaving = s.rooms;
      s.rooms = [];
      const { map: saved, asset } = await savePaint({
        previous,
        makePng: () => pictureToPng(s.canvas),
        previousIsDrawn: () => pictureIsDrawn(previous, campaignId),
        writeOver: async (assetId, png) => {
          const written = await replaceDrawnPicture(png, assetId);
          s.savingUrl = written.imageUrl;
          return written;
        },
        upload: async (png) => {
          const uploaded = await uploadDrawnPicture(png, campaignId);
          s.savingUrl = `/api/assets/maps/${uploaded.id}`;
          return uploaded;
        },
        // The picture saved is the map's own size, so it is stretched over it.
        pointMapAt: (address) => mapService.updateMap(campaignId, s.mapId, { imageUrl: address, imageCellSize: null }),
        sharing: mapsSharing?.(s.mapId, previous) ?? [],
        // The page shows each as the server now has it.
        pointOtherMapAt: (mapId, address) => mapService.updateMap(campaignId, mapId, { imageUrl: address }).then(onMapRead),
        remove: (assetId) => api.deleteAsset(assetId),
      });
      const roomsSaved = taken.rooms;
      taken = null;
      // The rooms' walls, now that their floors are on the map's picture, and
      // before the save counts as done: until they are in, a reload asks and
      // the draft keeps them. A wall the map has already, or a side two rooms
      // share, is added once. One request adds them all; the map skips any
      // it refuses and says which and why. They are placed by the map as the
      // server had it when the picture was pointed, its size and its walls:
      // Edit Map on another device may have changed both during the upload,
      // before this page has heard.
      const [savedWidth, savedHeight] = sizeInPx(saved);
      const onMap: [number, number] = [s.canvas.width / savedWidth, s.canvas.height / savedHeight];
      const walls = wallsToAdd(wallsOnMap(liveWalls(roomsSaved), ...onMap), saved.wallSegments ?? latest.wallSegments ?? []);
      let notAdded: { missed: number; reasons: string[]; mapFull: boolean } | null = null;
      if (walls.length > 0) {
        try {
          const { skipped, total } = await mapService.addWalls(campaignId, s.mapId, walls.map((wall) => ({ ...wall, type: 'wall' as const })));
          if (skipped.length > 0) {
            notAdded = { missed: skipped.length, reasons: skipped.map((skip) => skip.reason), mapFull: total >= MAP_LIMITS.maxWallSegments };
          }
        } catch (err) {
          notAdded = { missed: walls.length, reasons: [apiErrorMessage(err) ?? ''], mapFull: false };
        }
      }
      s.roomsSaving = [];

      if (surfaceRef.current === s) {
        s.saved = asOf;
        s.baseUrl = saved.imageUrl ?? '';
        bump();
      }
      // The draft was of the picture before; what was painted during the
      // save begins a new one, on the picture saved.
      clearDrafts(s);
      s.draftFresh = true;
      if (s.changed.size > 0) touched(s, [...s.changed.values()]);
      setAsking(false);
      onSaved(saved, asset);
      // After the word that it saved, so a wall refused is said last.
      if (notAdded) refuse(roomWallsNotAdded(notAdded.missed, walls.length, notAdded.reasons, notAdded.mapFull));
      return true;
    } catch (err) {
      if (taken) {
        for (const [at, tile] of taken.changed) s.changed.set(at, tile);
        for (const [at, tile] of taken.unwritten) s.unwritten.set(at, tile);
        // Nothing was saved: the tiles as kept before the save stand.
        for (const [at, packed] of taken.asSaved) s.asSaved.set(at, packed);
        s.rooms = [...taken.rooms, ...s.rooms];
      }
      s.roomsSaving = [];
      refuse(err instanceof DrawnPictureRefused ? err.message : apiErrorMessage(err) || 'Could not save the picture. Try again.');
      return false;
    } finally {
      s.savingUrl = null;
      savingRef.current = false;
      setSaving(false);
    }
  }, [map, campaignId, bump, onSaved, onMapRead, mapsSharing, refuse, clearDrafts, touched]);
  /** Save, answering whether it saved; pressed again while one is under way, that one's answer. */
  const save = useCallback((overwrite = false): Promise<boolean> => {
    if (savingRef.current && saveRun.current) return saveRun.current;
    const run = saveNow(overwrite);
    saveRun.current = run;
    void run.finally(() => {
      if (saveRun.current === run) saveRun.current = null;
    });
    return run;
  }, [saveNow]);

  /** Drop what is painted and not saved, with its draft: the picture as saved shows again. */
  const discard = useCallback(() => {
    const s = surfaceRef.current;
    if (!s) return;
    clearDrafts(s);
    polygonRef.current = null;
    setAsking(false);
    setOn(false);
    onRef.current = false;
    dispose();
  }, [clearDrafts, dispose]);

  /** Hand the browser the picture `canvas` holds now as a PNG, named after its map; false when no PNG could be made. */
  const savePicture = useCallback(async (canvas: HTMLCanvasElement, mapName: string): Promise<boolean> => {
    const png = await pictureToPng(canvas);
    if (!png) {
      refuse(PNG_NOT_MADE);
      return false;
    }
    // Tells no failure: the picture is made in the page, and one that is not is told of above.
    saveBlob(`${mapName.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Painting'}.png`, png);
    return true;
  }, [refuse]);

  /**
   * Download the picture being painted, as it is now, painted or not: the
   * way to keep paint that cannot be saved (a picture over the server's
   * limit, the campaign gone, a sign-in that must change first).
   */
  const download = useCallback(async () => {
    const s = surfaceRef.current;
    if (s) await savePicture(s.canvas, mapRef.current?.id === s.mapId ? mapRef.current.name : s.mapName);
  }, [savePicture]);

  /** The painting left behind by a map gone without asking: downloaded as a PNG, then let go of. */
  const downloadLeftover = useCallback(async () => {
    const left = leftoverRef.current;
    if (!left || !(await savePicture(left.canvas, left.mapName))) return;
    setLeftover(null);
    toRelease.current.push(left.canvas);
  }, [savePicture]);
  /** The painting left behind, let go of with its draft. */
  const discardLeftover = useCallback(() => {
    const left = leftoverRef.current;
    if (!left) return;
    clearDraft(left.mapId);
    setLeftover(null);
    toRelease.current.push(left.canvas);
  }, [clearDraft]);

  /** The GM's answer about paint not saved over a picture changed elsewhere. */
  const answer = useCallback((choice: 'save' | 'discard' | 'later') => {
    setAsking(false);
    if (choice === 'save') void save(true);
    else if (choice === 'discard') {
      const s = surfaceRef.current;
      if (s) clearDrafts(s);
      polygonRef.current = null;
      dispose();
    }
  }, [save, dispose, clearDrafts]);

  /**
   * The GM's answer to the draft offered back: Restore opens Paint with its
   * tiles put back, Discard drops it and opens Paint on the picture as it
   * is, and Not now leaves both as they are.
   */
  const answerOffer = useCallback(async (choice: 'restore' | 'discard' | 'later') => {
    const offered = offer;
    setOffer(null);
    if (!offered || choice === 'later' || !map || map.id !== offered.header.mapId) return;
    if (choice === 'discard') {
      dropDraft(offered.header.key);
      open('fresh');
      return;
    }
    const tiles = await inDraftQueue((store) => store.tiles(offered.header.key));
    // The map on screen changed while the draft was read: nothing to restore it on.
    if (mapRef.current?.id !== offered.header.mapId) return;
    if (!tiles) {
      refuse('Your draft could not be read from this browser.');
      return;
    }
    openRef.current({ draft: tiles, from: offered.header.key, size: { width: offered.header.width, height: offered.header.height }, walls: offered.header.walls ?? [] });
  }, [offer, map, dropDraft, open, inDraftQueue, refuse]);

  /** The eyedropper: the colour of the pixel at map pixel `point` becomes the colour, and the tool before comes back. */
  const pickAt = useCallback((point: PaintPoint) => {
    const s = surfaceRef.current;
    if (!s) return;
    const [x, y] = toPicture([point], ...xy(s))[0];
    const colour = readColour(s.ctx, x, y);
    setSettings((prev) => ({ ...prev, ...(colour ? { colour } : {}), tool: lastToolRef.current }));
  }, [xy]);

  /** Paint a lifted shape into the picture, as a stroke is. */
  const commitShape = useCallback((under: ShapeUnderWay) => {
    const s = surfaceRef.current;
    if (!s || s.mapId !== under.mapId) {
      under.step.drop();
      return;
    }
    const shape = scaleShape(under.shape, ...xy(s));
    // A room's walls wait for Save, and go with its floor on Undo.
    let note: PaintStepNote | undefined;
    if (under.room) {
      const m = mapRef.current;
      const box = m && roomBox(under.shape.from, under.shape.to, m.gridSize, ...sizeInPx(m));
      if (box) {
        const pending = pendingRoom(scaleWalls(roomWalls(box), ...xy(s)));
        s.rooms.push(pending.room);
        note = pending.note;
      }
    }
    const texture = shapeTexture(shape);
    const fill = texture ? texturePattern(s, texture) : null;
    land(under.step, shapePreview(s, under.shape), () => drawShape(s.ctx, shape, fill), note);
  }, [land, xy, texturePattern, shapePreview]);

  /** Paint a shape finished in map pixels as one change, its tiles kept as they are now. */
  const paintShape = useCallback((mapId: string, shape: PaintShape) => {
    const s = surfaceRef.current;
    if (!s || s.mapId !== mapId) return;
    const step = s.history.begin();
    step.cover(shapeBox(scaleShape(shape, ...xy(s))));
    commitShape({ mapId, step, shape });
  }, [commitShape, xy]);

  /** Close the polygon being clicked out and paint it, once it has three corners; fewer, and it is let go. */
  const finishPolygon = useCallback(() => {
    const polygon = polygonRef.current;
    polygonRef.current = null;
    if (!polygon) return;
    markDirty('overlay');
    if (polygon.points.length < 3) return;
    const look = settingsRef.current;
    const s = surfaceRef.current;
    if (!s) return;
    paintShape(polygon.mapId, {
      kind: 'polygon', from: polygon.points[0], to: polygon.points[polygon.points.length - 1], points: polygon.points,
      width: look.width / xy(s)[0], colour: look.colour, second: look.second, style: look.style, ...(look.texture ? { texture: look.texture } : {}),
    });
  }, [markDirty, paintShape, xy]);

  /** Paint the curve waiting to be bent, as it is now. */
  const finishCurve = useCallback(() => {
    const curve = curveRef.current;
    curveRef.current = null;
    if (!curve) return;
    markDirty('overlay');
    paintShape(curve.mapId, curve.shape);
  }, [markDirty, paintShape]);

  useEffect(() => {
    finishPolygonRef.current = finishPolygon;
    finishCurveRef.current = finishCurve;
  }, [finishPolygon, finishCurve]);

  // Another tool chosen: a polygon not closed and a curve not bent are let go.
  useEffect(() => {
    if (settings.tool !== 'polygon') polygonRef.current = null;
    if (settings.tool !== 'curve') curveRef.current = null;
  }, [settings.tool]);

  /** Paint the stamp chosen where map pixel `point` puts it (paintStamps.ts), as one change. */
  const stampAt = useCallback((point: PaintPoint) => {
    const s = surfaceRef.current;
    const m = mapRef.current;
    if (!s || !m || m.id !== s.mapId) return;
    const look = settingsRef.current;
    const [cx, cy] = stampCentre(look.stamp, look.turn, point, m.gridSize, ...sizeInPx(m), look.stampSnap, look.stampSize);
    const [sx, sy] = xy(s);
    const reach = gridSquaresToPx(stampReach(look.stamp, look.stampSize), m.gridSize);
    const box = { x0: Math.floor((cx - reach) * sx), y0: Math.floor((cy - reach) * sy), x1: Math.ceil((cx + reach) * sx), y1: Math.ceil((cy + reach) * sy) };
    const step = s.history.begin();
    step.cover(box);
    land(step, null, () => drawStamp(s.ctx, {
      kind: look.stamp, cx: cx * sx, cy: cy * sy, size: gridSquaresToPx(look.stampSize, m.gridSize) * sx, turn: look.turn, colour: look.colour, second: look.second,
      // The outline a one-square stamp has, whatever the size.
      lineWidth: Math.max(1, gridSquaresToPx(1, m.gridSize) * sx * 0.06),
    }));
  }, [land, xy]);

  /** A box in map pixels as whole picture pixels; cut at the picture's edge when `onPicture`. */
  const pictureBoxOf = useCallback((s: Surface, box: SelectBox, onPicture: boolean): PaintBox => {
    const [sx, sy] = xy(s);
    const found = { x0: Math.floor(box.x0 * sx), y0: Math.floor(box.y0 * sy), x1: Math.ceil(box.x1 * sx), y1: Math.ceil(box.y1 * sy) };
    if (!onPicture) return found;
    return { x0: Math.max(0, found.x0), y0: Math.max(0, found.y0), x1: Math.min(s.canvas.width, found.x1), y1: Math.min(s.canvas.height, found.y1) };
  }, [xy]);

  /** A copy of the picture's pixels under `box`, at the picture's own size; null for none. */
  const copyOut = useCallback((s: Surface, box: SelectBox): HTMLCanvasElement | null => {
    const from = pictureBoxOf(s, box, true);
    const width = from.x1 - from.x0;
    const height = from.y1 - from.y0;
    if (width < 1 || height < 1) return null;
    const canvas = (make ?? (() => document.createElement('canvas')))();
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(s.canvas, from.x0, from.y0, width, height, 0, 0, width, height);
    return canvas;
  }, [make, pictureBoxOf]);

  /** Lift the selection's pixels off the picture, to move or resize them; the picture is unchanged until they are put down. */
  const lift = useCallback((s: Surface, selection: Selection) => {
    if (selection.lifted || !selection.box) return;
    const canvas = copyOut(s, selection.box);
    if (canvas) selection.lifted = { canvas, from: selection.box, hole: s.background };
  }, [copyOut]);

  /**
   * Let the selection go. Pixels lifted are put down where it is now, the
   * box they came from painted in the map's own colour, as one change Undo
   * takes back; with `place` false they are let go of, the picture as it was.
   */
  const endSelection = useCallback((place = true) => {
    const selection = selectionRef.current;
    selectionRef.current = null;
    if (!selection) return;
    setSelectionShown(false);
    setSelectionUnsaved(false);
    markDirty('overlay');
    const s = surfaceRef.current;
    const lifted = selection.lifted;
    // Its pixels are let go of once they are put down, or at once when they are not.
    const letGo = () => { if (lifted) releaseLifted(lifted.canvas, clipboardRef.current?.canvas); };
    if (!place || !lifted || !selection.box || !s || s.mapId !== selection.mapId) {
      letGo();
      return;
    }
    const to = pictureBoxOf(s, selection.box, false);
    const from = lifted.from ? pictureBoxOf(s, lifted.from, true) : null;
    const same = (a: PaintBox, b: PaintBox) => a.x0 === b.x0 && a.y0 === b.y0 && a.x1 === b.x1 && a.y1 === b.y1;
    // Lifted and put back as it was: nothing changed.
    if (from && same(from, to)) {
      letGo();
      return;
    }
    const step = s.history.begin();
    if (from) step.cover(from);
    step.cover(to);
    land(step, null, () => {
      if (from) {
        s.ctx.fillStyle = lifted.hole;
        s.ctx.fillRect(from.x0, from.y0, from.x1 - from.x0, from.y1 - from.y0);
      }
      s.ctx.drawImage(lifted.canvas, to.x0, to.y0, to.x1 - to.x0, to.y1 - to.y0);
      // Redo puts back the tiles kept, not this drawing, so the pixels are done with.
      letGo();
    });
  }, [markDirty, land, pictureBoxOf]);
  useEffect(() => {
    endSelectionRef.current = endSelection;
  }, [endSelection]);

  /** Keep the selection's pixels for Paste: as lifted, or as the picture has them. */
  const copySelection = useCallback(() => {
    const s = surfaceRef.current;
    const selection = selectionRef.current;
    if (!s || !selection?.box || selection.mapId !== s.mapId) return;
    const canvas = selection.lifted ? selection.lifted.canvas : copyOut(s, selection.box);
    if (!canvas) return;
    // The copy this one replaces is let go of, unless the selection is still lifting it.
    const before = clipboardRef.current?.canvas;
    if (before && before !== canvas && before !== selection.lifted?.canvas) releaseCanvas(before);
    clipboardRef.current = { canvas, box: selection.box };
    setCanPaste(true);
  }, [copyOut]);

  /**
   * Paint the selection over with the map's own colour, as one change; with
   * pixels lifted, they are let go of and the box they came from is
   * painted over (nothing, for a paste).
   */
  const removeSelection = useCallback(() => {
    const s = surfaceRef.current;
    const selection = selectionRef.current;
    selectionRef.current = null;
    // Lifted pixels are not put down, so they are let go of; a cut's copy is kept.
    if (selection?.lifted) releaseLifted(selection.lifted.canvas, clipboardRef.current?.canvas);
    setSelectionShown(false);
    setSelectionUnsaved(false);
    markDirty('overlay');
    if (!s || !selection?.box || selection.mapId !== s.mapId) return;
    const area = selection.lifted ? selection.lifted.from : selection.box;
    if (!area) return;
    const colour = selection.lifted ? selection.lifted.hole : s.background;
    const box = pictureBoxOf(s, area, true);
    const step = s.history.begin();
    step.cover(box);
    land(step, null, () => {
      s.ctx.fillStyle = colour;
      s.ctx.fillRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
    });
  }, [markDirty, land, pictureBoxOf]);

  const cutSelection = useCallback(() => {
    copySelection();
    removeSelection();
  }, [copySelection, removeSelection]);

  /** Put what was copied down as a new selection, lifted, a square right and down from where it was copied, to drag into place. */
  const pasteSelection = useCallback(() => {
    const s = surfaceRef.current;
    const clip = clipboardRef.current;
    const m = mapRef.current;
    if (!s || !clip || !m || m.id !== s.mapId) return;
    endSelection();
    selectionRef.current = {
      mapId: s.mapId,
      box: pastedBox(clip.box, m.gridSize, ...sizeInPx(m)),
      drag: null,
      lifted: { canvas: clip.canvas, from: null, hole: '' },
    };
    setSelectionShown(true);
    setSelectionUnsaved(true);
    setSettings((prev) => ({ ...prev, tool: 'select' }));
    markDirty('overlay');
  }, [endSelection, markDirty]);

  /** Select the whole picture. */
  const selectAll = useCallback(() => {
    const s = surfaceRef.current;
    const m = mapRef.current;
    if (!s || !m || m.id !== s.mapId) return;
    endSelection();
    const [x1, y1] = sizeInPx(m);
    selectionRef.current = { mapId: s.mapId, box: { x0: 0, y0: 0, x1, y1 }, drag: null, lifted: null };
    setSelectionShown(true);
    setSelectionUnsaved(false);
    setSettings((prev) => ({ ...prev, tool: 'select' }));
    markDirty('overlay');
  }, [endSelection, markDirty]);

  // Another tool chosen: the selection is put down.
  useEffect(() => {
    if (settings.tool !== 'select') endSelectionRef.current();
  }, [settings.tool]);
  // A new tool, width, stamp or colour: what shows under the pointer is drawn as it now is.
  useEffect(() => {
    markDirty('overlay');
  }, [settings, markDirty]);

  const step = useCallback((direction: 'undo' | 'redo') => {
    const s = surfaceRef.current;
    if (!s) return;
    dropStroke();
    // Undo with pixels lifted puts them back where they were, and undoes nothing else.
    const selection = selectionRef.current;
    selectionRef.current = null;
    if (selection) {
      setSelectionShown(false);
      setSelectionUnsaved(false);
      markDirty('overlay');
      if (selection.lifted) releaseLifted(selection.lifted.canvas, clipboardRef.current?.canvas);
    }
    if (selection?.lifted && direction === 'undo') return;
    void s.history[direction]().then((done) => {
      if (!done || surfaceRef.current !== s) return;
      s.revision += 1;
      bump();
      markDirty('terrain', 'overlay');
    });
  }, [bump, markDirty, dropStroke]);
  const undo = useCallback(() => step('undo'), [step]);
  const redo = useCallback(() => step('redo'), [step]);


  // The window losing focus drops a stroke, as the browser taking the pointer does.
  useEffect(() => {
    const onBlur = () => {
      dropStroke();
    };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, [dropStroke]);

  const tool: MapTool = {
    down(at: PointerAt) {
      const s = surfaceRef.current;
      if (!onRef.current || !s || !map || s.mapId !== map.id) return false;
      const look = settingsRef.current;
      dropStroke();
      const point: PaintPoint = [at.mapPx.x, at.mapPx.y];
      if (look.tool === 'select') {
        if (textRef.current) commitText();
        const selection = selectionRef.current?.mapId === s.mapId ? selectionRef.current : null;
        // A corner is within reach of a finger further than of a mouse.
        const reach = (at.via === 'mouse' ? 10 : 22) / mapControls.zoom;
        const handle = selection?.box ? handleAt(selection.box, point, reach) : null;
        if (selection?.box && handle) {
          lift(s, selection);
          selection.drag = { kind: 'resize', handle, start: selection.box };
        } else if (selection?.box && isInside(selection.box, point)) {
          lift(s, selection);
          selection.drag = { kind: 'move', from: point, start: selection.box };
        } else {
          endSelection();
          selectionRef.current = { mapId: s.mapId, box: null, drag: { kind: 'mark', from: point }, lifted: null };
        }
        markDirty('overlay');
        return true;
      }
      if (TAP_TOOLS.has(look.tool)) {
        // A finger's drag moves the map, or slides Stamp's stamp; a tap or a click acts.
        // A line of text being written is painted as the next press lands.
        if (textRef.current) commitText();
        if (at.via === 'drag' && look.tool === 'stamp') {
          stampPressRef.current = { mapId: s.mapId, at: point };
          hoverRef.current = null;
          markDirty('overlay');
        }
        else if (at.via === 'drag') mapControls.startDrag(at.e);
        else if (look.tool === 'fill') fillAt(point);
        else if (look.tool === 'stamp') stampAt(point);
        else if (look.tool === 'polygon') {
          const corner = look.snap ? snapToSquares(point, map.gridSize) : point;
          const polygon = polygonRef.current?.mapId === s.mapId ? polygonRef.current : null;
          // A press on the first corner, within reach of a finger or a mouse, closes it.
          const reach = (at.via === 'mouse' ? 10 : 22) / mapControls.zoom;
          if (polygon && polygon.points.length >= 3 && Math.hypot(corner[0] - polygon.points[0][0], corner[1] - polygon.points[0][1]) <= reach) finishPolygon();
          else if (polygon) polygon.points.push(corner);
          else polygonRef.current = { mapId: s.mapId, points: [corner], cursor: null };
          markDirty('overlay');
        }
        else if (look.tool === 'eyedropper') pickAt(point);
        else if (look.tool === 'text') {
          textRef.current = { at: point, draft: '', mapId: s.mapId };
          setTextBox({ at: point, draft: '' });
        }
        return true;
      }
      if (look.tool === 'curve') {
        // A curve waiting to be bent: this drag bends it.
        const curve = curveRef.current?.mapId === s.mapId ? curveRef.current : null;
        if (curve) {
          curve.bending = true;
          curve.shape = { ...curve.shape, control: point };
          markDirty('overlay');
          return true;
        }
        const from = look.snap ? snapToSquares(point, map.gridSize) : point;
        shapeRef.current = {
          mapId: s.mapId,
          step: s.history.begin(),
          shape: { kind: 'curve', from, to: from, control: from, width: look.width / xy(s)[0], colour: look.colour, second: look.second, style: 'outline' },
        };
        markDirty('overlay');
        return true;
      }
      if (isShapeTool(look.tool)) {
        const from = look.snap ? snapToSquares(point, map.gridSize) : point;
        shapeRef.current = {
          mapId: s.mapId,
          step: s.history.begin(),
          shape: { kind: look.tool, from, to: from, width: look.width / xy(s)[0], colour: look.colour, second: look.second, style: look.style, ...(look.texture && look.tool !== 'line' ? { texture: look.texture } : {}) },
        };
        markDirty('overlay');
        return true;
      }
      if (look.tool === 'room') {
        // A rectangle outlined in the colour and filled with the second, on the grid's corners.
        const from = gridCorner(point, map.gridSize, ...sizeInPx(map));
        shapeRef.current = {
          mapId: s.mapId,
          step: s.history.begin(),
          shape: { kind: 'rect', from, to: from, width: look.width / xy(s)[0], colour: look.colour, second: look.second, style: 'both', ...(look.texture ? { texture: look.texture } : {}) },
          room: true,
        };
        markDirty('overlay');
        return true;
      }
      const step = s.history.begin();
      step.cover(strokeBox(toPicture([point], ...xy(s)), look.width));
      // The eraser is a brush of the map's own colour.
      const colour = look.tool === 'eraser' ? s.background : look.colour;
      strokeRef.current = { mapId: s.mapId, colour, width: look.width, points: [point], step, ...(look.tool === 'brush' && look.texture ? { texture: look.texture } : {}) };
      markDirty('overlay');
      return true;
    },
    move(at: PointerAt) {
      if (!onRef.current) return false;
      const selection = selectionRef.current;
      if (selection?.drag && map) {
        const point: PaintPoint = [at.mapPx.x, at.mapPx.y];
        const drag = selection.drag;
        if (drag.kind === 'mark') selection.box = selectedBox(drag.from, point, ...sizeInPx(map));
        else if (drag.kind === 'move') selection.box = movedBox(drag.start, point[0] - drag.from[0], point[1] - drag.from[1]);
        else selection.box = resizedBox(drag.start, drag.handle, point);
        markDirty('overlay');
        return true;
      }
      const under = shapeRef.current;
      if (under) {
        const look = settingsRef.current;
        const point: PaintPoint = [at.mapPx.x, at.mapPx.y];
        let to: PaintPoint = look.snap && map ? snapToSquares(point, map.gridSize) : point;
        if (under.room && map) to = gridCorner(point, map.gridSize, ...sizeInPx(map));
        if (under.shape.kind === 'line' && (look.straight || at.e.shiftKey)) to = stepAngle(under.shape.from, to);
        under.shape = { ...under.shape, to };
        // A curve is drawn straight until it is bent.
        if (under.shape.kind === 'curve') under.shape = { ...under.shape, control: [(under.shape.from[0] + to[0]) / 2, (under.shape.from[1] + to[1]) / 2] };
        // The tiles the shape reaches as it grows, kept as they are before it lands.
        const s = surfaceRef.current;
        if (s) under.step.cover(shapeBox(scaleShape(under.shape, ...xy(s))));
        markDirty('overlay');
        return true;
      }
      const stroke = strokeRef.current;
      if (stroke) {
        const point: PaintPoint = [at.mapPx.x, at.mapPx.y];
        const last = stroke.points[stroke.points.length - 1];
        if (!stillPoint(last, point)) {
          stroke.points.push(point);
          // The tiles this piece of the stroke reaches, kept as they are before it lands.
          const s = surfaceRef.current;
          if (s) stroke.step.cover(strokeBox(toPicture([last, point], ...xy(s)), stroke.width));
        }
        markDirty('overlay');
        return true;
      }
      const curve = curveRef.current;
      if (curve?.bending) {
        curve.shape = { ...curve.shape, control: [at.mapPx.x, at.mapPx.y] };
        markDirty('overlay');
        return true;
      }
      const stampPress = stampPressRef.current;
      if (stampPress) {
        stampPress.at = [at.mapPx.x, at.mapPx.y];
        markDirty('overlay');
        return true;
      }
      // A mouse or a pen over the map: the stamp a click would paint, or the brush, follows it.
      if (HOVER_TOOLS.has(settingsRef.current.tool) && at.via === 'mouse' && map) {
        hoverRef.current = { mapId: map.id, at: [at.mapPx.x, at.mapPx.y] };
        markDirty('overlay');
      }
      // A polygon being clicked out follows the pointer to its next corner.
      const polygon = polygonRef.current;
      if (polygon && at.via === 'mouse' && map) {
        const point: PaintPoint = [at.mapPx.x, at.mapPx.y];
        polygon.cursor = settingsRef.current.snap ? snapToSquares(point, map.gridSize) : point;
        markDirty('overlay');
      }
      // No press: the right button's pan goes on, and no token is hovered.
      mapControls.handleDrag(at.e);
      if (mapControls.isDragging) markDirty('terrain', 'tokens', 'overlay');
      return true;
    },
    up() {
      const stampPress = stampPressRef.current;
      if (stampPress) {
        stampPressRef.current = null;
        stampAt(stampPress.at);
        markDirty('overlay');
        return;
      }
      if (curveRef.current?.bending) {
        finishCurve();
        return;
      }
      const selection = selectionRef.current;
      if (selection?.drag) {
        selection.drag = null;
        if (!selection.box) selectionRef.current = null;
        setSelectionShown(selectionRef.current !== null);
        setSelectionUnsaved(selectionPending(selectionRef.current));
        markDirty('overlay');
        return;
      }
      const under = shapeRef.current;
      if (under) {
        shapeRef.current = null;
        const { from, to } = under.shape;
        // A shape of no size paints nothing, nor a room with no width or no height.
        if ((from[0] === to[0] && from[1] === to[1]) || (under.room && (from[0] === to[0] || from[1] === to[1]))) {
          under.step.drop();
          markDirty('overlay');
          return;
        }
        // A curve waits for a second drag to bend it; its tiles are kept again when it is painted.
        if (under.shape.kind === 'curve') {
          under.step.drop();
          curveRef.current = { mapId: under.mapId, shape: under.shape, bending: false };
          markDirty('overlay');
          return;
        }
        commitShape(under);
        return;
      }
      const stroke = strokeRef.current;
      if (!stroke) return;
      strokeRef.current = null;
      commit(stroke);
    },
    cancel() {
      dropStroke();
      if (stampPressRef.current) {
        stampPressRef.current = null;
        markDirty('overlay');
      }
      // What the press changed is put back: a box being marked goes, one
      // being moved or resized goes back where the press found it.
      const selection = selectionRef.current;
      if (selection?.drag) {
        if (selection.drag.kind === 'mark') selectionRef.current = null;
        else selection.box = selection.drag.start;
        selection.drag = null;
        setSelectionShown(selectionRef.current !== null);
        setSelectionUnsaved(selectionPending(selectionRef.current));
        markDirty('overlay');
      }
      // A curve being bent is left straight, waiting to be bent again.
      const curve = curveRef.current;
      if (curve?.bending) {
        curve.bending = false;
        curve.shape = { ...curve.shape, control: undefined };
        markDirty('overlay');
      }
    },
    leave() {
      if (hoverRef.current) {
        hoverRef.current = null;
        markDirty('overlay');
      }
    },
    press(at: PointerAt | null) {
      const pressing = pressingRef.current;
      if (at && onRef.current && map) {
        const point: PaintPoint = [at.mapPx.x, at.mapPx.y];
        pressingRef.current = { mapId: map.id, at: point };
      } else if (pressing) {
        pressingRef.current = null;
      } else {
        return;
      }
      markDirty('overlay');
    },
    escape() {
      if (dropStroke()) return true;
      if (onRef.current && (polygonRef.current || curveRef.current)) {
        polygonRef.current = null;
        curveRef.current = null;
        markDirty('overlay');
        return true;
      }
      if (selectionRef.current) {
        endSelection();
        return true;
      }
      if (textRef.current) {
        closeText();
        return true;
      }
      if (onRef.current) {
        close();
        return true;
      }
      return false;
    },
  };

  /**
   * A key while Paint is on: Ctrl+Z and Ctrl+Y (or Ctrl+Shift+Z) undo and
   * redo a stroke; on the map, [ and ] change the width and a tool's letter
   * (B, E) chooses it.
   * Every other key a map tool takes (the arrows, Delete, Backspace, Enter,
   * Ctrl+A, comma and full stop) is Paint's too, and does nothing, so no
   * token or wall moves, turns or goes while it is on. True when the key
   * was Paint's. `onMap`: the map's focus stop has the keyboard.
   */
  const key = (e: KeyboardEvent, onMap: boolean): boolean => {
    if (!onRef.current) return false;
    const ctrl = e.ctrlKey || e.metaKey;
    const letter = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (ctrl && !e.altKey && letter === 'z' && !e.shiftKey) {
      e.preventDefault();
      undo();
      return true;
    }
    if (ctrl && !e.altKey && (letter === 'y' || (letter === 'z' && e.shiftKey))) {
      e.preventDefault();
      redo();
      return true;
    }
    // A polygon's and a curve's keys, on the map: Enter finishes, Backspace takes the last corner back.
    if (onMap && e.key === 'Enter' && (polygonRef.current || curveRef.current)) {
      e.preventDefault();
      if (polygonRef.current) finishPolygon();
      else finishCurve();
      return true;
    }
    if (onMap && e.key === 'Backspace' && polygonRef.current) {
      e.preventDefault();
      polygonRef.current.points.pop();
      if (polygonRef.current.points.length === 0) polygonRef.current = null;
      markDirty('overlay');
      return true;
    }
    // Select's keys, on the map: Delete paints over, Enter lets go, and copy, cut, paste and select all.
    const selected = selectionRef.current !== null;
    if (onMap && selected && (e.key === 'Delete' || e.key === 'Backspace')) {
      e.preventDefault();
      removeSelection();
      return true;
    }
    if (onMap && selected && e.key === 'Enter') {
      endSelection();
      return true;
    }
    if (onMap && ctrl && !e.altKey && !e.shiftKey) {
      const act = letter === 'c' && selected ? copySelection
        : letter === 'x' && selected ? cutSelection
          : letter === 'v' && clipboardRef.current ? pasteSelection
            : letter === 'a' ? selectAll : null;
      if (act) {
        e.preventDefault();
        act();
        return true;
      }
    }
    if (ctrl && letter === 'a') return true;
    if (isArrowKey(e.key) || e.key === 'Delete' || e.key === 'Backspace') return true;
    const action = mapKeyAction(e);
    if (action?.kind === 'turn') {
      if (onMap) {
        e.preventDefault();
        setSettings((prev) => ({ ...prev, width: nextWidth(prev.width, action.step) }));
      }
      return true;
    }
    if (action && action.kind !== 'shortcuts') return true;
    const chosen = onMap && !ctrl && !e.altKey ? TOOL_KEYS.get(letter) : undefined;
    if (chosen) {
      setSettings((prev) => ({ ...prev, tool: chosen }));
      return true;
    }
    return false;
  };

  /** The strokes and shapes under way, in map pixels, for the overlay. */
  const inProgress = useCallback((): PaintPreview[] => {
    const s = surfaceRef.current;
    if (!s) return [];
    const shown: PaintPreview[] = [...waitingRef.current];
    const stroke = strokeRef.current;
    if (stroke) shown.push(strokePreview(s, stroke));
    if (shapeRef.current) shown.push(shapePreview(s, shapeRef.current.shape));
    const polygon = polygonRef.current;
    if (polygon && polygon.mapId === s.mapId && onRef.current) {
      const look = settingsRef.current;
      const points = polygon.cursor ? [...polygon.points, polygon.cursor] : polygon.points;
      const shape: PaintShape = { kind: 'polygon', from: points[0], to: points[points.length - 1], points, width: look.width / xy(s)[0], colour: look.colour, second: look.second, style: 'outline' };
      shown.push(shapePreview(s, shape));
    }
    if (curveRef.current && curveRef.current.mapId === s.mapId) shown.push(shapePreview(s, curveRef.current.shape));
    const stampAtPointer = stampPressRef.current ?? pressingRef.current ?? hoverRef.current;
    const m = mapRef.current;
    if (stampAtPointer && stampAtPointer.mapId === s.mapId && m && settingsRef.current.tool === 'stamp') {
      const look = settingsRef.current;
      const [cx, cy] = stampCentre(look.stamp, look.turn, stampAtPointer.at, m.gridSize, ...sizeInPx(m), look.stampSnap, look.stampSize);
      shown.push({
        kind: 'stamp',
        // In map pixels, as stampAt paints it in the picture's.
        place: { kind: look.stamp, cx, cy, size: gridSquaresToPx(look.stampSize, m.gridSize), turn: look.turn, colour: look.colour, second: look.second, lineWidth: Math.max(1, gridSquaresToPx(0.06, m.gridSize)) },
      });
    }
    // The brush where it is: under a stroke's last point while one is painted, a finger's too, else where it hovers.
    const tool = settingsRef.current.tool;
    const brushAt = stroke ? stroke.points[stroke.points.length - 1] : hoverRef.current?.mapId === s.mapId ? hoverRef.current.at : null;
    if (brushAt && (tool === 'brush' || tool === 'eraser')) {
      const look = settingsRef.current;
      const [sx] = xy(s);
      const eraser = tool === 'eraser';
      const texture = !eraser ? look.texture : null;
      shown.push({
        kind: 'brush',
        at: brushAt,
        radius: look.width / sx / 2,
        colour: eraser ? s.background : look.colour,
        tile: previewTile(s, texture ? { kind: texture, colour: look.colour } : null),
        eraser,
        pixel: 1 / mapControls.zoom,
      });
    }
    const selection = selectionRef.current;
    if (selection?.box && selection.mapId === s.mapId) {
      shown.push({
        kind: 'selection',
        box: selection.box,
        hole: selection.lifted?.from ? { box: selection.lifted.from, colour: selection.lifted.hole } : null,
        lifted: selection.lifted?.canvas ?? null,
        pixel: 1 / mapControls.zoom,
      });
    }
    return shown;
  }, [xy, mapControls.zoom, previewTile, strokePreview, shapePreview]);

  const source = surface && map && surface.mapId === map.id && !stale ? surface.canvas : null;

  return {
    /** Paint is on. */
    on,
    open,
    close,
    /** The picture to draw the map with: the one being painted, while there is one for the map on screen and it is still the map's. */
    source,
    /** Picture pixels to a map pixel across: a text box is shown as tall as it is painted. */
    scale: surface && map ? surface.canvas.width / sizeInPx(map)[0] : 1,
    /** Paint is on, or holds paint not saved over the map's picture: the page lets go of its own decoded picture meanwhile. */
    holdsPicture: surface !== null && !stale && (on || unsaved),
    /** Paint not saved is held over a picture changed elsewhere: Paint stays offered, to ask about it. */
    stranded,
    /**
     * Paint is offered to the GM, and open() opens: on the map's own picture,
     * or blank, or on the canvas held for the map; or to ask about paint held
     * over a picture changed elsewhere.
     */
    offered: isGM && map !== null && (stranded || source !== null || opensOn),
    /** The question about it is open. */
    asking,
    answer,
    tool,
    key,
    inProgress,
    /** Select's actions, for the panel's buttons. */
    selection: {
      has: selectionShown,
      canPaste,
      copy: copySelection,
      cut: cutSelection,
      paste: pasteSelection,
      remove: removeSelection,
      selectAll,
    } satisfies PaintSelectionActions,
    settings,
    setSettings,
    /** The line of text being written, and its box's actions. */
    textBox,
    setTextDraft,
    commitText,
    cancelText: closeText,
    /** Whether a text box is open now, for the canvas, which keeps the focus off the map while it is. */
    textOpen: () => textRef.current !== null,
    undo,
    redo,
    save,
    /** A save is under way. */
    saving,
    // Undo with pixels moved or pasted puts them back.
    canUndo: (surface?.history.canUndo() ?? false) || selectionUnsaved,
    canRedo: surface?.history.canRedo() ?? false,
    /** Paint on the map that is not saved. */
    unsaved,
    /** Paint not saved now, read as it is, for a question asked after an await. */
    isUnsaved: () => unsavedWith(surfaceRef.current, selectionRef.current),
    /** Settles once a save under way has, at once with none. */
    whenSaved: (): Promise<unknown> => saveRun.current ?? Promise.resolve(),
    discard,
    download,
    /** Paint not saved left behind by a map gone without asking, and what the GM may do with it. */
    leftover,
    downloadLeftover,
    discardLeftover,
    /** The draft of the map on screen has been looked for, so Paint can open. */
    ready: draftKnown,
    /** A draft offered back as Paint opens, while the question is open, and the GM's answer to it. */
    offer,
    answerOffer,
  };
}

export type PaintSurface = ReturnType<typeof usePaintSurface>;
