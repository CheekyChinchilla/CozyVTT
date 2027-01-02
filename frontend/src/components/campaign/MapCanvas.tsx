// ============================================
// Map Canvas Component
// HTML Canvas-based map viewer with zoom/pan controls
// ============================================

import { useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState, useCallback, useMemo } from 'react';
import { ZoomIn, ZoomOut, Maximize2, Grid3x3, Palette, Ghost, Ruler, Zap, MapPin, Pencil, Paintbrush, Plus, SlidersHorizontal, ChevronDown, ChevronUp } from 'lucide-react';
import { useCampaign } from '@/contexts/CampaignContext';
import { useWebSocket } from '@/contexts/WebSocketContext';
import { useAuth } from '@/contexts/AuthContext';
import { campaignHasCharacter as campaignHasTokenCharacter, canRollTokenCharacter } from '@/utils/tokenCharacter';
import { tokenTemporaryHp, type TemporaryHpTarget } from '@/utils/temporaryHp';
import { useTableRoll } from '@/hooks/useTableRoll';
import { useInitiativeRoll } from '@/hooks/useInitiativeRoll';
import { useUnsavedWorkGuard } from '@/hooks/useUnsavedWorkGuard';
import SignedOutNotice from '@/components/common/SignedOutNotice';
import { fromToken, secretRoll } from '@/utils/secretRolls';
import { useGameStore, useTokenList, useCurrentTurnTokenId, useMapPeekTokenId, useCharacterHp, useSelectedTokenId } from '@/stores/gameStore';
import { useMapControls } from '@/hooks/useMapControls';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { useSignedOut } from '@/hooks/useSignedOut';
import { isSignedOut } from '@/services/signInEnded';
import { useCoarsePointer, useMediaQuery } from '@/hooks/useMediaQuery';
import { SHORT_SCREEN_QUERY } from '@/constants/layout';
import type {
  AccessRevoked,
  Token,
  TokenMoveStartEvent,
  TokenMoveEvent,
  TokenMoveEndEvent,
  TokenMovedEvent,
  CampaignMap,
  Position,
  SpiritLayerToggledBroadcast,
  SpiritLayerTokenToggledBroadcast,
  VibeUpdatedBroadcast,
  Character,
  MapPingedBroadcast,
  MapSettingsBroadcast,
} from '@/types';
import { TokenLayer } from '@/types';
import type { WallSegment, FogState, LightSource } from '@/types/walls';
import {
  drawMapImage,
  drawSpiritLayer,
  drawGrid,
  drawFog,
  drawTokens,
  drawTokensOverFog,
  type TokenDrawState,
  drawDynamicLighting,
  drawLightIcons,
  drawWalls,
  drawWallDrawOverlay,
  drawSplitPreview,
  drawEraseOverlay,
  drawBrushOverlay,
  drawPolygonOverlay,
  drawRuler,
  drawAoEOverlay,
  drawWallSelection,
  drawFogSelection,
  drawPings,
  PING_DURATION_MS,
  drawDrawings,
  drawDrawingPreviews,
  drawMarkupLayer,
  createDrawingCache,
  type ActivePing,
  type AoEShape,
  type LightingComposite,
  viewportOf,
  type Viewport,
} from './map/layers';
import { createVisionCache } from './map/vision';
import { lightsThatShine, sightRadiusInCells } from '@/utils/storedGeometry';
import { pickTokenAt, pickMovableTokenAt, blockingTokensAt, visibleTokenHp, tokensShown, isPointerOn, type TokenPointer } from './map/tokenHitTest';
import { dropHexLines, type HexLinesCache } from './map/layers/drawHexGrid';
import { cachedTokenImage } from './map/tokenPicture';
import { revealedSetFromFogState } from './map/fogSelection';
import { exploredCellsFromCoverage, diffNew } from './map/exploration';
import { explorationReports } from './map/fogSends';
import { useFogTool } from './map/tools/useFogTool';
import { useLightTool } from './map/tools/useLightTool';
import { useMeasureTools } from './map/tools/useMeasureTools';
import { useDoorTool } from './map/tools/useDoorTool';
import { useWallTool } from './map/tools/useWallTool';
import { useDrawTool, DEFAULT_DRAW_SETTINGS, type DrawSettings, type DrawToolKind } from './map/tools/useDrawTool';
import type { MapTool, PointerAt, PointerOnMap } from './map/tools/types';
import { usePaintSurface } from './map/paint/usePaintSurface';
import { usePaintGuards } from './map/paint/usePaintGuards';
import { rememberPictureAsset, useMapPictureKind } from './map/paint/mapPicture';
import { drawPaintPreview } from './map/paint/paintShapes';
import { releaseCanvas } from './map/paint/blankPicture';
import { draftTime, dropDrafts, paintDraftStore } from './map/paint/paintDrafts';
import { mapInputOwner } from './map/inputOwner';
import { usePaintStore } from '@/stores/paintStore';
import { buttonBit, clickRoom, createClickCounter, fromMouseEvent, fromPointerEvent, CLICK_COUNT_PX, DOUBLE_TAP_PX, PEN_ERASER_BUTTON, type MapPointer, type PointerKind } from './map/mapPointer';
import { createGestureRecognizer, type Gesture } from './map/gestures';
import { createClickSwallow } from './map/clickSwallow';
import {
  previewOwnFor, previewControlsFor, previewMemoryUser, previewOptions, defaultPreviewSelection, reconcilePreviewSelection, previewPlane,
  encodePreviewSelection, decodePreviewSelection, resolvePreviewSelection, followStepTokens, type PreviewSelection,
  type PreviewPlane, previewTokens,
} from './map/previewSelection';
import { useExploredMemory } from './map/useExploredMemory';
import { useFogStateRequest } from './map/useFogStateRequest';
import { useWallLightRequest } from './map/useWallLightRequest';
import { useMapDrawings } from './map/useMapDrawings';
import { labelFontSize } from './map/drawingGeometry';
import { DRAWING_LIMITS } from '@/constants/drawingLimits';
import { releaseHeldToken, carriedSquare, carriedDistance, heldDrawnAt, pressPutsBack } from './map/tokenHold';
import { gridDistanceLabel } from '@/utils/geometry';
import { distanceText, STARTING_SCALE } from '@/utils/distance';
import { gridTypeOf, mapScale } from '@/utils/rules/mapGrid';
import { areaSizes } from './map/aoeSize';
import DistanceBox from './DistanceBox';
import { offeredDoorsInOrder, type DoorViewer } from './map/doorAccess';
import { announcedStanding, standingAt, standingThereNote, tokenStanding } from './map/standing';
import { droppedPosition, exactPositionAt, gridExtentPx, gridSquaresToPx, hasGridLines, isHex, mapCells, mapGrid, measuredAt, measuredFrom, positionAt, squareOf, tokenFogCell } from './map/coords';
import { isTypingInto } from './map/typingTarget';
import { keyBelongsToMap, mapKeyAction, createRepeatPacer, ARROW_REPEAT_MS, MAP_KEYS_HINT } from './map/keyboard';
import { isAnyTrapOpen } from '@/hooks/useFocusTrap';
import { selectableTokens, nextSelectedId, squareFromArrow, panToKeepInView, keepInViewMargin, settleArrowEcho, type ArrowKey, type StepDirection } from './map/selection';
import { ownReach, placeOf, tokenCentre } from '@/utils/tokenCentre';
import { createOwnEdits } from './map/ownEdits';
import { useMapEdits } from './map/useMapEdits';
import mapService from '@/services/map.service';
import { isHexColor, isSafeVibeFilter, parseSpiritStyle } from '@/utils/styleAllowlists';
import { isSeen, type Viewer, type Lit, type InsideFn } from '@/utils/visibilityRule';
import { isPointVisible } from '@/utils/raycasting';

/** No token is drawn over a player's fog. */
const NONE_OVER_FOG: ReadonlySet<string> = new Set<string>();
/** A player's revealed set before the server has answered: nothing revealed. */
const EMPTY_REVEALED: ReadonlySet<number> & Set<number> = new Set<number>();
import { useTokenAnimation, useFogRevealAnimation, useCanvasTicker, pulsePhaseAt } from './map/useMapAnimations';
import { playerColor } from '@/utils/playerColor';
import { CHARACTER_TOKEN_SIZE, characterTokenRequest, readCharacterTokenDrag } from '@/utils/characterTokenDrag';
import { controlsToken } from '@/utils/tokenOwnership';
import { ROTATION_STEP, turned } from '@/utils/tokenRotation';
import { createTokenChanges } from './map/tokenChanges';
import { createDrawFailures } from './map/drawFailures';
import { publishViewCentre, forgetViewCentre } from './map/viewCentre';
import { tokenMenuHasItems, tokenMenuItems, type TokenMenuActions, type TokenMenuView } from './map/tokenMenuItems';
import { useMenuOnBody } from '@/hooks/useSmallMenu';
import { doorMenuItems, doorMenuName } from './map/doorMenuItems';
import { mapControlItems, mapControlsTitle, gridColorLabel, rulerColorLabel, type MapControlsActions } from './map/mapControlItems';
import { newSizeNote, sizeOfNew } from '@/utils/newTokenSize';
import { tokenCopyRequest, copyController, copyPosition, NO_PLACE_TO_COPY } from '@/utils/tokenCopy';
import { apiErrorMessage, apiErrorStatus, errorSummary, SavedAndNotSent } from '@/utils/errors';
import { useRenderLoop, type MapLayer } from './map/useRenderLoop';
import { applyViewport, clearLayer, drawSaved, effectiveDpr, resetLayer, sizeBackingStore } from './map/layerCanvas';
import api from '@/services/api';
import { canEditCharacter } from '@/services/permissions';
import CharacterSheetViewerModal from '@/components/character/CharacterSheetViewerModal';
import CharacterRollPicker from '@/components/campaign/CharacterRollPicker';
import NpcRollPicker from '@/components/campaign/NpcRollPicker';
import RemoveTokenDialog from '@/components/campaign/RemoveTokenDialog';
import TemporaryHpDialog from '@/components/campaign/TemporaryHpDialog';
import { tokenDisplayName, tokenPublicName, characterRollPublicName, UNKNOWN_CREATURE } from '@/utils/tokenDisplayName';
import { setTokenFlag } from '@/utils/tokenFlags';
import AtmosphereOverlay from '@/components/campaign/AtmosphereOverlay';
import GmFogControls, { type FogToolMode } from '@/components/campaign/GmFogControls';
import GmWallControls, { type WallToolMode } from '@/components/campaign/GmWallControls';
import GmLightControls, { type LightToolMode } from '@/components/campaign/GmLightControls';
import GmToolPanelContainer from '@/components/campaign/GmToolPanelContainer';
import DrawControls, { type DrawControlsProps, type MemberDrawings } from '@/components/campaign/DrawControls';
import DrawStrip from '@/components/campaign/DrawStrip';
import PaintControls from '@/components/campaign/PaintControls';
import PaintStrip from '@/components/campaign/PaintStrip';
import { PaintLeaveQuestion, PaintLeftoverQuestion, PaintSaveQuestion } from '@/components/campaign/PaintQuestions';
import { extractAssetId } from '@/utils/assetUrl';
import { preparingHoldsBack } from '@/components/campaign/PreparingBanner';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import { canDraw, canEraseDrawing, drawingSentTo } from '@/utils/drawingRules';
import { isNotSent } from '@/utils/offTable';
import { whyNotDraw, whyNotMeasure, whyNotMove, whyOffTable, type AtTable } from '@/utils/whyNot';
import HeldTokenBar from '@/components/campaign/HeldTokenBar';
import DockParts, { type DockPart } from '@/components/campaign/DockParts';
import TokenDetailsCard from '@/components/campaign/TokenDetailsCard';
import MapMenuRows from '@/components/campaign/MapMenuRows';
import { flipOntoScreen } from '@/components/ui/menu';
import { useWallHistory } from '@/hooks/useWallHistory';
import Toast, { useToast } from '@/components/Toast';
import Button from '@/components/ui/Button';
import FloatingLayer from '@/components/ui/FloatingLayer';
import { useCompactLayout } from '@/contexts/LayoutContext';
import ActionSheet, { headedMenu, type SheetEdge } from '@/components/campaign/compact/ActionSheet';
import { TokenSheetPicture, tokenSheetLine } from '@/components/campaign/compact/tokenSheetHeader';
import { anyMenuShown, menuOpened, menuShown, whenMenuOpens } from '@/components/ui/openMenus';
import '@/styles/spirit-effects.css';
import { mapImageState, pictureFor, PICTURE_DECODE_WAIT_MS, type LoadedPicture } from './map/mapImageState';
import { drawnMapOf, pictureArea, placementOf, sizeOfPicture, STRETCHED } from './map/picturePlacement';
import { MAP_LIBRARY_TOOL } from './SessionToolbar';
import { useTokenImages } from './map/useTokenImages';
import { useTopBand, underBand, belowBand, useMeasuredBottom, useMeasuredHeight, BAND_GAP } from './map/toolbarLayout';
import { SPIRIT_TOOL_ON, TOOL_ON } from './map/toolOn';
import { systemEntry } from '@/game-systems/registry';
import { tokenHitPointWords, type HitPointWords } from '@/game-systems/hitPointWords';
import { useInstalledSystems } from '@/hooks/useInstalledSystems';
import { MAP_REFRESHED, placedDrawnOn, readAgainAfterUpdate } from './npc-stat-blocks/statBlockReload';
import { CHOICE, CHOICE_ON } from '@/components/common/choice';

/** Returns the accent color for the spirit layer style string. Used for spirit token ring. */
function getSpiritAccentColor(style: string | null | undefined): string {
  const { effect, customColor } = parseSpiritStyle(style);
  if (customColor) return customColor;
  if (effect === 'ethereal') return '#c8deff';
  if (effect === 'shadow') return '#9b6dcc';
  if (effect === 'dream') return '#d4a0f0';
  return '#9370DB'; // wispy default = spirit-purple
}

/**
 * The band on the compact layout: across the map, 8 pixels in from each
 * side, or clear of a phone's notch on a side where it has one.
 */
const COMPACT_BAND = 'absolute top-2 left-[max(0.5rem,env(safe-area-inset-left))] right-[max(0.5rem,env(safe-area-inset-right))] flex flex-wrap items-start gap-2 pointer-events-none';

/**
 * What a lit map says to a player who controls no token on the plane they
 * are looking at, and so sees nothing. Said from their side alone: nothing
 * in it tells whether anyone else's tokens are there.
 */
const NO_TOKEN_TO_SEE_THROUGH = {
  material: 'You have no token on this map to see through. Ask your GM for one.',
  spirit: 'You have no token in the spirit realm to see through. Ask your GM for one.',
} as const satisfies Record<PreviewPlane, string>;

/** How a note at the foot of the map looks: the ruler's, and the one saying there is no token to see through. */
const MAP_NOTE = 'bg-black/60 text-white text-xs px-3 py-1.5 rounded-full text-center';
/** The same on a phone on its side, where there is little height and a note beside the AoE panel runs to two lines. */
const MAP_NOTE_LOW = 'bg-black/60 text-white text-xs leading-tight px-2 py-px rounded-lg text-center';

/**
 * The compact layout's dock at the foot of the map: its floating rows keep
 * 8 pixels from either side, or clear of a phone's notch.
 */
const DOCK_ROW = '@container/dock pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))]';

/** The room under the dock's rows (`pb-2`), in pixels. */
const DOCK_FOOT = 8;

/**
 * On a phone on its side the AoE panel is a column at the left and the Put
 * back bar and the dock's rows are in one beside it. The panel is 18rem wide,
 * less on a map where that would leave the other column under 15rem, which
 * holds the bar and a token's name whole. `--beside-aoe` is where the other
 * column starts. A percentage in either is of the map's width, wherever they
 * are used.
 */
const AOE_SIDE = '[--aoe-side:min(18rem,calc(100%_-_max(0.5rem,env(safe-area-inset-left))_-_max(0.5rem,env(safe-area-inset-right))_-_15.5rem))] [--beside-aoe:calc(max(0.5rem,env(safe-area-inset-left))_+_var(--aoe-side)_+_0.5rem)]';
const DOCK_ROW_BESIDE_AOE = 'short:pl-(--beside-aoe)';

/**
 * Where a menu opened at page point `at` stands: flipped to stay on the
 * screen, or, opened by a key at a token or a door, which may be near any
 * edge of the map, held inside the map on all four.
 */
function menuPlace(at: { x: number; y: number; fromKeyboard?: boolean }, menu: HTMLElement, map: HTMLElement | null): { x: number; y: number } {
  const size = menu.getBoundingClientRect();
  const area = at.fromKeyboard ? map?.getBoundingClientRect() : undefined;
  if (area && area.width > 0 && area.height > 0) {
    return {
      x: Math.max(area.left, Math.min(at.x, area.right - size.width)),
      y: Math.max(area.top, Math.min(at.y, area.bottom - size.height)),
    };
  }
  return flipOntoScreen(at, size, { width: window.innerWidth, height: window.innerHeight });
}

/** The screen's pixel ratio; 1 where there is no window to ask. */
function readDeviceRatio(): number {
  return typeof window === 'undefined' ? 1 : window.devicePixelRatio;
}

/** The GM's editing tool, from the wall, fog or light panel. */
type GmTool =
  | { kind: 'wall'; mode: NonNullable<WallToolMode> }
  | { kind: 'fog'; mode: NonNullable<FogToolMode> }
  | { kind: 'light'; mode: NonNullable<LightToolMode> };

interface MapCanvasProps {
  onEditToken?: (token: Token) => void;
  /** The ? key: the page shows the keyboard shortcuts window, which it holds. */
  onShowShortcuts?: () => void;
  /** The GM's Create Map button on a table with no map: the page opens what Map Library's Create Map opens. */
  onCreateMap?: () => void;
}

export default function MapCanvas({ onEditToken, onShowShortcuts, onCreateMap }: MapCanvasProps) {
  // `currentMap` here is the map this page shows (viewedMap): the table's,
  // or one the GM is preparing. Every emit, request and filter below is for
  // it; the table's own map is the context's to follow (receiveTableMap).
  const { viewedMap: currentMap, isPreparing, receiveTableMap, updateMap, registerViewedMapGuard, refreshCurrentMap, userRole, campaign, updateCampaignSpiritLayer, gmViewBothPlanes, playerSpiritVisible, setPlayerSpiritVisible, activeVibeEffect, updateVibe, activeAtmosphereEffect } = useCampaign();
  const characterHpCache = useCharacterHp();
  // Live token state comes from the game store, not the campaign context —
  // socket handlers write there directly (outside React), and this
  // subscription is what re-renders the canvas per token change.
  const tokens = useTokenList();
  const heldAt = useGameStore((s) => s.heldAt);
  // Whose turn it is, for the active-combatant ring. Narrow selector: this
  // changes on turn advance only, not when a combatant's HP ticks.
  const currentTurnTokenId = useCurrentTurnTokenId();
  // Token being pointed at from the initiative tracker. Null while the map is
  // the one pointing — the blue hover outline already marks that case.
  const peekTokenId = useMapPeekTokenId();
  // The token this page has selected, which the keyboard acts on.
  const selectedTokenId = useSelectedTokenId();
  const prefersReducedMotion = useReducedMotion();
  // The campaign's game system, which condition badges are drawn by. Drawn
  // again when the installed systems the page holds change, so an installed
  // package's badges follow its definition as it arrives or an update drops
  // it; the entry is the same object until then.
  useInstalledSystems();
  const conditionSystem = systemEntry(campaign?.gameSystem);
  // joinedEpoch is 0 until this connection has authenticated into the campaign,
  // and a new number after each rejoin. Anything that asks the server for map
  // state watches it, because a request sent before the campaign is joined is
  // dropped unanswered.
  const { socket, joinedEpoch, status: connection } = useWebSocket();
  const tableRoll = useTableRoll(socket);
  const { user } = useAuth();
  const rollInitiative = useInitiativeRoll(socket, user?.id);
  const isGM = userRole === 'GM';
  // On the compact layout the token and door menus are action sheets.
  const compact = useCompactLayout();
  const short = useMediaQuery(SHORT_SCREEN_QUERY);
  // Three stacked canvases. `canvasRef` is the TOP canvas — it
  // receives all pointer input and holds the overlay draw layer; terrain and
  // tokens sit beneath it. All three are the same size and share one world
  // transform, so their composite is pixel-identical to the old single canvas.
  // Each holds its CSS size times the screen's ratio in pixels
  // (map/layerCanvas.ts); everything else here is in CSS pixels.
  const canvasRef = useRef<HTMLCanvasElement>(null);        // overlay layer + input
  const terrainCanvasRef = useRef<HTMLCanvasElement>(null); // map image, grid, fog, spirit
  const tokenCanvasRef = useRef<HTMLCanvasElement>(null);   // tokens + drag ghost
  const containerRef = useRef<HTMLDivElement>(null);
  const layersRef = useRef<HTMLDivElement>(null);           // wraps the 3 canvases; carries the vibe filter and the keyboard focus
  // The band across the top of the map (the toolbar, and the spirit realm
  // label), measured so the panels under it can start below it.
  const topBandRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const heldBarRef = useRef<HTMLDivElement>(null);
  const topBand = useTopBand(topBandRef, toolbarRef, containerRef);
  // A touch screen's bigger toolbar buttons (`touch-target`).
  const coarsePointer = useCoarsePointer();
  const mapHintId = useId();
  // One vision-polygon cache for this map instance.
  const visionCacheRef = useRef(createVisionCache());
  // Lazily-created AudioContext for spirit layer transition sound, closed
  // with the map so a map opened again does not leave the old one running.
  const audioCtxRef = useRef<AudioContext | null>(null);
  useEffect(() => () => {
    void audioCtxRef.current?.close().catch(() => {});
    audioCtxRef.current = null;
  }, []);

  // State
  const [showGrid, setShowGrid] = useState(true);
  const [gridColor, setGridColor] = useState<'black' | 'white'>('black');
  const [hoverCoords, setHoverCoords] = useState<{ x: number; y: number } | null>(null);
  // On a map with no grid or with hexes, where the pointer is in words
  // (map/standing.ts). Kept as the words, so a move that does not change them
  // draws nothing.
  const [hoverStanding, setHoverStanding] = useState<string | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });
  // The screen's pixel ratio, as the browser reports it. It changes with the
  // browser's zoom and when the window moves to a screen of another density.
  const [deviceRatio, setDeviceRatio] = useState(readDeviceRatio);
  // The ratio the canvases are drawn at: the screen's, within the limits.
  const dpr = effectiveDpr(deviceRatio, canvasSize.width, canvasSize.height);
  // The last map picture loaded, and the map and address of one that did
  // not load. The picture drawn is decided from them for the map on screen
  // (map/mapImageState.ts), so no map is drawn on another map's picture.
  const [loadedPicture, setLoadedPicture] = useState<LoadedPicture<HTMLImageElement> | null>(null);
  const [failedPicture, setFailedPicture] = useState<{ mapId: string; url: string } | null>(null);
  const mapImage = pictureFor(loadedPicture, currentMap);
  const mapImageRef = useRef(mapImage);
  mapImageRef.current = mapImage;
  const imageLoaded = mapImage !== null;
  const imageError = failedPicture !== null && failedPicture.mapId === currentMap?.id && failedPicture.url === currentMap.imageUrl
    ? 'Failed to load map image'
    : null;
  const imageState = mapImageState(currentMap, imageLoaded, imageError);
  // The picture drawn, with the address it was loaded from: while a new
  // picture for the map loads, or after it failed, the one before it.
  const shownPicture = mapImage !== null ? loadedPicture : null;
  // How the picture drawn lies under the grid. One still drawn while a new
  // one loads, or after it failed, stays as it was: the placement that came
  // with the new picture is not its own.
  const ownPlacement = useMemo(() => placementOf(currentMap), [currentMap]);
  const shownPlacementRef = useRef(ownPlacement);
  if (shownPicture !== null && shownPicture.url === currentMap?.imageUrl) shownPlacementRef.current = ownPlacement;
  const shownPlacement = shownPlacementRef.current;

  // Spirit layer image
  // The spirit layer picture last loaded, with the map it was loaded for:
  // another map's is never drawn (pictureFor), as with the map's picture.
  const [loadedSpirit, setLoadedSpirit] = useState<LoadedPicture<HTMLImageElement> | null>(null);
  const spiritLayerImage = pictureFor(loadedSpirit, currentMap && { id: currentMap.id, imageUrl: currentMap.spiritLayerUrl });
  // Fade-in transition state for spirit layer toggle
  const [spiritLayerOpacity, setSpiritLayerOpacity] = useState(1);

  // Token state
  // Token pictures by token id, as they load (map/useTokenImages.ts).
  const tokenImages = useTokenImages(tokens);
  const [draggedToken, setDraggedToken] = useState<Token | null>(null);
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number } | null>(null);
  /**
   * The position under the pointer carrying the held token, while one does (a
   * whole square, or the exact point on a map with no grid): a
   * mouse or a hovering pen over the map, or a finger dragging it. Null for
   * a token a finger tapped up and lifted from, which is drawn on its own
   * square (map/tokenHold.ts).
   */
  const [carrierSquare, setCarrierSquare] = useState<Position | null>(null);
  /**
   * A finger's drag that carries a token, from its down to its lift: which
   * token, and the square of it the finger took it by. A ref, since the
   * drag's down and first move arrive in one event.
   */
  const carryRef = useRef<{ tokenId: string; offset: Position } | null>(null);
  /**
   * The held token's id as of now, not as of the last render: a pen landing
   * during a finger's carry puts the token back and then presses, in one
   * event, and that press must not put down a token no longer held.
   */
  const heldIdRef = useRef<string | null>(null);
  /**
   * Whether the hold offers Put back: a token a finger tapped up or a pen
   * took, which no leave of the map and maybe no Esc key puts back. A
   * mouse's hold goes back as it leaves the map, and a finger's drag puts
   * its token down as it lifts.
   */
  const [putBackOffered, setPutBackOffered] = useState(false);
  /** A finger is carrying the held token, which its lift puts down: Put back waits until it is held still. */
  const [fingerCarrying, setFingerCarrying] = useState(false);
  /** The Ping button has been pressed: the next tap or click on the map pings it. */
  const [pingArmed, setPingArmed] = useState(false);
  /** On the compact layout: the Map controls sheet is open. */
  const [mapControlsOpen, setMapControlsOpen] = useState(false);
  /** On the compact layout: Tools is on, and the GM's tool stack shows. */
  const [toolsShown, setToolsShown] = useState(false);
  const mapControlsButtonRef = useRef<HTMLButtonElement>(null);
  const drawButtonRef = useRef<HTMLButtonElement>(null);
  // The compact layout's dock at the map's foot, and its height.
  const dockContentRef = useRef<HTMLDivElement>(null);
  const dockHeight = useMeasuredHeight(dockContentRef, compact);
  /** On a phone: the spell area panel is folded to its row of shapes. */
  const [aoeFolded, setAoeFolded] = useState(false);
  const aoeOptionsId = useId();
  // A sheet left open as the layout turns to the desktop's does not come
  // back with the compact layout.
  useEffect(() => {
    if (!compact) setMapControlsOpen(false);
  }, [compact]);
  const [hoverToken, setHoverToken] = useState<Token | null>(null);
  /**
   * What made the last press on the map. A finger or a pen leaves no hover
   * behind, so after one the selected token's details show in the hover
   * card's place; after a mouse the hover card is all there is.
   */
  const [lastPressKind, setLastPressKind] = useState<PointerKind | null>(null);
  /**
   * The token whose details were closed. They stay closed while it stays
   * selected, and show again for another token or on the next tap on a
   * token, the same one included: a tap is a fresh act of selecting.
   */
  const [selectionDetailsClosedFor, setSelectionDetailsClosedFor] = useState<string | null>(null);

  // Context menu state. One opened by Enter is held inside the map.
  const [contextMenu, setContextMenu] = useState<{
    token: Token;
    x: number;
    y: number;
    fromKeyboard?: boolean;
  } | null>(null);

  // Door context menu state (right-click on a door segment). One opened by
  // D is held inside the map, and says which of the doors offered it is.
  const [doorContextMenu, setDoorContextMenu] = useState<{
    door: WallSegment;
    x: number; // viewport x
    y: number; // viewport y
    fromKeyboard?: { place: number; of: number; middle: { x: number; y: number } };
  } | null>(null);
  const doorMenuRef = useRef<HTMLDivElement>(null);
  const [doorMenuPos, setDoorMenuPos] = useState<{ x: number; y: number } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const [contextMenuPos, setContextMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [isMovingTokenLayer, setIsMovingTokenLayer] = useState(false);
  /** The token menu's submenu that is open, by its item's id (Move to Map…). */
  const [tokenMenuSubmenu, setTokenMenuSubmenu] = useState<string | null>(null);
  /**
   * Close the token menu. Focus that was in it goes back to the map, so the
   * keys keep working after a choice from the menu; focus a click has taken
   * elsewhere stays there.
   */
  const closeTokenMenu = useCallback(() => {
    const hadFocus = contextMenuRef.current?.contains(document.activeElement) ?? false;
    setContextMenu(null);
    setTokenMenuSubmenu(null);
    if (hadFocus) layersRef.current?.focus({ preventScroll: true });
  }, []);
  useMenuOnBody({ open: contextMenu !== null && !compact, menuRef: contextMenuRef, onLeave: closeTokenMenu });
  const leaveDoorMenu = () => {
    if (doorMenuRef.current?.contains(document.activeElement)) layersRef.current?.focus({ preventScroll: true });
    setDoorContextMenu(null);
  };
  useMenuOnBody({ open: doorContextMenu !== null && !compact, menuRef: doorMenuRef, onLeave: leaveDoorMenu });
  // The token whose Remove from Map is waiting for confirmation.
  const [removingToken, setRemovingToken] = useState<Token | null>(null);
  const [isMoveToMapLoading, setIsMoveToMapLoading] = useState(false);

  // Character sheet viewer state
  // The sheet opened from a token's menu, with the token it was opened from.
  const [viewingSheet, setViewingSheet] = useState<{ character: Character; tokenId: string } | null>(null);

  // Roll picker (right-click token → Roll...). Carries the token as well as the
  // character because initiative belongs to the token on the map, not to the
  // sheet — the same character could be represented by more than one token.
  // Each picker keeps the point it opens at, so it stays there while the
  // token menu is used again.
  const [rollPicker, setRollPicker] = useState<
    { characterId: string; tokenId: string; canRollInitiative: boolean; at: { x: number; y: number } } | null
  >(null);
  const [npcRollPicker, setNpcRollPicker] = useState<{ tokenId: string; at: { x: number; y: number } } | null>(null);
  // The token whose Temporary HP... dialog is open.
  const [temporaryHpTokenId, setTemporaryHpTokenId] = useState<string | null>(null);
  /**
   * Where the token menu was last opened. A roll picker its Roll... opens
   * stands there; the items themselves carry no position.
   */
  const menuPointRef = useRef({ x: 0, y: 0 });
  // Through a callback: a ref written in openMenuAt itself made the React
  // Compiler's purity rule take the handlers that reach it for render code.
  const rememberMenuPoint = useCallback((x: number, y: number) => { menuPointRef.current = { x, y }; }, []);

  // GM-only: toggle whether spirit-layer tokens are drawn on canvas
  const [gmShowSpiritTokens, setGmShowSpiritTokens] = useState(true);

  // Latest-ref to the per-layer draw dispatcher — assigned right after the
  // draw callbacks are defined below. The render loop and the animation hooks
  // call the newest closure through it.
  const drawLayerRef = useRef<(layer: MapLayer) => void>(() => {});
  const { markDirty } = useRenderLoop(drawLayerRef);

  // The kind of grid of the map on screen, how far a square of it is, and in which unit.
  const gridType = gridTypeOf(currentMap?.gridType);
  const scale = useMemo(() => (currentMap ? mapScale(currentMap) : STARTING_SCALE), [currentMap]);

  // The ruler and the AoE template (map/tools/useMeasureTools.ts).
  const {
    tool: measuring, track: trackMeasure,
    showRuler, showAoE, handleToggleRuler, handleToggleAoE, putRulerAway,
    rulerOrigin, rulerEnd, rulerStartByTouch, rulerColor, setRulerColor,
    aoeConfig, setAoEConfig, aoeAnchor, setAoEAnchor, aoeAltHeldRef, aoeAimRef, aoeSnap, setAoESnap,
  } = useMeasureTools({
    isGM, markDirty, scale,
    cells: currentMap ? mapCells(currentMap) : null,
    // Asked at a press, by when all three are known.
    measuresFromToken: () => effectiveRulerOrigin !== null,
    picksUpAt: (at) => getMovableTokenAt(at) !== null,
    holdsToken: () => draggedToken !== null,
  });

  // Walls & Fog of War state — wall segments use undo/redo history hook
  const { walls: wallSegments, push: pushWallHistory, replace: replaceWallHistory, reset: resetWallHistory, carry: carryWallHistory, undo: undoWalls, redo: redoWalls, index: wallHistoryIndex, stepBack: stepWallHistoryBack, canUndo: canUndoWalls, canRedo: canRedoWalls } = useWallHistory([]);
  // Every wall and light edit this page sends carries an id, so the server's
  // echo of it can be told from anyone else's change (map/ownEdits.ts).
  const [ownEdits] = useState(() => createOwnEdits());
  const [fogState, setFogState] = useState<FogState | null>(null);
  // Player view: list of revealed fog cell indices (derived from server fog:cells event).
  // null = fog data not received yet (show everything); Set = fog active (show only revealed cells).
  const [revealedCells, setRevealedCells] = useState<Set<number> | null>(null);
  // Fog reveal animation: per-cell opacity (1 = just revealed, 0 = fully faded in)
  // Fog reveal fade. The GM's fog is drawn on the terrain layer and anyone
  // else's, a preview included, on the overlay, so each frame repaints that.
  const revealOpacityRef = useFogRevealAnimation(
    () => markDirty(isGM && !previewing ? 'terrain' : 'overlay'),
    fogState,
    revealedCells
  );

  // Tokens this viewer controls, by the server's definition (utils/tokenOwnership.ts).
  const isOwnToken = useCallback((t: Token): boolean => controlsToken(t, user?.id, userRole), [user?.id, userRole]);

  // Whether manual fog applies on this map. Absent on an older payload means
  // on, matching the column default. When fog is on and the player's revealed
  // set has not arrived yet, everything is fogged: over-fogging for a moment
  // beats flashing the whole map before the server answers. When fog is off,
  // every consumer sees `null`, which has always meant "no fog".
  const fogEnabled = currentMap?.fogEnabled ?? true;
  const effectiveRevealedCells = useMemo<Set<number> | null>(
    () => (fogEnabled ? revealedCells ?? EMPTY_REVEALED : null),
    [fogEnabled, revealedCells]
  );
  const effectiveFogState = fogEnabled ? fogState : null;

  // The GM's editing tool: one wall, fog or light mode at a time. Each
  // setter below sets its own kind, or clears the tool only when it is of its
  // kind, so putting one panel's tool away leaves another panel's alone.
  const [gmTool, setGmTool] = useState<GmTool | null>(null);
  const wallMode: WallToolMode = gmTool?.kind === 'wall' ? gmTool.mode : null;
  const fogMode: FogToolMode = gmTool?.kind === 'fog' ? gmTool.mode : null;
  const lightMode: LightToolMode = gmTool?.kind === 'light' ? gmTool.mode : null;
  const setWallMode = useCallback((mode: WallToolMode) => {
    setGmTool((prev) => (mode ? { kind: 'wall', mode } : prev?.kind === 'wall' ? null : prev));
  }, []);
  const setFogMode = useCallback((mode: FogToolMode) => {
    setGmTool((prev) => (mode ? { kind: 'fog', mode } : prev?.kind === 'fog' ? null : prev));
  }, []);
  const setLightMode = useCallback((mode: LightToolMode) => {
    setGmTool((prev) => (mode ? { kind: 'light', mode } : prev?.kind === 'light' ? null : prev));
  }, []);
  // The draw tool, null while Draw is put away, and how the next drawing looks.
  const [drawKind, setDrawKind] = useState<DrawToolKind | null>(null);
  const [drawSettings, setDrawSettings] = useState<DrawSettings>(DEFAULT_DRAW_SETTINGS);

  // Right-mouse button panning while a GM tool is active (left-click is reserved for tools)
  const rightPanActiveRef = useRef(false);
  const { toast, showToast, hideToast } = useToast();
  // Why a wall, light or fog edit was not drawn, or was not made.
  // One that was not sent at all is told of with everything else that was not (TableRefusals).
  const refuseMapEdit = useCallback((message: string) => {
    if (isNotSent(message)) socket?.sayNotSent();
    else showToast(message, 'error');
  }, [socket, showToast]);
  const mapEdits = useMapEdits({ socket, mapId: currentMap?.id, fogEnabled, ownEdits, refuse: refuseMapEdit });
  /** GM "Preview player view" toggle — when true, GM sees lighting as players do. */
  const [gmPreviewPlayerView, setGmPreviewPlayerView] = useState(false);
  const [previewSelection, setPreviewSelection] = useState<PreviewSelection | null>(null);

  // Player Preview: the GM's canvas drawn through chosen eyes, a player's, one
  // token's, the whole party's, or the selected token's (Follow my
  // selection). Those tokens supply the vision, the fog comes from the grid
  // the GM already holds, and the same visibility rule decides what is drawn.
  // Never on a map being prepared: a preview records the previewed player's
  // explored memory, of ground they have never been sent.
  const previewing = isGM && gmPreviewPlayerView && previewSelection !== null && !isPreparing;
  // Opening a map to prepare turns it off, so Back to the table comes back
  // to the GM's own view.
  useEffect(() => {
    if (isPreparing) setGmPreviewPlayerView(false);
  }, [isPreparing]);
  // Follow my selection looks through the selected token, and with nothing
  // selected through the last one it followed on this map: clearing the
  // selection must not drop the projector back to the GM's view.
  const following = previewSelection?.kind === 'selected';
  const [followedTokenId, setFollowedTokenId] = useState<string | null>(null);
  useEffect(() => {
    if (following && selectedTokenId !== null) setFollowedTokenId(selectedTokenId);
  }, [following, selectedTokenId]);
  const previewViewer = useMemo(
    () => resolvePreviewSelection(previewSelection, selectedTokenId ?? followedTokenId),
    [previewSelection, selectedTokenId, followedTokenId]
  );
  // The plane the previewed viewer is on, by the server's rule: a player whose
  // token has crossed to the spirit layer is sent that plane and sees through
  // that token, so the preview draws the spirit realm as their screen does.
  const previewedPlane = useMemo(
    () => previewPlane(previewViewer, tokens, campaign?.spiritLayerEnabled ?? false),
    [previewViewer, tokens, campaign?.spiritLayerEnabled]
  );
  const previewOwn = useMemo(() => previewOwnFor(previewViewer, previewedPlane), [previewViewer, previewedPlane]);
  // Whose tokens the preview shows whole; differs from sight only for the party.
  const previewControls = useMemo(() => previewControlsFor(previewViewer), [previewViewer]);
  const viewerOwn = previewing ? previewOwn : isOwnToken;
  const previewChoices = useMemo(
    () => previewOptions(campaign?.memberships ?? [], tokens),
    [campaign?.memberships, tokens]
  );
  // A token preview whose token left the map (a switch, a deletion) falls
  // back to the default choice, so the preview never runs with no viewer.
  useEffect(() => {
    if (!previewSelection) return;
    const kept = reconcilePreviewSelection(previewSelection, campaign?.memberships ?? [], tokens);
    if (kept !== previewSelection) setPreviewSelection(kept);
  }, [previewSelection, campaign?.memberships, tokens]);
  const previewRevealed = useMemo<Set<number> | null>(
    () => (previewing && fogEnabled ? revealedSetFromFogState(fogState) : null),
    [previewing, fogEnabled, fogState]
  );
  const viewerRevealed = previewing ? previewRevealed : effectiveRevealedCells;

  // The cells the viewer's own tokens stand on, by the same rule the token
  // layer and hit testing use to decide which cell a token is in. Player fog
  // on the overlay leaves these clear, so you can always see where you stand.
  const ownTokenCells = useMemo<Set<number>>(() => {
    const cells = new Set<number>();
    if (!currentMap || !viewerRevealed) return cells;
    for (const t of tokens) {
      if (!viewerOwn(t)) continue;
      const cell = tokenFogCell(mapCells(currentMap), t.position, t.size);
      if (cell !== null) cells.add(cell);
    }
    return cells;
  }, [currentMap, viewerRevealed, tokens, viewerOwn]);

  // Light source state
  const [lightSources, setLightSources] = useState<LightSource[]>([]);
  const lightSourcesRef = useRef<LightSource[]>([]);
  useEffect(() => { lightSourcesRef.current = lightSources; }, [lightSources]);

  // Always-current wall segments ref — socket handlers registered with [socket, currentMap?.id]
  // deps would otherwise close over stale wallSegments from registration time.
  const wallSegmentsRef = useRef<WallSegment[]>([]);
  useEffect(() => { wallSegmentsRef.current = wallSegments; }, [wallSegments]);

  // Cached offscreen canvas for dynamic lighting compositing.
  // Recreated only when map dimensions change; prevents ~5MB alloc per render frame.
  const lightingOffscreenRef = useRef<HTMLCanvasElement | null>(null);
  const lightCoverageOffscreenRef = useRef<HTMLCanvasElement | null>(null);
  // Light coverage is built here first so it can be intersected with the
  // viewer's line of sight before joining the coverage mask.
  const lightOnlyOffscreenRef = useRef<HTMLCanvasElement | null>(null);
  // What the three map-space lighting canvases were last drawn from; while
  // it holds, a repaint of the overlay reuses them.
  const lightingCompositeRef = useRef<LightingComposite | null>(null);
  // Explored memory pass: two screen-sized scratch canvases, allocated on first use.
  const memoryMaskOffscreenRef = useRef<HTMLCanvasElement | null>(null);
  const memoryOffscreenRef = useRef<HTMLCanvasElement | null>(null);

  // The tokens drawn over a player's fog: the canvas they are put together on,
  // allocated on first use, and which they were in the overlay's last frame.
  const tokensOverFogOffscreenRef = useRef<HTMLCanvasElement | null>(null);
  const tokensOverFogRef = useRef<ReadonlySet<string>>(NONE_OVER_FOG);
  const [drawFailures] = useState(createDrawFailures);

  // Raw map-pixel position from last mousemove — ghost line uses this when snap is off.
  // hoverCoords holds whole squares, so it can't be used for free-draw.
  const hoverMapPxRef = useRef<{ x: number; y: number } | null>(null);

  // Ref to detect changes across renders without adding to dep arrays (for spirit transition)
  const prevPlayerSpiritVisibleRef = useRef(false);

  // Fade transition state when switching maps
  const [isFading, setIsFading] = useState(false);

  // Track which map we've already auto-fitted, to avoid re-fitting on window resize
  const lastFittedMapIdRef = useRef<string | null>(null);

  // Animation state for smooth token movement (rAF tween loop in the hook).
  // A tween moves tokens → repaint the tokens layer, plus the overlay when
  // dynamic lighting is on (the viewer's vision follows the moving token) or
  // a player's fog is (a token is drawn over it where it reaches into it).
  const { animatingTokens, setAnimatingTokens } = useTokenAnimation(() => {
    markDirty('tokens');
    if (currentMap?.lightingEnabled || viewerRevealed) markDirty('overlay');
  });

  // Turn-highlight pulse. Runs only while a combatant is actually acting, and
  // not at all under reduced motion — in which case the ring is still drawn,
  // just held at mid-breath.
  useCanvasTicker(
    currentTurnTokenId !== null && !prefersReducedMotion,
    () => {
      markDirty('tokens');
      if (currentTurnTokenId !== null && tokensOverFogRef.current.has(currentTurnTokenId)) markDirty('overlay');
    }
  );

  // Live map pings. Transient and map-local, so they stay component state
  // rather than going in the game store — nothing outside the canvas reads them.
  const [pings, setPings] = useState<ActivePing[]>([]);

  // Ping animation repaints the overlay layer (where they're drawn) and keeps
  // running under reduced motion: the rings hold still but still need to fade.
  useCanvasTicker(pings.length > 0, () => markDirty('overlay'));

  // Map controls (only initialize if we have a map)
  const mapControls = useMapControls({
    gridSize: currentMap?.gridSize || 50,
    mapWidth: currentMap?.width || 20,
    mapHeight: currentMap?.height || 20,
    gridType,
    canvas: canvasSize,
    minZoom: 0.1,
    maxZoom: 3,
  });

  // The light tools (map/tools/useLightTool.ts).
  const {
    tool: lightTool,
    selectedLightId, setSelectedLightId,
    updateLight, deleteSelectedLight, clearLights, hearLight,
    lightPlacementDefaults, setLightPlacementDefaults,
    draggingLightRef,
  } = useLightTool({
    isGM, previewing, mapId: currentMap?.id, lightMode, setLightMode, lightSources, setLightSources, lightSourcesRef,
    socket, edits: mapEdits, mapControls, rightPanActiveRef, markDirty, refuse: refuseMapEdit,
  });

  // The fog boxes (map/tools/useFogTool.ts).
  const { tool: fogTool, fogDragAnchorRef, fogDragCurrent, cancelFogDrag, fogWholeMap } = useFogTool({
    isGM, map: currentMap, fogMode, setFogMode, fogState, setFogState, edits: mapEdits, mapControls, rightPanActiveRef, markDirty,
  });

  // The map's drawings and the strokes on their way (map/useMapDrawings.ts),
  // and the traced outline of each, kept for every repaint.
  const mapDrawings = useMapDrawings({
    socket, mapId: currentMap?.id, joinedEpoch, role: userRole, userId: user?.id, markDirty,
    onRefused: refuseMapEdit,
  });
  const [drawingCache] = useState(createDrawingCache);
  // The lines of a hex map with many hexes in view, kept while it is moved.
  const hexLinesRef = useRef<HexLinesCache['current']>(null);
  useEffect(() => () => dropHexLines(hexLinesRef), []);

  // Whether this member may draw now (utils/drawingRules.ts, the server's
  // rule), on a map whose picture shows: nothing is drawn on one without it.
  const mayDraw = canDraw(userRole ?? undefined, { status: campaign?.status ?? 'INACTIVE', playersMayDraw: campaign?.playersMayDraw ?? false });
  // Erasing one's own asks nothing of the session or the setting, as on the
  // server: a player who may not draw now is offered the eraser and Clear
  // mine while the map holds drawings of theirs to erase.
  const hasOwnToErase = mapDrawings.drawings.some((d) => d.layer === 'MARKUP' && !d.id.startsWith('pending:')
    && d.authorId === user?.id && canEraseDrawing(userRole ?? undefined, user?.id, d));
  const eraseOnly = !mayDraw && hasOwnToErase;
  // What the reasons shown for an action that is off are found from (utils/whyNot.ts).
  const signedOut = useSignedOut();
  const atTable: AtTable = { role: userRole, session: campaign?.status, offTable: whyOffTable(connection, signedOut) };
  const notDrawing = whyNotDraw(atTable, { playersMayDraw: campaign?.playersMayDraw ?? false });
  const drawOffered = (mayDraw || eraseOnly) && !!currentMap?.imageUrl && imageState !== 'error';
  useEffect(() => {
    if (!drawOffered) setDrawKind(null);
    else if (eraseOnly) setDrawKind((kind) => (kind && kind !== 'eraser' ? 'eraser' : kind));
  }, [drawOffered, eraseOnly]);
  // The drawings the screen draws, and the eraser may find: in Player
  // Preview, those a player is sent.
  const drawingsShown = useCallback(
    () => mapDrawings.drawings.filter((d) => drawingSentTo(isGM && !previewing ? 'GM' : 'PLAYER', d)),
    [mapDrawings.drawings, isGM, previewing],
  );
  // On a map with no grid there are no lines to show, hide or colour, and
  // none to snap to: Snap to grid is not offered there, and is off.
  const hasGrid = !currentMap || hasGridLines(currentMap.gridType);
  // What a cone or a line placed on the map turns about.
  const aimedAround = isHex(gridType) ? 'hex' : hasGrid ? 'square' : 'point';
  const drawingWith = useMemo(() => (hasGrid ? drawSettings : { ...drawSettings, snap: false }), [hasGrid, drawSettings]);
  const drawTool = useDrawTool({
    kind: drawKind, setKind: setDrawKind, settings: drawingWith, mapId: currentMap?.id, grid: currentMap ? mapGrid(currentMap) : null,
    role: userRole, userId: user?.id, drawnDrawings: drawingsShown, mapControls, markDirty, drawings: mapDrawings,
    hoverAt: () => hoverMapPxRef.current, hint: (message) => showToast(message, 'info'),
  });
  // A label's words are held as a chat message's are; the top of the page says so.
  const labelSignedOut = useUnsavedWorkGuard(drawTool.labelUnsaved, { ofCampaign: true });

  // Paint (map/paint/usePaintSurface.ts): the GM painting the picture of a
  // map drawn in CozyVTT, or of a map with no picture, which it gives one.
  // Never offered on an uploaded picture.
  const pictureKind = useMapPictureKind(currentMap, campaign?.id, isGM);
  // The other maps of the campaign whose picture is the one at `address`:
  // Save writes over that picture, so they change too, and are named before.
  const campaignMapList = campaign?.maps;
  const mapsSharingPicture = useCallback((mapId: string, address: string | null | undefined) => {
    const pictureId = extractAssetId(address);
    return pictureId ? (campaignMapList ?? []).filter((m) => m.id !== mapId && extractAssetId(m.imageUrl) === pictureId) : [];
  }, [campaignMapList]);
  const paint = usePaintSurface({
    map: currentMap, picture: shownPicture, pictureKind, pictureFailed: imageError !== null, isGM, mapControls, markDirty,
    campaignId: campaign?.id,
    // The map on screen takes its new picture: a map being prepared hears
    // of it from nothing else, and the server sends the table's map again.
    // No player is on a map being prepared.
    onSaved: (saved, picture) => {
      rememberPictureAsset(picture);
      updateMap(saved.id, saved);
      showToast(isPreparing ? 'Saved. Players see it when you bring them here.' : 'Saved. Players on this map see the new picture.', 'success');
    },
    // Save found the map's picture changed where this page was not told, or
    // pointed another map using the picture at its new address: show the map as it is.
    onMapRead: (latest) => updateMap(latest.id, latest),
    mapsSharing: (mapId, address) => mapsSharingPicture(mapId, address).map((m) => m.id),
    refuse: (message) => showToast(message, 'error'),
    warn: (message) => showToast(message, 'warning'),
    drafts: paintDraftStore(),
    userId: user?.id,
  });
  // Paint not saved is asked about before anything takes it off the screen
  // (map/paint/usePaintGuards.ts). The phone's Back while preparing a map
  // goes back to the table, which asks it through the campaign page.
  const paintGuards = usePaintGuards(paint, { registerViewedMapGuard, holdBack: !preparingHoldsBack(compact, isPreparing) });
  // Save writes over the map's drawn picture (map/paint/savePaint.ts), so it
  // asks first, on every press; a map with no drawn picture is given one
  // without asking. The unsaved-paint question's Save my painting does not
  // ask again: its own words say so.
  const saveOverwrites = pictureKind === 'drawn';
  // The map Save asked about: the question goes with Paint, and with the map.
  const [askingSaveOf, setAskingSaveOf] = useState<string | null>(null);
  const paintSave = paint.save;
  const shownMapId = currentMap?.id ?? null;
  const pressSave = useCallback(() => {
    if (saveOverwrites) setAskingSaveOf(shownMapId);
    else void paintSave();
  }, [saveOverwrites, paintSave, shownMapId]);
  // Drafts of painting on maps since deleted, from another device or tab,
  // are dropped as the GM opens the campaign: they have no map to go back to.
  const draftsPruned = useRef<string | null>(null);
  const campaignMaps = campaign?.maps;
  useEffect(() => {
    const campaignId = campaign?.id;
    const userId = user?.id;
    if (!isGM || !campaignId || !userId || !Array.isArray(campaignMaps) || draftsPruned.current === campaignId) return;
    draftsPruned.current = campaignId;
    const maps = new Set(campaignMaps.map((m) => m.id));
    void dropDrafts(paintDraftStore(), (draft) => draft.userId === userId && draft.campaignId === campaignId && !maps.has(draft.mapId));
  }, [isGM, campaign?.id, user?.id, campaignMaps]);
  // Paint is offered where it opens (map/paint/usePaintSurface.ts).
  const paintOffered = paint.offered;
  // What the map's picture is drawn from: the picture being painted while
  // there is one for this map, else the picture as loaded.
  const terrainSource: CanvasImageSource | null = paint.source ?? mapImage;
  const mapShown = terrainSource !== null;
  // While a picture is being painted it is the map's picture on screen: no
  // notice of a picture missing, loading or failed covers it.
  const shownImageState = paint.source ? 'ready' : imageState;
  // Paint's strokes on their way, for the overlay.
  const paintStrokes = paint.inProgress;
  // Who takes the map's presses (and with Paint its keys) from the token
  // tool and the rest (map/inputOwner.ts), read at every place that keeps
  // them out.
  const inputOwner = mapInputOwner({ painting: paint.on, drawing: drawKind !== null, gmTool: gmTool !== null && isGM });

  // ============================================
  // Helper Functions
  // ============================================

  /**
   * Safely check if socket is connected and can emit events
   */
  const canEmit = (): boolean => {
    return socket !== null && socket !== undefined && socket.getSocket() !== null;
  };

  // Put a held token back where it was picked up. The per-frame moves told
  // every other client where the cursor went; without this release they keep
  // showing the last cursor position until the token next moves. On the map
  // it was picked up on, it goes back to the square this page last heard of,
  // which someone else's move may have changed since.
  const cancelHold = () => {
    showHeldTokenHome();
    endHold();
  };
  /** Tell the table the held token is on its own square again, as the hold goes on or ends. */
  const showHeldTokenHome = () => {
    if (!draggedToken || !currentMap || !canEmit()) return;
    const onItsMap = (heldOnMapRef.current ?? currentMap.id) === currentMap.id;
    const home = (onItsMap ? useGameStore.getState().tokens[draggedToken.id] : undefined) ?? draggedToken;
    socket!.emitTokenMove(releaseHeldToken(home, heldOnMapRef.current ?? currentMap.id));
  };
  /** The hold is over, by a put-down, a put-back or the token going: nothing is held or carried. */
  const endHold = useCallback(() => {
    setDraggedToken(null);
    setDragOffset(null);
    setCarrierSquare(null);
    carryRef.current = null;
    heldIdRef.current = null;
    setPutBackOffered(false);
    setFingerCarrying(false);
  }, []);
  // The map a held token was picked up on, which is where it goes back to if
  // the map changes while it is held.
  const heldOnMapRef = useRef<string | null>(null);
  const putBackHeldToken = useEffectEvent(() => {
    if (draggedToken) cancelHold();
  });
  // A held token goes back when the map changes, and when the map's kind of
  // grid does: the part of the token it is held by is a whole square on one
  // kind and a point on the other, and would put it down a square away.
  useEffect(() => { putBackHeldToken(); }, [currentMap?.id, gridType]);
  // The selection goes when the map changes: the next map starts with
  // nothing selected.
  useEffect(() => {
    useGameStore.getState().selectToken(null);
    setFollowedTokenId(null);
    setPingArmed(false);
  }, [currentMap?.id]);
  // The server passes on a token's frames only inside a drag it was told of
  // on the same connection, so a token held as the connection joins the
  // table, for the first time or after a drop, is picked up again there.
  // Below the map switch: a token that one puts back is not held any more.
  useEffect(() => {
    if (!joinedEpoch || !heldIdRef.current || !heldOnMapRef.current) return;
    socket?.emitTokenMoveStart({ tokenId: heldIdRef.current, mapId: heldOnMapRef.current });
  }, [socket, joinedEpoch]);
  // A held token goes back when the map leaves the page too. The server lets
  // go of a carry only when the connection drops, so a map taken away while
  // it stays open would leave the token where it was last carried on every
  // other screen.
  useEffect(() => () => putBackHeldToken(), []);
  // The token and door menus, and the Roll... pickers the token menu opens,
  // close when the map changes. Each holds the token or the door it was
  // opened on and acts on the map on screen, so it would send the old map's
  // token or door with the new map's id.
  useEffect(() => {
    closeTokenMenu();
    setDoorContextMenu(null);
    setRollPicker(null);
    setNpcRollPicker(null);
    setTemporaryHpTokenId(null);
  }, [currentMap?.id, closeTokenMenu]);
  // A token's details and its menu go when the token does: the GM can remove
  // it, and the fog or the dark take it off a player's page, under a pointer
  // that has not moved.
  const pointedTokenGone = hoverToken !== null && !tokens.some((t) => t.id === hoverToken.id);
  const menuTokenGone = contextMenu !== null && !tokens.some((t) => t.id === contextMenu.token.id);
  useEffect(() => {
    if (pointedTokenGone) setHoverToken(null);
  }, [pointedTokenGone]);
  useEffect(() => {
    if (menuTokenGone) closeTokenMenu();
  }, [menuTokenGone, closeTokenMenu]);
  /**
   * Let go of a held token this page has been told is gone from the map it
   * was picked up on, sending nothing, since there is nothing left to put
   * down or put back: `token:disappeared` took it out of this player's
   * sight, or a `map.changed` for that map no longer carries it (the GM
   * removed it, hid it or moved it to another map). A finger or a pen can
   * hold a token for as long as it likes, so this can happen mid-hold. A
   * token list replaced for another map is the map switch's: it puts the
   * token back on the map it came from.
   */
  const letGoIfGone = useEffectEvent((mapId: string, stillThere: (tokenId: string) => boolean) => {
    if (!draggedToken || heldOnMapRef.current !== mapId || stillThere(draggedToken.id)) return;
    endHold();
  });

  // The wall tools, with the wall selection (map/tools/useWallTool.ts).
  const {
    tool: wallTool, selectKey: wallSelectKey, undoKey: wallUndoKey, redoKey: wallRedoKey, panel: wallPanel,
    wallType, wallColor, snapToGrid, brushSize, snapPoint, findWallAtPoint,
    wallInProgress, polygonPoints, splitHoverPoint, hoveredWallId, nearEndpoint,
    wallErasedIdsRef, wallBrushPointsRef, WALL_ERASE_RADIUS, POLYGON_CLOSE_RADIUS,
    selectedWallIds, setSelectedWallIds, wallMarquee, wallDragEndpointRef, selectedEndpoint,
    sendWall, carryIntoDrags,
  } = useWallTool({
    isGM, currentMap, wallMode, setWallMode, wallSegments,
    pushWallHistory, replaceWallHistory, carryWallHistory, undoWalls, redoWalls, wallHistoryIndex, stepWallHistoryBack, canUndoWalls, canRedoWalls,
    socket, edits: mapEdits, mapControls, rightPanActiveRef, mapImage, picturePlacement: shownPlacement, markDirty, refuse: refuseMapEdit,
  });

  // Player's own token on the current map — used as ruler origin for non-GM users
  const myToken = useMemo(() => {
    if (isGM || !tokens || !user) return null;
    return tokens.find((t) => controlsToken(t, user.id, userRole)) ?? null;
  }, [tokens, user, isGM, userRole]);

  // Effective ruler origin: a player's is where their token stands, the GM's the point clicked
  const myStart = useMemo(() => (myToken && currentMap ? measuredFrom(mapCells(currentMap), myToken) : null), [myToken, currentMap]);
  const effectiveRulerOrigin = isGM ? rulerOrigin : myStart;


  /**
   * Play a brief ethereal audio cue when the spirit layer is toggled.
   * Uses Web Audio API to synthesise a ghostly tone — no external file required.
   *
   * entering=true  → rising tone  (crossing into the spirit realm)
   * entering=false → falling tone (returning to the material plane)
   */
  const playEtherealTransition = useCallback((entering: boolean) => {
    try {
      // Create AudioContext lazily so it survives browser autoplay restrictions
      // (the toggle always happens after a user gesture, so the context can start)
      if (!audioCtxRef.current) {
        audioCtxRef.current = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') ctx.resume();

      // Two slightly-detuned triangle oscillators produce a gentle ethereal "beating" wobble
      const osc1 = ctx.createOscillator();
      const osc2 = ctx.createOscillator();
      const gain = ctx.createGain();
      const filter = ctx.createBiquadFilter();

      osc1.type = 'triangle';
      osc2.type = 'triangle';

      // Lowpass filter softens the tone so it feels distant / ghostly
      filter.type = 'lowpass';
      filter.frequency.value = 900;
      filter.Q.value = 0.8;

      osc1.connect(gain);
      osc2.connect(gain);
      gain.connect(filter);
      filter.connect(ctx.destination);

      const now = ctx.currentTime;
      const lo = 196;  // G3
      const hi = 392;  // G4 (one octave up)

      if (entering) {
        // Crossing into spirit realm — ascending, ethereal
        osc1.frequency.setValueAtTime(lo,      now);
        osc1.frequency.linearRampToValueAtTime(hi, now + 1.2);
        osc2.frequency.setValueAtTime(lo + 1,  now);   // 1 Hz detune → slow wobble
        osc2.frequency.linearRampToValueAtTime(hi + 1, now + 1.2);
      } else {
        // Returning to material plane — descending, fading
        osc1.frequency.setValueAtTime(hi,      now);
        osc1.frequency.linearRampToValueAtTime(lo, now + 1.2);
        osc2.frequency.setValueAtTime(hi + 1,  now);
        osc2.frequency.linearRampToValueAtTime(lo + 1, now + 1.2);
      }

      // Gentle fade-in → sustain → fade-out envelope (kept quiet — ambient, not jarring)
      gain.gain.setValueAtTime(0,    now);
      gain.gain.linearRampToValueAtTime(0.07, now + 0.5);
      gain.gain.setValueAtTime(0.07, now + 1.0);
      gain.gain.linearRampToValueAtTime(0,    now + 1.8);

      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 1.8);
      osc2.stop(now + 1.8);
    } catch {
      // Audio not available — silently degrade
    }
  }, []);

  // ============================================
  // Canvas Sizing
  // ============================================

  /**
   * Update canvas size to match container
   */
  const updateCanvasSize = useCallback(() => {
    // The browser's zoom changes the ratio and fires the window's resize.
    setDeviceRatio(readDeviceRatio());
    if (!containerRef.current) return;

    const rect = containerRef.current.getBoundingClientRect();
    setCanvasSize({ width: rect.width, height: rect.height });
  }, []);

  /**
   * Handle container/window resize.
   * The container also changes size WITHOUT a window resize when the
   * session layout panels are dragged or collapsed, so observe the
   * element directly; the window listener stays as a fallback.
   */
  useEffect(() => {
    updateCanvasSize();

    const handleResize = () => {
      updateCanvasSize();
    };

    window.addEventListener('resize', handleResize);

    const container = containerRef.current;
    const observer = new ResizeObserver(handleResize);
    if (container) observer.observe(container);

    return () => {
      window.removeEventListener('resize', handleResize);
      observer.disconnect();
    };
  }, [updateCanvasSize]);

  /**
   * A window moved to a screen of another density changes the ratio and
   * usually not the size, so no resize reports it. A query for the current
   * resolution stops matching then; it is asked again for the new ratio.
   */
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    let query: MediaQueryList | null = null;
    const onChange = () => {
      setDeviceRatio(readDeviceRatio());
      listen();
    };
    const listen = () => {
      query?.removeEventListener('change', onChange);
      query = window.matchMedia(`(resolution: ${readDeviceRatio()}dppx)`);
      query.addEventListener('change', onChange);
    };
    listen();
    return () => query?.removeEventListener('change', onChange);
  }, []);

  /**
   * Size the three canvases: their CSS size times the ratio in pixels. Done
   * here, after React has written the page and before the browser paints,
   * since assigning a canvas's size clears it; a change repaints every layer.
   */
  useLayoutEffect(() => {
    let changed = false;
    for (const canvas of [terrainCanvasRef.current, tokenCanvasRef.current, canvasRef.current]) {
      if (canvas && sizeBackingStore(canvas, canvasSize.width, canvasSize.height, dpr)) changed = true;
    }
    if (changed) markDirty('terrain', 'tokens', 'overlay');
  }, [canvasSize, dpr, markDirty]);

  // ============================================
  // Map Image Loading
  // ============================================

  /**
   * Load the map's picture when the map or its picture changes. A new
   * picture for the map on screen takes the old one's place only once it
   * has loaded and decoded, in one frame, so every screen keeps the map and
   * its tokens meanwhile; if it does not load, the old one stays and the
   * error shows over it. Paint's copy, while it stands in the picture's
   * place, counts as a picture shown. A map with nothing drawn yet shows its
   * picture as soon as it has loaded.
   */
  const pictureMapId = currentMap?.id;
  const pictureUrl = currentMap?.imageUrl;
  // While Paint holds its own copy of the picture, the page lets go of the
  // decoded one, so a large picture is held once; it is loaded again when
  // Paint lets go (map/paint/usePaintSurface.ts).
  const pictureHeld = paint.holdsPicture;
  // Paint's copy, on screen in the picture's place until the picture is
  // back: a picture loaded meanwhile is decoded ahead too.
  const paintSourceRef = useRef(paint.source);
  paintSourceRef.current = paint.source;
  useEffect(() => {
    setFailedPicture(null);
    if (!pictureMapId || !pictureUrl || pictureHeld) {
      setLoadedPicture(null);
      return;
    }

    let current = true;
    const img = new Image();
    img.crossOrigin = 'anonymous'; // For CORS support

    let shown = false;
    let decodeWait: ReturnType<typeof setTimeout> | undefined;
    const show = () => {
      if (!current || shown) return;
      shown = true;
      clearTimeout(decodeWait);
      setLoadedPicture({ mapId: pictureMapId, url: pictureUrl, image: img });
    };
    img.onload = () => {
      if (mapImageRef.current === null && paintSourceRef.current === null) {
        show();
        return;
      }
      // A picture the browser will not decode ahead, or has not decoded in
      // PICTURE_DECODE_WAIT_MS, is shown anyway, and decoded on its first draw.
      decodeWait = setTimeout(show, PICTURE_DECODE_WAIT_MS);
      void img.decode().catch(() => undefined).then(show);
    };

    img.onerror = () => {
      setFailedPicture({ mapId: pictureMapId, url: pictureUrl });
    };

    // Use the imageUrl directly - backend now returns full paths
    img.src = pictureUrl;

    return () => {
      current = false;
      clearTimeout(decodeWait);
      img.onload = null;
      img.onerror = null;
    };
  }, [pictureMapId, pictureUrl, pictureHeld]);

  // ============================================
  // Spirit Layer Image Loading
  // ============================================

  const spiritMapId = currentMap?.id;
  const spiritUrl = currentMap?.spiritLayerUrl;
  useEffect(() => {
    if (!spiritMapId || !spiritUrl) return;

    const img = new Image();
    img.crossOrigin = 'anonymous';

    img.onload = () => setLoadedSpirit({ mapId: spiritMapId, url: spiritUrl, image: img });
    img.onerror = () => setLoadedSpirit(null);
    img.src = spiritUrl;

    return () => {
      img.onload = null;
      img.onerror = null;
    };
  }, [spiritMapId, spiritUrl]);

  // ============================================
  // Auto-Fit: centre and fit a new map once its picture has loaded and the
  // canvas has a size
  // ============================================

  useEffect(() => {
    // Fit when the picture is ready and the canvas is measured, whichever
    // comes second, once per map. A resize after that leaves the view alone;
    // the Reset View button fits again.
    if (!mapShown || canvasSize.width === 0 || canvasSize.height === 0 || !currentMap?.id) return;
    if (lastFittedMapIdRef.current === currentMap.id) return;

    lastFittedMapIdRef.current = currentMap.id;
    mapControls.fitToScreen(canvasSize.width, canvasSize.height);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mapControls is a new object each render; lastFittedMapIdRef keeps the fit to once per map
  }, [mapShown, currentMap?.id, canvasSize.width, canvasSize.height]);

  // The point in the middle of the view, which a token added with no drop
  // position goes near (map/viewCentre.ts).
  const { screenToGrid } = mapControls;
  const viewedMapId = currentMap?.id;
  useEffect(() => {
    if (!viewedMapId || canvasSize.width === 0 || canvasSize.height === 0) return undefined;
    publishViewCentre(viewedMapId, screenToGrid({ x: canvasSize.width / 2, y: canvasSize.height / 2 }));
    return () => forgetViewCentre(viewedMapId);
  }, [viewedMapId, canvasSize.width, canvasSize.height, screenToGrid]);

  // ============================================
  // WebSocket Event Listeners
  // ============================================

  /**
   * The squares this page has sent by arrow key for each token, oldest
   * first, that the server has not echoed back yet. While a token has any,
   * its next arrow works from the last one (map/selection.ts,
   * settleArrowEcho). A refusal, a map switch or a rejoin ends every wait.
   */
  const arrowSentRef = useRef(new Map<string, Position[]>());
  // The handlers below are registered once and read the viewer's id here.
  const userIdRef = useRef(user?.id);
  userIdRef.current = user?.id;
  useEffect(() => {
    arrowSentRef.current.clear();
  }, [currentMap?.id, joinedEpoch]);
  useEffect(() => {
    if (!socket) return;
    const handleRefusal = () => arrowSentRef.current.clear();
    socket.onServerRefusal(handleRefusal);
    return () => {
      socket.off('error', handleRefusal);
    };
  }, [socket]);

  // Where each token put down here stood before, until the server says where
  // it went: the sign-in is found to have ended as a move or an edit comes,
  // and nothing that was on its way then was made.
  const putDownFromRef = useRef(new Map<string, Position>());
  useEffect(() => { putDownFromRef.current.clear(); }, [currentMap?.id, joinedEpoch]);
  useEffect(() => {
    if (!socket) return;
    const handleRevoked = ({ reason }: AccessRevoked) => {
      if (reason !== 'signed-out') return;
      for (const [tokenId, from] of putDownFromRef.current) useGameStore.getState().applyTokenMove(tokenId, from);
      putDownFromRef.current.clear();
      arrowSentRef.current.clear();
      markDirty('tokens');
      mapEdits.signInEnded();
    };
    socket.on('campaign.access.revoked', handleRevoked);
    return () => { socket.off('campaign.access.revoked', handleRevoked); };
  }, [socket, mapEdits, markDirty]);

  /**
   * Listen for token.moved events from other clients
   */
  useEffect(() => {
    if (!socket) return;

    // Applied only to the tokens of the map they are on (onMapTokens): a GM
    // preparing a map is still sent the table's, and one arriving while a
    // map's tokens are being read waits for them.
    const handleTokenMoved = (event: TokenMovedEvent) => {
      // A drag frame only moves where the token is drawn: nothing to keep for a read.
      useGameStore.getState().onMapTokens(event.mapId, () => applyTokenMoved(event), { hold: event.dragging !== true });
    };
    const applyTokenMoved = (event: TokenMovedEvent) => {
      // Read from the store (not a render closure) so rapid events that arrive
      // in the same macro-task all see the most recently mutated state.
      const store = useGameStore.getState();
      const token = store.tokens[event.tokenId];
      if (!token) return;
      if (!event.dragging) putDownFromRef.current.delete(event.tokenId);
      // A drop while this page waits to hear back about arrow moves of the
      // token: its own echo of an earlier square is not drawn
      // (map/selection.ts).
      const sent = event.dragging ? undefined : arrowSentRef.current.get(event.tokenId);
      if (sent) {
        const settled = settleArrowEcho(sent, event, userIdRef.current);
        if (settled.sent.length > 0) arrowSentRef.current.set(event.tokenId, settled.sent);
        else arrowSentRef.current.delete(event.tokenId);
        if (!settled.draw) return;
      }
      // Glide from where it is drawn, which is where it is held while someone
      // carries it.
      const from = store.heldAt[event.tokenId] ?? token.position;

      // Glide to the new position. Told where it is drawn already, as by the
      // echo of this page's own move, it stays, and one gliding there goes on.
      if (from.x !== event.x || from.y !== event.y) {
        setAnimatingTokens((prev) => {
          const newMap = new Map(prev);
          newMap.set(event.tokenId, {
            fromX: from.x,
            fromY: from.y,
            toX: event.x,
            toY: event.y,
            startTime: Date.now(),
            duration: 200,
          });
          return newMap;
        });
      }

      // Store writes are synchronous — subsequent handlers in the same
      // macro-task (e.g. token:appeared for NPCs) see the correct state. A
      // drag frame only moves where the token is drawn; sight, lighting and
      // explored memory follow it when it is put down.
      store.receiveTokenMove(event.tokenId, { x: event.x, y: event.y }, event.dragging === true);
    };

    // Listen for token moved events.
    //
    // Subscribe through the client rather than the raw io instance: the client
    // keeps a registry and re-attaches on reconnect. Binding to `getSocket()`
    // directly meant this listener died with the socket it was attached to,
    // and since `socket` here is the stable singleton the effect never re-ran
    // to rebind — so remote token movement silently stopped arriving after any
    // reconnect until the page was reloaded.
    socket.onTokenMoved(handleTokenMoved);

    // Cleanup listener on unmount
    return () => {
      socket.off('token.moved', handleTokenMoved);
    };
  }, [socket, setAnimatingTokens]); // handler reads/writes via the store

  // ============================================
  // Map Change
  // Fade transition when currentMap changes +
  // WebSocket listener for remote map switches
  // ============================================

  // Trigger fade-out → fade-in when the active map changes.
  // Sync the prev-spirit ref so transition detection stays accurate.
  // playerSpiritVisible itself is set by loadCampaign (REST) or handleMapChanged (WS).
  useEffect(() => {
    setIsFading(true);
    prevPlayerSpiritVisibleRef.current = playerSpiritVisible;
    const t = setTimeout(() => setIsFading(false), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once per map switch; the spirit flag is only read then
  }, [currentMap?.id]);

  /** What a refused turn says; a ref, so the turns made once keep the newest. */
  const turnRefusedRef = useRef<(err: unknown) => void>(() => undefined);
  turnRefusedRef.current = (err) => {
    // Shown as it is made, as a move is, so it is told of as one where the sign-in or the connection has gone.
    if (isSignedOut() || (apiErrorStatus(err) === undefined && socket?.isAtTable() === false)) socket?.sayNotSent();
    else showToast(apiErrorMessage(err) || 'Could not turn the token. Try again.', 'error');
  };
  /**
   * A token's turns, sent one at a time (map/tokenChanges.ts), told each
   * facing the server sends by the map.changed listener below.
   */
  const [tokenTurns] = useState(() => createTokenChanges<Pick<Token, 'rotation'>>({
    send: ({ campaignId, mapId, tokenId }, turn) => api.updateToken(campaignId, mapId, tokenId, turn),
    show: ({ mapId, tokenId }, turn) => useGameStore.getState().patchToken(tokenId, turn, mapId),
    refused: (err) => turnRefusedRef.current(err),
  }));

  // Listen for map.changed events broadcast by the GM.
  //
  // Through the client, never the raw socket: the client rebuilds its socket
  // on a manual reconnect and re-attaches only what was registered with it.
  // Bound to `getSocket()` this listener died with the first socket, so after
  // the browser came back online a player never received another map change,
  // and with it the GM's Hide or Obscure.
  //
  // The handler is registered once, so it reads the role and the campaign's
  // spirit flag through refs: either can change without a reload, as in a GM
  // handover, and a former GM kept skipping the spirit-realm update below
  // while a new GM heard the crossing sound.
  const userRoleRef = useRef(userRole);
  userRoleRef.current = userRole;
  const spiritLayerEnabledRef = useRef(campaign?.spiritLayerEnabled);
  spiritLayerEnabledRef.current = campaign?.spiritLayerEnabled;
  useEffect(() => {
    if (!socket) return;

    const handleMapChanged = ({ mapData, spiritVisible: sv }: { mapId: string; mapData: CampaignMap; spiritVisible?: boolean }) => {
      // Each facing as the server stores it, another member's turn included,
      // for a refused turn of this page's to put back.
      for (const t of mapData.tokens ?? []) tokenTurns.heard({ mapId: mapData.id, tokenId: t.id }, { rotation: t.rotation });
      // The table's map, which this page shows with its tokens unless the
      // GM is preparing another here; then only the table's map follows.
      if (!receiveTableMap(mapData)) return;
      letGoIfGone(mapData.id, (tokenId) => (mapData.tokens ?? []).some((t) => t.id === tokenId));

      // For non-GMs: track whether this player is personally in the spirit realm.
      // Play the ethereal audio cue if they are crossing in or out.
      if (userRoleRef.current !== 'GM' && sv !== undefined) {
        const prev = prevPlayerSpiritVisibleRef.current;
        if (sv !== prev) {
          prevPlayerSpiritVisibleRef.current = sv;
          setPlayerSpiritVisible(sv);
          // Only play for individual crossings that aren't covered by the global toggle handler
          // (global toggle already plays via handleSpiritLayerToggled)
          if (!spiritLayerEnabledRef.current) {
            playEtherealTransition(sv);
          }
        }
      }
    };

    socket.onMapChanged(handleMapChanged);
    return () => {
      socket.off('map.changed', handleMapChanged);
    };
  }, [socket, receiveTableMap, setPlayerSpiritVisible, playEtherealTransition, tokenTurns]);

  // ============================================
  // Spirit Layer WebSocket Listeners
  // ============================================

  useEffect(() => {
    if (!socket) return;

    const handleSpiritLayerToggled = (data: SpiritLayerToggledBroadcast) => {
      // Play ethereal audio cue — ascending when entering, descending when leaving
      playEtherealTransition(data.visible);
      // Fade spirit layer in/out over 0.5 s then restore
      setSpiritLayerOpacity(0);
      setTimeout(() => {
        updateCampaignSpiritLayer(data.visible);
        setSpiritLayerOpacity(1);
      }, 500);
    };

    const handleSpiritTokenToggled = (data: SpiritLayerTokenToggledBroadcast) => {
      // Only on the map it is on: the GM is told of a toggle on any map.
      useGameStore.getState().onMapTokens(data.mapId, () => {
        useGameStore.getState().patchToken(data.tokenId, { visible: data.visible });
      });
    };

    const handleSpiritStyleChanged = (data: { style: string }) => {
      // Update campaign.spiritLayerStyle for all clients in real time
      updateCampaignSpiritLayer(campaign?.spiritLayerEnabled ?? false, data.style);
    };

    // Through the client's own table, so these survive a rebuilt socket.
    socket.onSpiritLayerToggled(handleSpiritLayerToggled);
    socket.onSpiritLayerTokenToggled(handleSpiritTokenToggled);
    socket.onSpiritLayerStyleChanged(handleSpiritStyleChanged);

    return () => {
      socket.off('spirit_layer.toggled', handleSpiritLayerToggled);
      socket.off('spirit_layer.token.toggled', handleSpiritTokenToggled);
      socket.off('spirit_layer.style_changed', handleSpiritStyleChanged);
    };
  }, [socket, updateCampaignSpiritLayer, campaign?.spiritLayerEnabled, playEtherealTransition]);

  // ============================================
  // Vibe Tracker WebSocket Listener
  // ============================================

  useEffect(() => {
    if (!socket) return;

    const handleVibeUpdated = (data: VibeUpdatedBroadcast) => {
      updateVibe(data.period, data.hue, data.filter);
    };

    // Through the client's own table, so this survives a rebuilt socket.
    socket.onVibeUpdated(handleVibeUpdated);
    return () => {
      socket.off('vibe.updated', handleVibeUpdated);
    };
  }, [socket, updateVibe]);

  // ============================================
  // Load Walls & Fog on Map Change
  // ============================================
  useEffect(() => {
    // A fresh undo history per map: one carried over from the previous map
    // would undo the new map's walls into the old map's.
    if (!currentMap) {
      resetWallHistory([]);
      setFogState(null);
      setRevealedCells(null);
      return;
    }

    // Load wall segments and light sources from the map response (included in GET /maps/:id)
    resetWallHistory((currentMap.wallSegments as WallSegment[] | undefined) ?? []);
    setLightSources((currentMap.lights as LightSource[] | undefined) ?? []);

    // Drop the offscreen lighting canvases when the map changes
    lightingOffscreenRef.current = null;
    lightCoverageOffscreenRef.current = null;
    lightOnlyOffscreenRef.current = null;
    lightingCompositeRef.current = null;
    // A change to the same map's walls or lights arrives through the socket;
    // loading them here again would wipe the GM's undo history.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loads once per map switch
  }, [currentMap?.id]);

  // The stored walls and lights are asked for once the campaign is joined,
  // and again after each rejoin, so a change missed while disconnected
  // arrives. The answers carry no operation id and are applied like any
  // other change.
  useWallLightRequest(socket, currentMap?.id, joinedEpoch);

  // Fog state is requested whenever the map changes or fog is switched on for
  // it (GMs get the full grid, players their revealed cells), once the socket
  // can be answered and again after a reconnect. Off: nothing to ask for.
  // A GM's asks again when the map lies another way on its picture: a box
  // drawn just before was not applied by the server, and shows here until the
  // fog as it is arrives.
  useFogStateRequest(socket, currentMap?.id, fogEnabled, joinedEpoch, isGM && currentMap ? JSON.stringify(drawnMapOf(currentMap)) : '');

  // Explored memory: the cells this viewer's vision has covered on this map,
  // as the server remembers them. Whose memory depends on whose eyes: a
  // player's own, or the player the GM is previewing as; the GM's own view
  // explores as nobody.
  const explorationEnabled = currentMap?.explorationEnabled ?? true;
  const exploringAs = previewing ? previewMemoryUser(previewViewer, tokens, campaign?.memberships ?? []) : (isGM ? null : user?.id ?? null);
  const { exploredCells, addExplored } = useExploredMemory(
    socket,
    currentMap,
    explorationEnabled && (currentMap?.lightingEnabled ?? false),
    exploringAs,
    joinedEpoch
  );
  const exploredScratchRef = useRef<HTMLCanvasElement | null>(null);
  const lastExploredReportRef = useRef(0);
  // The remembered cells as a raster, one pixel per grid square, rebuilt only
  // when the set changes; the lighting layer scales it to the map.
  const exploredWidth = currentMap?.width;
  const exploredHeight = currentMap?.height;
  const exploredRaster = useMemo<HTMLCanvasElement | null>(() => {
    if (exploredWidth === undefined || exploredHeight === undefined || !exploredCells || exploredCells.size === 0) return null;
    const raster = document.createElement('canvas');
    raster.width = exploredWidth;
    raster.height = exploredHeight;
    const rctx = raster.getContext('2d');
    if (!rctx) return null;
    const img = rctx.createImageData(raster.width, raster.height);
    for (const idx of exploredCells) {
      if (idx >= 0 && idx < raster.width * raster.height) img.data[idx * 4 + 3] = 255;
    }
    rctx.putImageData(img, 0, 0);
    return raster;
  }, [exploredCells, exploredWidth, exploredHeight]);

  // ============================================
  // Wall & Fog WebSocket Listeners
  // ============================================
  // These listeners, and the pings' below, read only which map is open.
  const currentMapId = currentMap?.id;
  useEffect(() => {
    if (!socket) return;
    const socketInstance = socket.getSocket();
    if (!socketInstance) return;

    // Wall and light changes from the server. Each is applied unless it is
    // the echo of this page's own edit, which is drawn already: the GM's page
    // too, so a player's door toggle or a change made through the API reaches
    // it. They are carried into the whole undo history, so the GM's undo does
    // not put back what someone else changed. The role plays no part, so a
    // GM handover without a reload changes nothing here. A wall drag in
    // progress takes them too, so its drop does not put them back.
    const carryIncoming = (change: (walls: WallSegment[]) => WallSegment[]) => {
      carryWallHistory(change);
      carryIntoDrags(change);
    };
    const handleWallAdded = (data: { mapId: string; segment: WallSegment; opId?: string }) => {
      if (ownEdits.isOwn(data)) return;
      if (!currentMapId || data.mapId !== currentMapId) return;
      mapEdits.heard('walls', data.segment.id);
      carryIncoming((walls) => walls.some((s) => s.id === data.segment.id)
        ? walls.map((s) => s.id === data.segment.id ? data.segment : s)
        : [...walls, data.segment]);
    };

    const handleWallRemoved = (data: { mapId: string; segmentId: string; opId?: string }) => {
      if (ownEdits.isOwn(data)) return;
      if (!currentMapId || data.mapId !== currentMapId) return;
      mapEdits.heard('walls', data.segmentId);
      carryIncoming((walls) => walls.filter((s) => s.id !== data.segmentId));
    };

    const handleWallUpdated = (data: { mapId: string; segment: WallSegment; opId?: string }) => {
      if (ownEdits.isOwn(data)) return;
      if (!currentMapId || data.mapId !== currentMapId) return;
      mapEdits.heard('walls', data.segment.id);
      carryIncoming((walls) => walls.map((s) => s.id === data.segment.id ? data.segment : s));
    };

    const handleWallsReplaced = (data: { mapId: string; segments: WallSegment[]; opId?: string }) => {
      if (ownEdits.isOwn(data)) return;
      if (!currentMapId || data.mapId !== currentMapId) return;
      // The full stored list, from another page, the API or walls:request.
      carryIncoming(() => data.segments);
      mapEdits.tookWhole('walls');
    };

    const handleFogUpdated = (data: { mapId: string; fogState: FogState }) => {
      if (!currentMapId || data.mapId !== currentMapId) return;
      // Track newly-revealed cells for fade animation
      setFogState((prev) => {
        if (prev) {
          data.fogState.revealed.forEach((revealed, i) => {
            if (revealed && !prev.revealed[i]) {
              revealOpacityRef.current.set(i, 1.0); // Start fade animation
            }
          });
        }
        return data.fogState;
      });
      mapEdits.tookWhole('fog');
    };

    const handleFogCells = (data: { mapId: string; revealedCells: number[] }) => {
      if (!currentMapId || data.mapId !== currentMapId) return;
      setRevealedCells((prev) => {
        const newSet = new Set<number>(data.revealedCells);
        // Animate newly revealed cells
        newSet.forEach((idx) => {
          if (!prev?.has(idx)) revealOpacityRef.current.set(idx, 1.0);
        });
        return newSet;
      });
      mapEdits.tookWhole('fog');
    };

    // A token came into this player's sight or out of the fog (or moved while
    // visible). Store writes are synchronous, so if token:appeared fires for
    // multiple tokens in the same macro-task (server re-sync after player
    // move), each call builds on the previous result.
    //
    // The GM's page has every token of its map, so one sent to it was added
    // or changed on the map being prepared, by another page or a script, and
    // is taken whole. A turn this page is still sending stays as it is shown.
    const handleTokenAppeared = (data: { token: Token; mapId: string }) => {
      useGameStore.getState().onMapTokens(data.mapId, () => {
        const store = useGameStore.getState();
        if (userRoleRef.current !== 'GM') {
          store.revealToken(data.token);
          return;
        }
        const turning = tokenTurns.heard({ mapId: data.mapId, tokenId: data.token.id }, { rotation: data.token.rotation });
        const shown = store.tokens[data.token.id];
        store.addToken(turning && shown ? { ...data.token, rotation: shown.rotation } : data.token);
      });
    };

    // A token left this player's sight, or the fog covered it
    const handleTokenDisappeared = (data: { tokenId: string; mapId: string }) => {
      useGameStore.getState().onMapTokens(data.mapId, () => {
        letGoIfGone(data.mapId, (tokenId) => tokenId !== data.tokenId);
        useGameStore.getState().removeToken(data.tokenId);
      });
    };

    // Dynamic lighting toggle broadcast from GM
    // Every per-map flag arrives on one event, so a GM changing any of them
    // in Edit Map or a control panel reaches every client at once. For a map
    // the GM is preparing it also carries what the map is drawn from (its
    // name, picture, size, type and scale), which the table has from
    // map.changed.
    // Only what it carries changes, on the map as it is now: spreading the map
    // this listener captured put back a picture or grid size edited since.
    const handleSettingsUpdated = ({ mapId, ...settings }: MapSettingsBroadcast) => {
      // The table's map or the one being prepared, whichever it names.
      updateMap(mapId, (latest) => ({ ...latest, ...settings }));
    };

    socketInstance.on('token:appeared', handleTokenAppeared);
    socketInstance.on('token:disappeared', handleTokenDisappeared);
    socketInstance.on('map:settings:updated', handleSettingsUpdated);

    // Light source events, applied unless they echo this page's own edit,
    // as for walls above.
    const handleLightAdded = (data: { mapId: string; light: LightSource; opId?: string }) => {
      if (ownEdits.isOwn(data)) return;
      if (!currentMapId || data.mapId !== currentMapId) return;
      hearLight(data.light.id, data.light);
      setLightSources((prev) => prev.some((l) => l.id === data.light.id)
        ? prev.map((l) => l.id === data.light.id ? data.light : l)
        : [...prev, data.light]);
    };
    const handleLightRemoved = (data: { mapId: string; lightId: string; opId?: string }) => {
      if (ownEdits.isOwn(data)) return;
      if (!currentMapId || data.mapId !== currentMapId) return;
      hearLight(data.lightId, null);
      setLightSources((prev) => prev.filter((l) => l.id !== data.lightId));
    };
    const handleLightUpdated = (data: { mapId: string; light: LightSource; opId?: string }) => {
      if (ownEdits.isOwn(data)) return;
      if (!currentMapId || data.mapId !== currentMapId) return;
      hearLight(data.light.id, data.light);
      setLightSources((prev) => prev.map((l) => l.id === data.light.id ? data.light : l));
    };
    const handleLightsReplaced = (data: { mapId: string; lights: LightSource[]; opId?: string }) => {
      if (ownEdits.isOwn(data)) return;
      if (!currentMapId || data.mapId !== currentMapId) return;
      setLightSources(data.lights);
      mapEdits.tookWhole('lights');
    };

    socketInstance.on('wall:added', handleWallAdded);
    socketInstance.on('wall:removed', handleWallRemoved);
    socketInstance.on('wall:updated', handleWallUpdated);
    socketInstance.on('walls:replaced', handleWallsReplaced);
    socketInstance.on('fog:updated', handleFogUpdated);
    socketInstance.on('fog:cells', handleFogCells);
    socketInstance.on('light:added', handleLightAdded);
    socketInstance.on('light:removed', handleLightRemoved);
    socketInstance.on('light:updated', handleLightUpdated);
    socketInstance.on('lights:replaced', handleLightsReplaced);

    return () => {
      socketInstance.off('token:appeared', handleTokenAppeared);
      socketInstance.off('token:disappeared', handleTokenDisappeared);
      socketInstance.off('map:settings:updated', handleSettingsUpdated);
      socketInstance.off('wall:added', handleWallAdded);
      socketInstance.off('wall:removed', handleWallRemoved);
      socketInstance.off('wall:updated', handleWallUpdated);
      socketInstance.off('walls:replaced', handleWallsReplaced);
      socketInstance.off('fog:updated', handleFogUpdated);
      socketInstance.off('fog:cells', handleFogCells);
      socketInstance.off('light:added', handleLightAdded);
      socketInstance.off('light:removed', handleLightRemoved);
      socketInstance.off('light:updated', handleLightUpdated);
      socketInstance.off('lights:replaced', handleLightsReplaced);
    };
  }, [socket, currentMapId, joinedEpoch, ownEdits, mapEdits, updateMap, carryWallHistory, carryIntoDrags, hearLight, revealOpacityRef, tokenTurns]);

  // ============================================
  // Map pings — receive, name, and expire
  // ============================================

  /**
   * Resolve a pinger's display name from state the client already holds — the
   * ping event carries only a user id. The campaign owner gets a GM membership
   * row on creation, so the roster covers everyone; an unresolved id just
   * draws the ping without a label rather than failing.
   */
  const resolvePingerName = useCallback((userId: string): string => {
    if (userId === user?.id) return user?.displayName ?? 'You';
    return campaign?.memberships?.find((m) => m.userId === userId)?.user?.displayName ?? '';
  }, [user?.id, user?.displayName, campaign?.memberships]);

  useEffect(() => {
    if (!socket) return;

    const timers: ReturnType<typeof setTimeout>[] = [];

    const handlePinged = (data: MapPingedBroadcast) => {
      // Ignore pings for a map this client isn't looking at.
      if (!currentMapId || data.mapId !== currentMapId) return;

      const id = `${data.userId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const ping: ActivePing = {
        id,
        x: data.x,
        y: data.y,
        name: resolvePingerName(data.userId),
        color: playerColor(data.userId),
        startedAt: Date.now(),
      };

      // Cap the list as a client-side backstop to the server's rate limiter.
      setPings((prev) => [...prev.slice(-19), ping]);
      timers.push(setTimeout(() => {
        setPings((prev) => prev.filter((p) => p.id !== id));
      }, PING_DURATION_MS));
    };

    // Through the client's table, not the socket.io instance: a rebuilt
    // socket after a reconnect gets the listener back only this way.
    socket.onMapPinged(handlePinged);
    return () => {
      socket.off('map.pinged', handlePinged);
      timers.forEach(clearTimeout);
    };
  }, [socket, currentMapId, resolvePingerName]);

  // Switching maps drops any pings still in flight on the old one.
  useEffect(() => {
    setPings([]);
  }, [currentMap?.id]);

  // ============================================
  // Keyboard: Tab (ping), Escape, the token keys (map/keyboard.ts), and for
  // the GM the wall keys, Ctrl+Z (undo), Ctrl+Y / Ctrl+Shift+Z (redo)
  // ============================================
  // The listener is added once and reads the tools as they are at the key
  // press, so a tool chosen since is the one Escape asks.
  const onMapKeyDown = useEffectEvent((e: KeyboardEvent) => {
    // A key typed into a text box, a note or a dialog is left to it: none
    // of the shortcuts below apply.
    if (isTypingInto(e.target) || isTypingInto(document.activeElement)) return;

    // ── Tab: ping at the cursor ──────────────────────────────────────
    // Tab is the keyboard-navigation key and this listener is on `window`,
    // so it is claimed only while the map's focus stop has the keyboard (a
    // click on the map gives it) and the pointer is over the map. With focus
    // anywhere else, a panel divider or the page itself included, Tab keeps
    // navigating as normal. Beside the map's picture it pings nothing, like
    // the Ping button and a long-press.
    if (e.key === 'Tab' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
      const at = hoverMapPxRef.current;
      if (!at || !currentMap) return;
      if (document.activeElement !== layersRef.current) return;
      // Paint takes the map's keys: Tab moves on.
      if (inputOwner === 'paint') return;

      e.preventDefault();
      pingMapPx(at);
      return;
    }

    if (e.key === 'Escape') {
      // A picker, a menu or a dialog that closed on this press has used it.
      if (e.defaultPrevented) return;
      // Each press lets go of one thing, the most transient first: a menu
      // open on the map, then the armed Ping, then a held token, then the
      // tools, then the selection.
      if (contextMenu || doorContextMenu) {
        closeTokenMenu();
        setDoorContextMenu(null);
        focusMap();
        return;
      }
      if (pingArmed) {
        setPingArmed(false);
        return;
      }
      if (draggedToken) {
        cancelHold();
        return;
      }
      // The tools are asked in this order. The measuring tools come last on
      // purpose: the ruler and the AoE template are not mutually exclusive with
      // the wall and light tools, so one can sit armed while a wall is half-drawn.
      // Esc has to cancel the more transient thing first, or it would
      // put that away instead.
      for (const tool of [paint.tool, fogTool, wallTool, lightTool, drawTool.tool, measuring]) {
        if (tool.escape?.()) return;
      }
      if (selectedTokenId) useGameStore.getState().selectToken(null);
      return;
    }

    // While Paint is on, the keys every other tool takes are its own.
    if (paint.key(e, keyBelongsToMap(e, layersRef.current))) return;

    // A GM's arrows, Ctrl+A, Delete and Backspace go to the wall selection
    // first, so the walls keep the arrows while the select tool holds some.
    if (isGM && currentMap && wallSelectKey(e)) return;

    // The keys that act on the selected token, behind their own guard.
    if (tokenKey(e)) return;

    // Only handle undo/redo for GM with active map
    if (!isGM || !currentMap) return;

    const isCtrl = e.ctrlKey || e.metaKey;
    // Shift or Caps Lock types a capital.
    const letter = e.key.toLowerCase();

    if (isCtrl && letter === 'z' && !e.shiftKey) {
      e.preventDefault();
      wallUndoKey();
    } else if (isCtrl && (letter === 'y' || (letter === 'z' && e.shiftKey))) {
      e.preventDefault();
      wallRedoKey();
    }
  });
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => onMapKeyDown(e);
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // ============================================
  // Canvas Rendering
  // ============================================

  /**
   * The visibility rule's inputs for a set of viewer tokens on this map, from
   * the memoized raycasts. The token layer (what to draw in preview), the
   * lighting layer and the door filter all ask this, so they cannot disagree.
   */
  const ruleFor = useCallback((myTokens: readonly Token[], viewport: Viewport) => {
    const enabledLights = lightsThatShine(lightSources);
    const globalIllumination = currentMap?.globalIllumination ?? true;
    const vision = visionCacheRef.current.compute(myTokens, enabledLights, wallSegments, viewport, { globalIllumination });
    const viewers: Viewer[] = myTokens.map((t, i) => ({
      cx: vision.tokenSight[i].cx,
      cy: vision.tokenSight[i].cy,
      sight: vision.tokenSight[i].poly,
      darkvisionPx: gridSquaresToPx(sightRadiusInCells(t.sightRadius), viewport.gridSize),
      selfPx: gridSquaresToPx(ownReach(t.size), viewport.gridSize),
    }));
    const lits: Lit[] = enabledLights.map((l, i) => ({
      cx: l.x,
      cy: l.y,
      reach: vision.lightVision[i].poly,
      brightPx: gridSquaresToPx(l.brightRadius, viewport.gridSize),
      dimPx: gridSquaresToPx(l.dimRadius, viewport.gridSize),
    }));
    const inside: InsideFn = (p, poly) => poly.points.length >= 3 && isPointVisible(p, poly);
    // Closed doors lie exactly on a sight polygon's boundary, so each viewer
    // tests the point nudged 2px toward itself, as the door filter always has.
    const canSee = (x: number, y: number) => viewers.some((v) => {
      const dx = v.cx - x;
      const dy = v.cy - y;
      const d = Math.hypot(dx, dy) || 1;
      return isSeen({ x: x + (dx / d) * 2, y: y + (dy / d) * 2 }, [v], lits, globalIllumination, inside);
    });
    return { vision, enabledLights, globalIllumination, canSee };
  }, [lightSources, wallSegments, currentMap?.globalIllumination]);

  /**
   * Who is asking which doors the map offers (doorAccess.ts): the viewer's
   * role, and on a lit map what their own tokens can see, by the rule the
   * walls layer shows doors by.
   */
  const doorViewer = useCallback((): DoorViewer => {
    const lightingEnabled = currentMap?.lightingEnabled ?? false;
    // Manual fog as this player has it: the squares their screen shows.
    const fog = currentMap && !isGM && effectiveRevealedCells
      ? {
          grid: { fogCols: currentMap.width, fogRows: currentMap.height, cellPx: currentMap.gridSize },
          isRevealed: (cell: number) => effectiveRevealedCells.has(cell),
        }
      : null;
    if (!currentMap || !lightingEnabled || isGM) return { role: userRole, lightingEnabled, canSee: () => true, fog };
    const viewport = viewportOf(currentMap, mapControls.zoom, mapControls.panOffset);
    return { role: userRole, lightingEnabled, canSee: ruleFor(tokens.filter(viewerOwn), viewport).canSee, fog };
  }, [currentMap, isGM, userRole, mapControls.zoom, mapControls.panOffset, ruleFor, tokens, viewerOwn, effectiveRevealedCells]);

  // Doors with no wall, fog or light tool up (map/tools/useDoorTool.ts).
  const { tool: doorTool, doorAt, setDoorType, hoveredDoorId, setHoveredDoorId } = useDoorTool({
    mapId: currentMap?.id, wallSegments, doorViewer, zoom: mapControls.zoom,
    wallMode, fogMode, lightMode, holdingToken: draggedToken !== null,
    tokenTakesClick: (at) => draggedToken !== null || getMovableTokenAt(at) !== null,
    carryWallHistory, canSend: mapEdits.canSend, sendWall, showToast, markDirty,
  });

  /** The door whose menu is open, drawn lit as one pointed at is. */
  const menuDoorId = doorContextMenu?.door.id ?? null;

  /**
   * Draw the TERRAIN layer (bottom canvas): map image, grid, manual fog,
   * spirit imagery. Static during a token drag. The three layers stack
   * terrain → tokens → overlay, which reproduces the old single-canvas draw
   * order exactly (fog under spirit/tokens, darkness over tokens, overlays
   * on top) — do not change the split without a screenshot comparison.
   */
  const drawTerrain = useCallback(() => {
    const canvas = terrainCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    clearLayer(ctx);

    // No map, or no picture yet: the page's own message over the canvas
    // says which (shownImageState).
    if (!currentMap || !terrainSource) {
      dropHexLines(hexLinesRef);
      return;
    }

    const viewport = viewportOf(currentMap, mapControls.zoom, mapControls.panOffset);

    drawSaved(ctx, () => {
      applyViewport(ctx, viewport, dpr);

      const renderIsGM = isGM && !previewing;
      // isInSpiritRealm is true if the campaign-wide toggle is on OR this
      // specific non-GM player has personally crossed into the spirit realm. A
      // preview is in it when the previewed viewer is.
      const spiritActive = campaign?.spiritLayerEnabled ?? false;
      const isInSpiritRealm = previewing
        ? previewedPlane === 'spirit'
        : spiritActive || (userRole !== 'GM' && playerSpiritVisible);

      // 1. Map image (Material Plane), or the picture being painted, which is
      //    the whole map's. Paint shows the material plane, without the GM's
      //    fog and the spirit layer, so what is painted is what is seen.
      const area = pictureArea(currentMap, paint.source ? STRETCHED : shownPlacement, sizeOfPicture(terrainSource));
      drawMapImage(ctx, {
        mapImage: terrainSource,
        area,
        spiritActive: spiritActive && !paint.on,
        isGM: renderIsGM,
        gmViewBothPlanes,
      }, viewport);

      // The part of the map on screen, which the drawings and hexes are culled to.
      const visible = canvasSize.width > 0 && canvasSize.height > 0
        ? {
          minX: -mapControls.panOffset.x / mapControls.zoom,
          minY: -mapControls.panOffset.y / mapControls.zoom,
          maxX: (canvasSize.width - mapControls.panOffset.x) / mapControls.zoom,
          maxY: (canvasSize.height - mapControls.panOffset.y) / mapControls.zoom,
        }
        : null;
      // 1b. The ground layer's drawings, under the grid. Only the GM may draw
      //     there, and nothing does: a drawn map is painted into its picture.
      drawDrawings(ctx, { drawings: mapDrawings.drawings, layer: 'GROUND', showGmOnly: renderIsGM, visible, cache: drawingCache }, viewport);

      // 2. Grid overlay
      if (showGrid) {
        const view = visible && { x: visible.minX, y: visible.minY, w: visible.maxX - visible.minX, h: visible.maxY - visible.minY };
        drawGrid(ctx, { gridColor, view, kept: { cache: hexLinesRef, dpr } }, viewport);
      } else {
        dropHexLines(hexLinesRef);
      }

      // 3. The GM's translucent fog, under the spirit layer and tokens so they
      //    stay visible through it. A player's fog is opaque and has to cover
      //    walls, doors and light glows too, so it is drawn on the overlay.
      if (renderIsGM && !paint.on) {
        drawFog(ctx, {
          isGM: true,
          fogState: effectiveFogState,
          revealedCells: null,
          revealOpacity: revealOpacityRef.current,
        }, viewport);
      }

      // 4. Spirit layer image (the Ethereal Plane)
      if (spiritLayerImage && !paint.on) {
        drawSpiritLayer(ctx, {
          spiritLayerImage,
          area,
          spiritLayerOpacity,
          spiritActive,
          isInSpiritRealm,
          isGM: renderIsGM,
          gmViewBothPlanes,
        }, viewport);
      }
    });
  }, [currentMap, terrainSource, shownPlacement, paint.source, paint.on, mapControls.panOffset, mapControls.zoom, dpr, userRole, campaign?.spiritLayerEnabled, playerSpiritVisible, gmViewBothPlanes, showGrid, gridColor, effectiveFogState, previewing, previewedPlane, spiritLayerImage, spiritLayerOpacity, isGM, revealOpacityRef, canvasSize.width, canvasSize.height, mapDrawings.drawings, drawingCache]);

  /**
   * What the tokens are drawn from this frame: on their own layer, and over a
   * player's fog on the overlay, which must show no token the first does not.
   */
  const tokenDrawState = useCallback((map: CampaignMap, viewport: Viewport): TokenDrawState => {
    // In Player Preview only the tokens that player would have are drawn:
    // their own, and what the visibility rule says they see. Hidden and
    // off-plane tokens, which the server never sends a player, are dropped.
    let drawn = tokens;
    if (previewing) {
      const rule = (map.lightingEnabled ?? false) ? ruleFor(tokens.filter(viewerOwn), viewport) : null;
      drawn = previewTokens(tokens, viewerOwn, previewControls, rule?.canSee ?? null, viewport, previewedPlane);
    }
    const held = previewing ? (drawn.find((t) => t.id === draggedToken?.id) ?? null) : draggedToken;
    return {
      tokens: drawn,
      tokenImages,
      animatingTokens,
      heldAt,
      now: Date.now(),
      // In a preview the ghost is the token as the viewer is sent it, or
      // nothing when the viewer would not have it at all.
      draggedToken: held,
      heldDrawnAt: held
        ? heldDrawnAt(
          tokens.find((t) => t.id === held.id) ?? held,
          carrierSquare && dragOffset ? { square: carrierSquare, offset: dragOffset } : null,
          map,
        )
        : null,
      hoverTokenId: hoverToken?.id ?? null,
      revealedCells: viewerRevealed,
      isGM: isGM && !previewing,
      gmShowSpiritTokens,
      gmViewBothPlanes,
      spiritAccentColor: getSpiritAccentColor(campaign?.spiritLayerStyle),
      characterHpCache,
      isOwnToken: viewerOwn,
      currentTurnTokenId,
      // Held at mid-breath under reduced motion, where no pulse loop runs.
      pulsePhase: prefersReducedMotion ? 0.5 : pulsePhaseAt(Date.now()),
      peekTokenId,
      selectedTokenId,
      conditionSystem,
    };
  }, [campaign?.spiritLayerStyle, conditionSystem, tokens, tokenImages, animatingTokens, heldAt, draggedToken, dragOffset, carrierSquare, hoverToken, viewerRevealed, viewerOwn, previewing, previewedPlane, ruleFor, gmShowSpiritTokens, gmViewBothPlanes, characterHpCache, currentTurnTokenId, prefersReducedMotion, peekTokenId, selectedTokenId, isGM, previewControls]);

  /**
   * Draw the TOKENS layer (middle canvas): every token + the drag ghost.
   * The hot path — repaints each frame of a token drag. No raycasting here.
   */
  const drawTokensLayer = useCallback(() => {
    const canvas = tokenCanvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    clearLayer(ctx);
    if (!currentMap || !mapShown) return;

    const viewport = viewportOf(currentMap, mapControls.zoom, mapControls.panOffset);

    drawSaved(ctx, () => {
      applyViewport(ctx, viewport, dpr);

      // 5. Tokens (+ drag ghost)
      drawTokens(ctx, tokenDrawState(currentMap, viewport), viewport);
    });
  }, [currentMap, mapShown, mapControls.panOffset, mapControls.zoom, dpr, tokenDrawState]);

  /**
   * Draw the OVERLAY layer (top canvas): dynamic-lighting darkness, GM light
   * icons, walls, GM tool previews, ruler/AoE, fog brush cursor. This is also
   * the pointer-input surface. Memoized vision raycasting lives here.
   */
  const drawOverlay = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    clearLayer(ctx);
    if (!currentMap || !mapShown) return;

    const viewport = viewportOf(currentMap, mapControls.zoom, mapControls.panOffset);

    drawSaved(ctx, () => {
      applyViewport(ctx, viewport, dpr);

      const renderIsGM = isGM && !previewing;

      // Manual fog for a player is drawn whatever fails before it (below):
      // a step that throws must not leave the picture and the tokens under
      // the fog showing.
      let failed = false;
      try {
        // 6. Dynamic lighting — raycast visibility darkness over tokens.
        //    GM always sees all; "Preview player view" simulates player vision.
        //    The vision polygons also feed the walls layer's door LOS filter.
        const lightingEnabled = currentMap.lightingEnabled ?? false;
        // Whether this viewer can make out a point, by the shared visibility rule.
        // Everything is seen until lighting says otherwise.
        let canSee: (x: number, y: number) => boolean = () => true;
        if (lightingEnabled && !renderIsGM) {
          const myTokens = tokens.filter(viewerOwn);
          const rule = ruleFor(myTokens, viewport);
          canSee = rule.canSee;
          drawDynamicLighting(ctx, {
            myTokens,
            enabledLights: rule.enabledLights,
            tokenVision: rule.vision.tokenVision,
            tokenSight: rule.vision.tokenSight,
            lightVision: rule.vision.lightVision,
            globalIllumination: rule.globalIllumination,
            lightingCanvas: lightingOffscreenRef,
            coverageCanvas: lightCoverageOffscreenRef,
            lightCanvas: lightOnlyOffscreenRef,
            explored: explorationEnabled ? exploredRaster : null,
            terrainCanvas: terrainCanvasRef.current,
            memoryMaskCanvas: memoryMaskOffscreenRef,
            memoryCanvas: memoryOffscreenRef,
            dpr,
            compositeCache: lightingCompositeRef,
          }, viewport);

          // Report what this viewer has just seen, at most every 300 ms, from the
          // coverage mask, which is this frame's whether it was drawn now or kept
          // from an earlier frame, to whoever's memory this is: the player's
          // own, or the player the GM is previewing. A preview writes too, so a
          // token the GM moves for an absent player still remembers its ground.
          // The party and an uncontrolled token explore as nobody, and write
          // nothing.
          const now = Date.now();
          if (exploringAs !== null && explorationEnabled && exploredCells !== null && lightCoverageOffscreenRef.current
            && now - lastExploredReportRef.current >= 300) {
            lastExploredReportRef.current = now;
            const seen = exploredCellsFromCoverage(lightCoverageOffscreenRef.current, currentMap.width, currentMap.height, exploredScratchRef);
            const fresh = seen ? diffNew(exploredCells, seen) : [];
            if (fresh.length > 0) {
              addExplored(fresh);
              // In parts the server takes: one sight over a large open map sees
              // more than a report may name.
              const sock = socket?.getSocket();
              for (const cells of explorationReports(fresh)) {
                // The page's own: what is seen is sent again as it is seen again.
                sock?.emit('exploration:reveal', { mapId: currentMap.id, cells, userId: exploringAs, ...drawnMapOf(currentMap) });
              }
            }
          }
        }

        // 7. GM light source markers, in the GM's own view only: a preview is a
        //    player's view, and a marker would give away every light on the map
        if (isGM) {
          drawLightIcons(ctx, {
            lights: lightSources,
            selectedLightId,
            lightMode,
            isGM: renderIsGM,
          }, viewport);
        }

        // 8. Wall segments — GM sees all (+ endpoint nodes while a wall tool is
        //    active); players see doors (LOS-filtered under dynamic lighting)
        drawWalls(ctx, {
          wallSegments,
          isGM: renderIsGM,
          wallColor,
          hoveredWallId: hoveredWallId ?? menuDoorId,
          selectedWallIds,
          hoveredDoorId: menuDoorId ?? hoveredDoorId,
          showEndpoints: wallMode !== null,
          dragEndpoint: wallDragEndpointRef.current?.point ?? null,
          selectedEndpoint,
          lightingEnabled,
          canSee,
        }, viewport);

        // 9. GM wall-tool overlays
        if (isGM && wallMode === 'wall-draw' && wallInProgress.length > 0) {
          drawWallDrawOverlay(ctx, {
            wallInProgress,
            hoverMapPx: hoverMapPxRef.current,
            hoverCoords,
            wallType,
            snapPoint,
            findWallAtPoint,
          }, viewport);
        }
        if (isGM && wallMode === 'wall-split' && splitHoverPoint) {
          drawSplitPreview(ctx, splitHoverPoint, viewport);
        }
        if (isGM && wallMode === 'wall-erase') {
          drawEraseOverlay(ctx, {
            hoverMapPx: hoverMapPxRef.current,
            eraseRadius: WALL_ERASE_RADIUS,
            erasedIds: wallErasedIdsRef.current,
            wallSegments,
          }, viewport);
        }
        if (isGM && wallMode === 'wall-brush') {
          drawBrushOverlay(ctx, {
            points: wallBrushPointsRef.current,
            brushSize,
            hoverMapPx: hoverMapPxRef.current,
          }, viewport);
        }
        if (isGM && wallMode === 'wall-polygon' && polygonPoints.length > 0) {
          drawPolygonOverlay(ctx, {
            points: polygonPoints,
            hoverMapPx: hoverMapPxRef.current,
            closeRadius: POLYGON_CLOSE_RADIUS,
            snapPoint,
          }, viewport);
        }

        // 10. Measurement overlays
        // A finger's or a pen's pinned end, else the pointer's square, its
        // hex, or its exact point where there is no grid; with neither, a
        // start a finger has just tapped is drawn alone, as a dot.
        const grid = mapGrid(currentMap);
        const pointer = hoverCoords && hoverMapPxRef.current ? positionAt(grid, hoverMapPxRef.current) : null;
        const rulerTarget = rulerEnd ?? pointer ?? (rulerStartByTouch ? effectiveRulerOrigin : null);
        if (showRuler && effectiveRulerOrigin && rulerTarget) {
          drawRuler(ctx, {
            origin: measuredAt(grid, effectiveRulerOrigin),
            target: measuredAt(grid, rulerTarget),
            color: rulerColor,
            map: currentMap,
          }, viewport);
        }
        if (showAoE) {
          drawAoEOverlay(ctx, {
            config: aoeConfig,
            anchor: aoeAnchor,
            // Only offer the cursor as a stand-in anchor while it is actually over
            // the map — hoverCoords is the bounds-checked one. Without this an
            // un-pinned template draws out in the margin beside the map, which the
            // old grid-coordinate anchor ruled out for free.
            hoverMapPx: hoverCoords ? hoverMapPxRef.current : null,
            // Not bounds-checked: aiming a pinned template at something off the
            // edge of the map is legitimate.
            aimMapPx: aoeAimRef.current,
            hoverExact: aoeAltHeldRef.current || !aoeSnap,
            scale: mapScale(currentMap),
            coneRule: systemEntry(campaign?.gameSystem).coneRule,
          }, viewport);
        }

        // 11. Fog selection box — world space, so the snapped rectangle stays
        //     locked to the grid through pan and zoom.
        if (fogMode && isGM && fogState) {
          drawFogSelection(ctx, {
            mode: fogMode,
            fog: fogState,
            anchor: fogDragAnchorRef.current,
            cursor: fogDragCurrent,
          }, viewport);
        }

        // 11b. Wall selection — the dragged box and a ring around what is held,
        //      so a gathered selection reads as one thing before it is moved.
        if (wallMode === 'wall-select' && isGM) {
          drawWallSelection(ctx, viewport, {
            marquee: wallMarquee,
            selectedWallIds,
            wallSegments,
          });
        }
      } catch (err) {
        failed = true;
        throw err;
      } finally {
        // 12. Map pings — drawn last in world space, above the lighting darkness
        //     so a ping into an unlit corner is still visible. (The turn ring
        //     makes the opposite trade on purpose: it lives on the token layer
        //     so a hidden token's ring stays hidden.)
        // Manual fog for a player covers everything drawn so far on this layer
        // and the layers beneath: artwork, tokens, walls, doors and light glows.
        // Nothing under an unrevealed cell shows, except the cells the player's
        // own tokens stand on; a token whose centre is on clear ground is then
        // drawn over it (12b). Pings stay above it: a ping is a deliberate
        // signal from someone at the table, not a discovery.
        if (!renderIsGM) {
          // After a step that threw, the overlay holds the fog alone, drawn
          // in a fresh state: whatever that step left set (a clip, a
          // transform, its saves) would cut the fog short or move it.
          if (failed) {
            resetLayer(ctx);
            applyViewport(ctx, viewport, dpr);
          }
          drawFog(ctx, {
            isGM: false,
            fogState: null,
            revealedCells: viewerRevealed,
            exemptCells: ownTokenCells,
            revealOpacity: revealOpacityRef.current,
          }, viewport);
        }
      }

      // 12b. The tokens a player is shown, in full: the part of each that the
      //      fog beside its square has just covered, over that fog.
      tokensOverFogRef.current = NONE_OVER_FOG;
      if (!renderIsGM && viewerRevealed) {
        const lit = currentMap.lightingEnabled ?? false;
        // With no token to see by, a lit map is dark all over.
        const sees = !lit || tokens.some(viewerOwn);
        try {
          if (sees) {
            tokensOverFogRef.current = drawTokensOverFog(ctx, {
              tokens: tokenDrawState(currentMap, viewport),
              exemptCells: ownTokenCells,
              revealOpacity: revealOpacityRef.current,
              coverage: lit ? lightCoverageOffscreenRef.current : null,
              scratch: tokensOverFogOffscreenRef,
              dpr,
            }, viewport);
          }
          drawFailures.drawn('tokens over the fog');
        } catch (error) {
          // The fog is whole, and covers what it covered of them before; the
          // drawings and the pings are still to come.
          drawFailures.failed('tokens over the fog', error);
        }
      }

      // 13. The drawings, the topmost layer of the map: over the tokens, a
      //     player's fog and the lit darkness, so a table can plan over
      //     ground it cannot see. A drawing for the GM alone shows in the
      //     GM's own view only, never in a preview. They are kept as pixels
      //     and copied on, drawn again only when they or the view change, so
      //     a repaint for a ping or a stroke on its way strokes none of them.
      //     Then the strokes on their way, and the laser pointer and the
      //     pings on top.
      const visible = canvasSize.width > 0 && canvasSize.height > 0
        ? {
          minX: -mapControls.panOffset.x / mapControls.zoom,
          minY: -mapControls.panOffset.y / mapControls.zoom,
          maxX: (canvasSize.width - mapControls.panOffset.x) / mapControls.zoom,
          maxY: (canvasSize.height - mapControls.panOffset.y) / mapControls.zoom,
        }
        : null;
      // Paint's strokes on their way, until the lift paints them into the picture.
      for (const preview of paintStrokes()) drawPaintPreview(ctx, preview);
      drawMarkupLayer(ctx, { drawings: mapDrawings.drawings, showGmOnly: renderIsGM, visible, cache: drawingCache }, viewport);
      const previewNow = Date.now();
      const ownStroke = drawTool.inProgress();
      const shownPreviews = [...mapDrawings.previews.current.values(), ...(ownStroke ? [ownStroke] : [])];
      if (shownPreviews.length > 0) {
        drawDrawingPreviews(ctx, { previews: shownPreviews, now: previewNow, reducedMotion: prefersReducedMotion, showGmOnly: renderIsGM, laser: false }, viewport);
      }

      // The laser pointer goes over everything, with the pings: pointing is
      // a signal from someone at the table, as a ping is.
      if (shownPreviews.length > 0) {
        drawDrawingPreviews(ctx, { previews: shownPreviews, now: previewNow, reducedMotion: prefersReducedMotion, showGmOnly: renderIsGM, laser: true }, viewport);
      }

      if (pings.length > 0) {
        drawPings(ctx, { pings, now: Date.now(), reducedMotion: prefersReducedMotion }, viewport);
      }
    });
  }, [currentMap, mapShown, mapControls.zoom, mapControls.panOffset, dpr, campaign?.gameSystem, tokens, lightSources, selectedLightId, lightMode, wallSegments, wallColor, hoveredWallId, selectedWallIds, hoveredDoorId, menuDoorId, wallMode, selectedEndpoint, wallInProgress, wallType, brushSize, splitHoverPoint, polygonPoints, showRuler, rulerColor, effectiveRulerOrigin, rulerEnd, rulerStartByTouch, showAoE, aoeConfig, aoeAnchor, aoeSnap, hoverCoords, fogMode, isGM, fogState, viewerRevealed, viewerOwn, previewing, ruleFor, ownTokenCells, tokenDrawState, explorationEnabled, exploringAs, exploredCells, exploredRaster, socket, fogDragCurrent, wallMarquee, pings, prefersReducedMotion, POLYGON_CLOSE_RADIUS, WALL_ERASE_RADIUS, addExplored, aoeAimRef, aoeAltHeldRef, findWallAtPoint, fogDragAnchorRef, revealOpacityRef, snapPoint, wallBrushPointsRef, wallDragEndpointRef, wallErasedIdsRef, mapDrawings.previews, mapDrawings.drawings, drawingCache, canvasSize.width, canvasSize.height, drawTool, paintStrokes, drawFailures]);

  // ── Layer draw dispatch + dirty-flag scheduling ──────────
  // A single rAF coalesces every repaint request; only the dirty layers
  // redraw, at most once each per frame. Replaces the old
  // `useEffect(() => render())` + ~25 imperative `render()` calls.
  const drawLayer = useCallback((layer: MapLayer) => {
    if (layer === 'terrain') drawTerrain();
    else if (layer === 'tokens') drawTokensLayer();
    else drawOverlay();
  }, [drawTerrain, drawTokensLayer, drawOverlay]);
  drawLayerRef.current = drawLayer;

  // Structural changes (world transform, canvas size, map identity) repaint
  // every layer.
  useEffect(() => {
    markDirty('terrain', 'tokens', 'overlay');
  }, [markDirty, mapControls.zoom, mapControls.panOffset, canvasSize, currentMap, terrainSource]);

  // Terrain-only content.
  useEffect(() => {
    markDirty('terrain');
  }, [markDirty, showGrid, gridColor, effectiveFogState, previewing, previewedPlane, spiritLayerImage, spiritLayerOpacity, mapDrawings.drawings]);

  // Spirit flags affect the base/spirit images (terrain) and spirit-token
  // alpha (tokens).
  useEffect(() => {
    markDirty('terrain', 'tokens');
  }, [markDirty, campaign?.spiritLayerEnabled, campaign?.spiritLayerStyle, playerSpiritVisible, gmViewBothPlanes]);

  // Token visuals — the hot path. Under dynamic lighting a token move also
  // shifts the viewer's vision, so repaint the overlay (darkness) too; and
  // the overlay has the tokens that reach into a player's fog.
  useEffect(() => {
    markDirty('tokens');
    if (currentMap?.lightingEnabled || viewerRevealed) markDirty('overlay');
  }, [markDirty, tokens, tokenImages, animatingTokens, heldAt, hoverToken, characterHpCache, conditionSystem, gmShowSpiritTokens, currentMap?.lightingEnabled, viewerRevealed, currentTurnTokenId, peekTokenId, selectedTokenId, previewing, previewViewer]);

  // Publish this map's own token hover so the initiative tracker can tint the
  // matching row — the other half of the cross-highlight.
  useEffect(() => {
    useGameStore.getState().setPeekToken(hoverToken?.id ?? null, 'map');
  }, [hoverToken]);

  // Cursor position drives the token drag ghost (tokens) and, only when a
  // cursor-tracking overlay tool is active, its preview (overlay). Gating the
  // overlay keeps it static during a plain token drag — the win of layering.
  useEffect(() => {
    markDirty('tokens');
    if (wallMode || showRuler || showAoE || fogMode) markDirty('overlay');
  }, [markDirty, hoverCoords, draggedToken, dragOffset, carrierSquare, wallMode, showRuler, showAoE, fogMode]);

  // The held token too is drawn over a player's fog, as it is carried.
  useEffect(() => {
    if (viewerRevealed) markDirty('overlay');
  }, [markDirty, viewerRevealed, draggedToken, dragOffset, carrierSquare]);

  // Overlay content — walls, lights, GM tools, measurement, pings, fog cursor.
  useEffect(() => {
    markDirty('overlay');
  }, [markDirty, wallSegments, wallColor, wallMode, wallInProgress, polygonPoints, hoveredWallId, selectedWallIds, hoveredDoorId, menuDoorId, splitHoverPoint, selectedEndpoint, wallType, snapToGrid, brushSize, lightSources, selectedLightId, lightMode, gmPreviewPlayerView, showRuler, rulerOrigin, rulerEnd, rulerStartByTouch, rulerColor, effectiveRulerOrigin, showAoE, aoeConfig, aoeAnchor, aoeSnap, fogMode, fogDragCurrent, fogState, viewerRevealed, previewing, ownTokenCells, exploredRaster, pings, mapDrawings.drawings]);

  // ============================================
  // Token Hit Testing
  // ============================================

  /**
   * Whether this user owns or controls a token.
   *
   * Used for the fog exemption (you always see your own token), as a lighting
   * vision source, and by the visibility context below. It was written out
   * twice, identically, in two draw callbacks; one definition now.
   */
  /**
   * What this viewer can see — the same rule the token layer draws by.
   *
   * Hit testing used to ignore fog entirely, so hovering unrevealed dark named
   * whatever was standing there. The panel and the canvas now agree.
   */
  const tokenView = useMemo(
    () => ({
      isGM: userRole === 'GM',
      revealedCells: effectiveRevealedCells,
      isOwnToken,
      characterHpCache,
      gmShowSpiritTokens,
      mapWidth: currentMap?.width ?? 0,
      mapHeight: currentMap?.height ?? 0,
    }),
    [userRole, effectiveRevealedCells, isOwnToken, characterHpCache, gmShowSpiritTokens, currentMap?.width, currentMap?.height]
  );

  /**
   * The tokens the map draws for this viewer, as the token layer decides it:
   * in Player Preview what the preview shows, else every token this viewer
   * can see, and for a player none that a picture covers. A selection is made,
   * said and acted on only among these, so it never lands on a token the
   * screen does not show.
   */
  const drawnTokens = useMemo((): Token[] => {
    if (!currentMap) return [];
    if (!previewing) return tokensShown(tokens, tokenView, tokenImages);
    const viewport = viewportOf(currentMap, mapControls.zoom, mapControls.panOffset);
    const rule = (currentMap.lightingEnabled ?? false) ? ruleFor(tokens.filter(viewerOwn), viewport) : null;
    const shown = previewTokens(tokens, viewerOwn, previewControls, rule?.canSee ?? null, viewport, previewedPlane);
    return tokensShown(shown, {
      isGM: false,
      revealedCells: viewerRevealed,
      isOwnToken: viewerOwn,
      characterHpCache,
      gmShowSpiritTokens,
      mapWidth: currentMap.width,
      mapHeight: currentMap.height,
    }, tokenImages);
  }, [currentMap, previewing, tokens, tokenView, tokenImages, characterHpCache, mapControls.zoom, mapControls.panOffset, ruleFor, viewerOwn, previewControls, previewedPlane, viewerRevealed, gmShowSpiritTokens]);
  const drawnIds = useMemo(() => new Set(drawnTokens.map((t) => t.id)), [drawnTokens]);

  /** A pointer on a map, as the tokens under it are looked for (map/tokenHitTest.ts). */
  const tokenPointer = useCallback(
    (map: CampaignMap, { gridCoords, mapPx }: PointerOnMap): TokenPointer =>
      ({ position: gridCoords, point: exactPositionAt(mapGrid(map), mapPx), images: tokenImages }),
    [tokenImages]
  );

  /**
   * The token the hover panel may name: only one the map draws. In a preview
   * the GM's own lookup would name a hidden, unlit or fogged creature to a
   * table watching the projector.
   */
  const getHoverTokenAt = useCallback(
    (at: PointerOnMap): Token | null => {
      if (!currentMap) return null;
      const pointer = tokenPointer(currentMap, at);
      return previewing ? pickTokenAt(drawnTokens, pointer, currentMap) : pickTokenAt(drawnTokens, pointer, currentMap, tokenView);
    },
    [currentMap, tokenPointer, tokenView, previewing, drawnTokens]
  );

  const getTokenAt = useCallback(
    (at: PointerOnMap): Token | null => {
      if (!currentMap) return null;
      return pickTokenAt(previewing ? tokens : drawnTokens, tokenPointer(currentMap, at), currentMap, tokenView);
    },
    [tokens, drawnTokens, previewing, currentMap, tokenPointer, tokenView]
  );

  /**
   * Check if user can move a token (GM or owner only)
   */
  const canMoveToken = useCallback(
    (token: Token): boolean => {
      if (!campaign) return false;
      // The GM any, at any time; a player those they control, the same rule
      // the server applies to the move, while the session lets players act; a
      // character binding alone is not control, and a spectator controls
      // nothing. The details card gives the reason by the same function. One
      // put down while nothing reaches the table goes back (putDown).
      return whyNotMove({ role: userRole, session: campaign.status, offTable: null }, controlsToken(token, user?.id, userRole)) === null;
    },
    [campaign, userRole, user?.id]
  );

  /**
   * The topmost token under a pointer that this user is allowed to move.
   *
   * Distinct from `getTokenAt`, which answers "what is drawn here" and
   * is what hovering and the context menu want. Picking a token up has to look
   * further down the stack: an NPC sharing the square is drawn on top of it, and
   * stopping at that NPC left a player unable to pick up their own token at all.
   *
   * In Player Preview only what the preview draws can be taken. The GM's own
   * view counts hidden creatures, so a click on a hidden creature's square
   * picked it up unseen and the next click put it down somewhere new.
   */
  const getMovableTokenAt = useCallback(
    (at: PointerOnMap): Token | null => {
      if (!currentMap) return null;
      const pointer = tokenPointer(currentMap, at);
      if (!previewing) return pickMovableTokenAt(tokens, pointer, currentMap, canMoveToken, tokenView);
      // The drawn list holds the tokens as the viewer is sent them; the one
      // taken is the token as it is.
      const hit = pickMovableTokenAt(drawnTokens, pointer, currentMap, canMoveToken);
      return hit ? tokens.find((t) => t.id === hit.id) ?? null : null;
    },
    [tokens, currentMap, tokenPointer, canMoveToken, tokenView, previewing, drawnTokens]
  );

  // ============================================
  // Mouse Event Handlers
  // ============================================

  // Helper: convert screen coords to map-space pixel coords (not grid coords)
  const screenToMapPx = (screenX: number, screenY: number) => {
    return {
      x: (screenX - mapControls.panOffset.x) / mapControls.zoom,
      y: (screenY - mapControls.panOffset.y) / mapControls.zoom,
    };
  };

  // Throttle token move events to 60fps (~16ms)
  const lastMoveEmitRef = useRef<number>(0);
  const MOVE_THROTTLE_MS = 16;

  /**
   * A press the token tool took on the ground or on a token this viewer may
   * not move, until it lifts: where it began, whether the map has been
   * dragged since, and whether its lift clears the selection (a click on
   * empty ground does; a drag never does).
   */
  const groundPressRef = useRef<{ x: number; y: number; panned: boolean; clears: boolean } | null>(null);

  /**
   * Put a token down on `square`: what a click does with a held token, and
   * an arrow key with the selected one. A player may not end a move where
   * another creature stands, which is checked here and nowhere else (see
   * `blockingTokensAt`): the move is refused with a note and a held token
   * goes back. Otherwise the table is told, the token is drawn there at
   * once, it stays selected, and a hold of it ends. `start` sends the
   * pick-up first, for a token that was not held, so the move is a drag's
   * pair and a drop the server refuses is put back on this screen. True when
   * the drop was sent.
   */
  const putDown = (token: Token, square: Position, { start = false }: { start?: boolean } = {}): boolean => {
    if (!currentMap) return false;
    // Two creatures do not stand in one space, unless the GM puts them there
    // (`blockingTokensAt`, which also says why this is checked on the client
    // and nowhere else).
    const blockedBy = blockingTokensAt(tokens, token, square, characterHpCache, { isGM, map: currentMap });
    if (blockedBy.length > 0) {
      // A creature under the player's fog still holds its square, but the
      // note names only one this screen draws, so it gives none away.
      const seen = blockedBy.find((t) => drawnIds.has(t.id));
      showToast(standingThereNote(seen ? { name: tokenDisplayName(seen), size: seen.size } : null, token, currentMap.gridType), 'info');
      if (draggedToken?.id === token.id) cancelHold();
      markDirty('tokens');
      return false;
    }

    // Emit token.move.end event
    const sendable = !!socket && !!currentMap.id;
    if (sendable) {
      if (start) {
        const pickUp: TokenMoveStartEvent = { tokenId: token.id, mapId: currentMap.id };
        socket!.emitTokenMoveStart(pickUp);
      }
      const event: TokenMoveEndEvent = {
        tokenId: token.id,
        mapId: currentMap.id,
        x: square.x,
        y: square.y,
      };
      // Not sent, which the person is told: the token stays where it was.
      if (socket!.emitTokenMoveEnd(event) === false) {
        if (draggedToken?.id === token.id || carryRef.current?.tokenId === token.id) cancelHold();
        markDirty('tokens');
        return false;
      }
      const stood = useGameStore.getState().tokens[token.id]?.position ?? token.position;
      if (!putDownFromRef.current.has(token.id)) putDownFromRef.current.set(token.id, stood);
    } else {
      console.warn('⚠️ Cannot emit token.move.end - socket not connected');
    }

    // Update local token position; the token put down stays selected. It is
    // drawn there at once, also where it was gliding after someone else's move.
    setAnimatingTokens((prev) => {
      if (!prev.has(token.id)) return prev;
      const left = new Map(prev);
      left.delete(token.id);
      return left;
    });
    useGameStore.getState().applyTokenMove(token.id, square);
    useGameStore.getState().selectToken(token.id);

    // Clear drag state
    if (draggedToken?.id === token.id || carryRef.current?.tokenId === token.id) endHold();
    console.log('✅ Token placed, state cleared');
    return sendable;
  };

  /**
   * Tokens and panning, when no other tool took the event: a click or a tap
   * picks a token up or puts the held one down, and a drag on empty ground
   * pans. A finger's drag that starts on a token the viewer may move carries
   * it and puts it down where the finger lifts. With a token held by a tap, a
   * drag that starts on that token's own square carries it the same way, and
   * a drag anywhere else pans the map with the token still held.
   */
  const tokenTool: MapTool = {
    down(at: PointerAt) {
      const { e, via, gridCoords } = at;
      if (!currentMap) return false;
        // If we're already holding a token, place it on this click
        if (draggedToken && dragOffset && heldIdRef.current === draggedToken.id) {
          const own = useGameStore.getState().tokens[draggedToken.id] ?? draggedToken;
          // Under the pointer as this screen draws it: a preview draws the token its viewer is sent.
          const shown = (previewing && drawnTokens.find((t) => t.id === own.id)) || own;
          const pointer = tokenPointer(currentMap, at);
          if (via === 'drag') {
            if (isPointerOn(shown, pointer, currentMap)) {
              // Taken again by whichever of its squares the finger landed on.
              const offset = { x: gridCoords.x - own.position.x, y: gridCoords.y - own.position.y };
              carryRef.current = { tokenId: own.id, offset };
              setFingerCarrying(true);
              setDragOffset(offset);
            } else {
              groundPressRef.current = { x: e.clientX, y: e.clientY, panned: false, clears: false };
              mapControls.startDrag(e);
            }
            return true;
          }
          if (pressPutsBack(shown, { at: pointer, byMouse: e.kind === 'mouse', carried: carrierSquare !== null }, currentMap)) {
            cancelHold();
            return true;
          }
          putDown(draggedToken, carriedSquare({ square: gridCoords, offset: dragOffset }, draggedToken.size, currentMap));
          return true;
        }

        // Check if clicked on a token to pick it up.
        //
        // Deliberately looks past tokens this user cannot move rather than stopping
        // at whatever is drawn on top: a player standing on the same square as an
        // NPC could otherwise never pick their own token up again.
        const token = getMovableTokenAt(at);
        console.log('🔍 Movable token at click position:', token?.name || 'none');

        if (token) {
          // Pick up token — disable ruler if it was active
          if (showRuler) putRulerAway();
          console.log('👆 Picking up token:', token.name);
          heldOnMapRef.current = currentMap.id;
          heldIdRef.current = token.id;
          const offset = { x: gridCoords.x - token.position.x, y: gridCoords.y - token.position.y };
          setDraggedToken(token);
          setDragOffset(offset);
          setCarrierSquare(null);
          setPutBackOffered(e.kind !== 'mouse' && via !== 'drag');
          if (via === 'drag') {
            carryRef.current = { tokenId: token.id, offset };
            setFingerCarrying(true);
          }

          // Emit token.move.start event
          if (canEmit() && currentMap.id) {
            const event: TokenMoveStartEvent = {
              tokenId: token.id,
              mapId: currentMap.id,
            };
            socket!.emitTokenMoveStart(event);
          } else {
            console.warn('⚠️ Cannot emit token.move.start - socket not connected');
          }
          // A click or a tap selects what it picks up, if the screen draws it;
          // a finger's drag does not until it puts the token down.
          if (via !== 'drag' && drawnIds.has(token.id)) {
            useGameStore.getState().selectToken(token.id);
            setSelectionDetailsClosedFor(null);
          }
        } else {
          // A click or a tap on a token this viewer may not move selects it,
          // found as the viewer sees the map: in Player Preview, only what
          // the preview draws. On empty ground it clears the selection when
          // the button lifts, unless the press dragged the map.
          const seen = via === 'drag' ? null : getHoverTokenAt(at);
          if (seen) {
            useGameStore.getState().selectToken(seen.id);
            setSelectionDetailsClosedFor(null);
          }
          groundPressRef.current = { x: e.clientX, y: e.clientY, panned: false, clears: via !== 'drag' && !seen };
          // Only start panning if we're not holding a token
          mapControls.startDrag(e);
        }
      return true;
    },
    up(at?: PointerAt) {
      // A finger that carried a token puts it down where it lifted, by the
      // put-down a click makes, and the token stays selected.
      const carry = carryRef.current;
      if (carry) {
        // The carry is still recorded while it is put down, so the hold ends
        // even before a render has caught up with the drag's pick-up.
        const token = useGameStore.getState().tokens[carry.tokenId];
        if (token && at && currentMap) putDown(token, carriedSquare({ square: at.gridCoords, offset: carry.offset }, token.size, currentMap));
        else cancelHold();
        carryRef.current = null;
        setFingerCarrying(false);
        return;
      }
      const press = groundPressRef.current;
      groundPressRef.current = null;
      if (press?.clears && !press.panned) useGameStore.getState().selectToken(null);
    },
    // The browser, a second finger or the window losing focus took the
    // pointer: a pan stops, and a token a finger was carrying goes back where
    // it was picked up. A token held by a click or a tap stays held.
    cancel() {
      groundPressRef.current = null;
      mapControls.stopDrag();
      if (carryRef.current) cancelHold();
    },
    move(at: PointerAt) {
      const { e, via, gridCoords } = at;
      if (!currentMap) return false;
        // What this move carries: for a finger, the token its drag took; for
        // a mouse or a pen, the held token, wherever it goes over the map.
        const carry = carryRef.current;
        const carried = via === 'drag'
          ? (carry ? { token: useGameStore.getState().tokens[carry.tokenId], offset: carry.offset } : null)
          : (draggedToken && dragOffset ? { token: draggedToken, offset: dragOffset } : null);
        if (carried?.token) {
          const { token, offset } = carried;
          const square = carriedSquare({ square: gridCoords, offset }, token.size, currentMap);

          // Throttle move events to 60fps
          const now = Date.now();
          if (canEmit() && currentMap.id && now - lastMoveEmitRef.current >= MOVE_THROTTLE_MS) {
            const event: TokenMoveEvent = {
              tokenId: token.id,
              mapId: currentMap.id,
              x: square.x,
              y: square.y,
            };
            socket!.emitTokenMove(event);
            lastMoveEmitRef.current = now;
          }

          // The ghost is drawn under the pointer carrying it.
          setCarrierSquare((prev) => (prev && prev.x === gridCoords.x && prev.y === gridCoords.y ? prev : gridCoords));

          // Keep the hover panel honest while dragging. It used to be updated only
          // in the branch below, so a held token left the last name it happened to
          // read sitting beside live coordinates — "Brave Fighter (12, 8)" while
          // the cursor was over something else entirely. Reading the square under
          // the cursor also shows what you are about to land on.
          setHoverToken(getHoverTokenAt(at));

          // Ghost follows the cursor — tokens layer only.
          markDirty('tokens');
        } else {
          // Handle map panning
          mapControls.handleDrag(e);
          const press = groundPressRef.current;
          if (press && !press.panned && Math.hypot(e.clientX - press.x, e.clientY - press.y) > CLICK_COUNT_PX) press.panned = true;

          // Update hover token
          const token = getHoverTokenAt(at);
          setHoverToken(token);

          // Pan moves the whole scene → repaint every layer.
          if (mapControls.isDragging) {
            markDirty('terrain', 'tokens', 'overlay');
          }
        }
      return true;
    },
  };

  /**
   * The armed Ping: the next click or tap on the map, whatever tool is up,
   * pings that point and puts the Ping away. A finger's drag goes to the
   * other tools, so the map can be panned to the spot first.
   */
  const pingTool: MapTool = {
    down({ via, mapPx }: PointerAt) {
      if (!pingArmed || via === 'drag') return false;
      setPingArmed(false);
      pingMapPx(mapPx);
      return true;
    },
  };

  /**
   * The tools a press or a move is offered to, in this order, until one takes
   * it: the armed Ping, the draw tool, a GM tool, then doors, the fog boxes,
   * the measuring tools, and tokens and panning last. The order is what decides a click
   * when two tools are up at once. When the button lifts each finishes what
   * it holds, in the same order.
   */
  const pointerTools: MapTool[] = [paint.tool, pingTool, drawTool.tool, wallTool, lightTool, doorTool, fogTool, measuring, tokenTool];

  // A mouse and a pen reach the tools as they happen. The mouse is never
  // captured, so a press that leaves the canvas behaves as it always has: a
  // pan stops at the edge, a stroke or a box gets no moves past it, and the
  // window hears the release. A pen or a finger is captured from down to
  // lift, so its moves and its lift come here wherever it goes.
  const clickCounterRef = useRef(createClickCounter(clickRoom));

  /** Where a pointer is in the canvas's, the map's and the grid's spaces. */
  const pointerAt = (e: MapPointer, via: PointerAt['via']): PointerAt | undefined => {
    if (!canvasRef.current) return undefined;
    const rect = canvasRef.current.getBoundingClientRect();
    const screenX = e.clientX - rect.left;
    const screenY = e.clientY - rect.top;
    const gridCoords = mapControls.screenToGrid({ x: screenX, y: screenY });
    return { e, via, screenX, screenY, mapPx: screenToMapPx(screenX, screenY), gridCoords };
  };

  /**
   * A press at time `t` with its click count. A pointer event's own count is
   * always 0, so the downs are counted here, for the double-click or double
   * tap that ends a wall line, a finger's or a pen's with a fingertip's room
   * between its taps. Another button starts the count again.
   */
  const withClickCount = (e: MapPointer, t: number): MapPointer => {
    const clicks = clickCounterRef.current;
    if (e.button !== 0) {
      clicks.reset();
      return { ...e, detail: Math.max(e.detail, 1) };
    }
    return { ...e, detail: Math.max(e.detail, clicks.count(e.kind, t, e.clientX, e.clientY)) };
  };

  /**
   * A button pressed: the right one pans under a GM tool or Draw, the left
   * one goes to the tools. Returns the tool that took it, if one did.
   */
  const pressButton = (e: MapPointer, via: PointerAt['via']): MapTool | undefined => {
    if (!canvasRef.current || !currentMap) return undefined;

    // Right-button while a tool is active: start panning (left-click is reserved for tools).
    // In normal pan mode, right-click is the context menu — handled by handleContextMenu.
    if (e.button === 2 && inputOwner !== null) {
      cancelFogDrag(); // Panning away mid-drag must not reveal anything
      rightPanActiveRef.current = true;
      mapControls.startDrag(e);
      return undefined;
    }

    if (e.button !== 0) return undefined; // Only left click for everything else

    const at = pointerAt(e, via);
    if (!at) return undefined;
    for (const tool of pointerTools) {
      if (tool.down?.(at)) return tool;
    }
    return undefined;
  };

  // ============================================
  // A double tap to ping. Two taps of a finger, or of a pen, on the same
  // spot of empty ground ping it, as the Ping button and a tap there do,
  // while no tool is up. Each tap is counted as it lifts, after the tools
  // have had it, so the first does what a tap does with no wait. A tap on a
  // token, or one that puts a held token down, toggles a door or closes a
  // menu, starts the count again, as does any press that is no tap: a drag,
  // a pinch, a long-press, a mouse's press, and a map switch. A mouse's
  // double-click pings nothing.
  // ============================================
  /** The taps toward a double tap to ping, with a finger's room between them. */
  const doubleTapRef = useRef(createClickCounter(DOUBLE_TAP_PX));
  // Switching maps starts the count again.
  useEffect(() => {
    doubleTapRef.current.reset();
  }, [currentMap?.id]);

  /**
   * No tool is up that a tap is for: the armed Ping, Paint, Draw, a wall,
   * fog or light tool, the ruler or the AoE template. The tool that took a tap
   * cannot say this alone: the ruler of a player with no token, and a fog
   * tool before the fog arrives, pass the tap on to the token tool.
   */
  const noToolUp = () => !pingArmed && inputOwner === null && !showRuler && !showAoE;

  /**
   * Whether a menu was on the screen as the latest press on the page landed,
   * read on the window in the capture phase, before anything on the page
   * hears the press: a menu that closes on the press itself, as a sheet's
   * roll menu does, can be gone by the time the map hears it.
   */
  const pressMenuRef = useRef<{ pointerId: number; menu: boolean } | null>(null);
  useEffect(() => {
    const onPress = (event: PointerEvent) => {
      pressMenuRef.current = { pointerId: event.pointerId, menu: anyMenuShown() };
    };
    window.addEventListener('pointerdown', onPress, true);
    return () => window.removeEventListener('pointerdown', onPress, true);
  }, []);
  /** Whether a menu was on the screen as this pointer's press landed. */
  const menuAtPress = (pointerId: number) => {
    const press = pressMenuRef.current;
    return press?.pointerId === pointerId ? press.menu : anyMenuShown();
  };

  /** Whether a tap may be one of a double tap to ping: no tool up, no menu on the screen as it landed (`menuUp`), no token held. */
  const tapMayPing = (menuUp: boolean) => noToolUp() && !menuUp && heldIdRef.current === null;

  /** Whether the tool that took a press, `took`, took it on empty ground: the token tool, finding no token there. */
  const pressedGround = (took: MapTool | undefined) => took === tokenTool && groundPressRef.current?.clears === true;

  /**
   * A finger's or a pen's tap that has lifted, at the page point and time it
   * landed: one more toward a double tap to ping, which pings the map at the
   * second; null for one that may not ping, which starts the count again. A
   * third tap counts from 1.
   */
  const countTap = (tap: { kind: PointerKind; t: number; x: number; y: number } | null) => {
    const taps = doubleTapRef.current;
    if (!tap) {
      taps.reset();
      return;
    }
    if (taps.count(tap.kind, tap.t, tap.x, tap.y) < 2) return;
    taps.reset();
    pingAt(tap.x, tap.y);
  };

  /** Where the pointer is, for the corner of the map: nothing for a place off the map. */
  const showHoverPlace = (gridCoords: { x: number; y: number }) => {
    // Only when the pointer reaches another square: a new object on every
    // pixel of movement re-rendered the whole canvas.
    const square = squareOf(gridCoords);
    if (mapControls.isWithinBounds(square)) {
      setHoverCoords((prev) => (prev && prev.x === square.x && prev.y === square.y ? prev : square));
      setHoverStanding(currentMap && standingAt(currentMap, gridCoords));
    } else {
      setHoverCoords(null);
    }
  };

  // A map saved with another unit, scale or size under a pointer that stays
  // still: its place is read again, from the point on the map it is at.
  const readHoverPlaceAgain = useEffectEvent(() => {
    if (currentMap && hoverMapPxRef.current) showHoverPlace(positionAt(mapGrid(currentMap), hoverMapPxRef.current));
  });
  useLayoutEffect(() => {
    readHoverPlaceAgain();
  }, [currentMap]);

  /**
   * A pointer moved (pan + hover coordinates + token drag)
   */
  const movePointer = (at: PointerAt) => {
    // Track raw map-px position (unquantised) for accurate ghost line in free-draw mode
    hoverMapPxRef.current = at.mapPx;

    trackMeasure(at);

    showHoverPlace(at.gridCoords);

    for (const tool of pointerTools) {
      if (tool.move?.(at)) return;
    }
  };

  /**
   * A button let go: the right one ends its pan; any other has every tool
   * finish what it holds and stops the pan. A held token is put down by the
   * token tool's down, on the second click.
   */
  const releaseButton = (button: number, at?: PointerAt) => {
    // Release right-button pan
    if (button === 2) {
      rightPanActiveRef.current = false;
      mapControls.stopDrag();
      return;
    }
    for (const tool of pointerTools) tool.up?.(at);
    // Stop map panning
    mapControls.stopDrag();
  };

  /** The browser took the pointer: every tool drops what the press holds, and a pan stops. */
  const cancelPointer = () => {
    for (const tool of pointerTools) tool.cancel?.();
    rightPanActiveRef.current = false;
    mapControls.stopDrag();
  };

  const capturePointer = (event: React.PointerEvent<HTMLCanvasElement>) => {
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // The pointer is already gone; its lift or cancel still arrives.
    }
  };

  const releasePointer = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = event.currentTarget;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
  };

  // A finger reaches the tools through the gesture recogniser
  // (map/gestures.ts): a tap as a down and an up where it landed, a drag as a
  // down where it landed, moves and an up. Until it is either, its press is
  // shown to them where it landed (`press`), so Mapmaker's stamp shows where
  // a tap would paint it. A drag the tools do not take pans
  // the map, through the token tool; a door opens on a tap only. A second
  // finger cancels what the first began and pinches the zoom. A long-press
  // reaches no tool: it opens the menu a right-click opens there, or pings
  // where none opens, and under a GM tool there is none, so a press held
  // still stays the tool's. A pen is a mouse to the tools, makes no
  // long-press, and while one is down every finger is ignored.

  /** The press each finger began with, which its tap or drag reaches the tools as. */
  const fingerDownsRef = useRef(new Map<number, MapPointer>());
  /** The fingers that landed while a menu was on the screen: a tap of one closes it, and is no double tap's. */
  const fingerMenusRef = useRef(new Set<number>());
  /** The pens whose tip, not a barrel button, is on the glass. */
  const penTipsRef = useRef(new Set<number>());
  /**
   * A pen's press on empty ground that may be one of a double tap to ping,
   * where and when it landed, until it lifts. The recogniser makes no tap of
   * a pen's, so its lift decides: a tap if the press has not moved the map.
   */
  const penTapRef = useRef<{ pointerId: number; t: number; x: number; y: number } | null>(null);
  /** The pointer event being handled, which a gesture it ends in is made from. */
  const gestureEventRef = useRef<MapPointer | null>(null);
  /** Set from a finger's drag reaching the tools until it ends. */
  const fingerPressRef = useRef(false);
  const gestureHandlerRef = useRef<(g: Gesture) => void>(() => undefined);
  /** Whether a press may long-press, asked as it lands: not while Paint, Draw or a wall, fog or light tool is up. */
  const longPressAllowedRef = useRef(true);
  const [gestures] = useState(() => createGestureRecognizer((g) => gestureHandlerRef.current(g), {
    longPressAt: () => longPressAllowedRef.current,
  }));
  /** The finger whose press the tools were last shown, by pointer id; null for none. */
  const pressShownRef = useRef<number | null>(null);
  /**
   * Show the tools a finger's press whose gesture is not yet known, where it
   * landed, or tell them it is over, whatever it became: read off the
   * recogniser after every sample it is fed, and whenever it lets go of a
   * press by itself.
   */
  const followPress = () => {
    const pressing = gestures.pressing();
    const id = pressing?.id ?? null;
    if (id === pressShownRef.current) return;
    pressShownRef.current = id;
    const down = pressing ? fingerDownsRef.current.get(pressing.id) : undefined;
    const at = (down && pointerAt(down, 'tap')) ?? null;
    for (const tool of pointerTools) tool.press?.(at);
  };

  const handleGesture = (g: Gesture) => {
    const current = gestureEventRef.current;
    const at = (via: PointerAt['via']) => (current ? pointerAt(current, via) : undefined);
    if (g.type === 'tap') {
      const down = fingerDownsRef.current.get(g.at.id);
      if (!down) return;
      focusMap();
      // Built from the press, after the event: preventDefault has nothing to cancel.
      const press: MapPointer = { ...down, clientX: g.at.x, clientY: g.at.y, button: 0, buttons: 1, preventDefault: () => undefined };
      // Asked before the tools have it, since the tap may put a token down.
      const mayPing = tapMayPing(fingerMenusRef.current.has(g.at.id));
      const took = pressButton(withClickCount(press, g.at.t), 'tap');
      const onGround = pressedGround(took);
      releaseButton(0, at('tap'));
      countTap(mayPing && onGround ? { kind: down.kind, t: g.at.t, x: g.at.x, y: g.at.y } : null);
    } else if (g.type === 'long-press') {
      // The timer's, outside any sample: the press is over.
      followPress();
      if (!fingerDownsRef.current.has(g.at.id)) return;
      longPress(g.at.id, g.at.x, g.at.y);
    } else if (g.type === 'drag') {
      if (g.phase === 'start') {
        const down = fingerDownsRef.current.get(g.from.id);
        if (!down) return;
        focusMap();
        clickCounterRef.current.reset();
        doubleTapRef.current.reset();
        fingerPressRef.current = true;
        // The down and the first move arrive in one event, so React state
        // the down sets is seen from the next move on.
        pressButton({ ...down, button: 0, buttons: 1, detail: 1, preventDefault: () => undefined }, 'drag');
        const moved = at('drag');
        if (moved) movePointer(moved);
      } else if (g.phase === 'move') {
        const moved = at('drag');
        if (moved) movePointer(moved);
      } else if (g.phase === 'end') {
        fingerPressRef.current = false;
        releaseButton(0, at('drag'));
      } else {
        fingerPressRef.current = false;
        cancelPointer();
      }
    } else if (g.type === 'pinch') {
      if (g.phase === 'start') {
        doubleTapRef.current.reset();
        mapControls.pinchStart();
      } else if (g.phase === 'move' && canvasRef.current) {
        // The fingers are in page pixels; the zoom is about a canvas point.
        const rect = canvasRef.current.getBoundingClientRect();
        mapControls.pinchBy(g.scale, { x: g.centre.x - rect.left, y: g.centre.y - rect.top }, g.dx, g.dy);
        markDirty('terrain', 'tokens', 'overlay');
      }
    }
  };
  useEffect(() => {
    gestureHandlerRef.current = handleGesture;
    longPressAllowedRef.current = inputOwner === null;
  });

  /**
   * A finger's long-press, by the recogniser's timer or the browser's own
   * (Android's contextmenu), at page point (x, y): the map takes the keys,
   * the click a lift may bring is swallowed, and the menu a right-click
   * opens there opens; where none would, the map is pinged there.
   */
  const longPress = (pointerId: number, x: number, y: number) => {
    focusMap();
    doubleTapRef.current.reset();
    clickSwallow.arm(pointerId);
    if (openMenuAt(x, y)) return;
    // A ping, as the armed Ping would have made: it is used up.
    pingAt(x, y);
    setPingArmed(false);
  };

  /**
   * The mousedown and the click iOS may send as a long-pressing finger
   * lifts, swallowed once (map/clickSwallow.ts), so the menu just opened
   * stays open.
   */
  const [clickSwallow] = useState(() => createClickSwallow());
  useEffect(() => () => clickSwallow.clear(), [clickSwallow]);

  /** Hand a finger's or a pen's event to the recogniser, which may answer with a gesture. */
  const feedGesture = (step: 'down' | 'move' | 'up' | 'cancel', e: MapPointer, t: number) => {
    gestureEventRef.current = e;
    try {
      gestures[step]({ id: e.pointerId, kind: e.kind, x: e.clientX, y: e.clientY, t, button: e.button });
    } finally {
      gestureEventRef.current = null;
    }
    followPress();
  };

  // A gesture under way is forgotten when the window loses focus or a GM tool
  // changes; a finger's drag that reached the tools is cancelled for them.
  const dropGestures = useEffectEvent(() => {
    gestures.reset();
    followPress();
    fingerDownsRef.current.clear();
    fingerMenusRef.current.clear();
    penTipsRef.current.clear();
    clickSwallow.clear();
    doubleTapRef.current.reset();
    penTapRef.current = null;
    if (!fingerPressRef.current) return;
    fingerPressRef.current = false;
    cancelPointer();
  });
  useEffect(() => {
    dropGestures();
  }, [wallMode, fogMode, lightMode, drawKind, paint.on]);
  useEffect(() => {
    const onBlur = () => dropGestures();
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      gestures.reset();
    };
  }, [gestures]);

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const e = fromPointerEvent(event);
    // A press on the map gives it the keys; one on a panel over it does not.
    // A finger's does once its gesture is known, a tap, a drag or a
    // long-press, so a pinch while typing in the chat keeps the on-screen
    // keyboard.
    if (e.kind !== 'touch') focusMap();
    setLastPressKind(e.kind);
    if (e.kind !== 'mouse') capturePointer(event);
    if (e.kind === 'touch') {
      fingerDownsRef.current.set(e.pointerId, e);
      if (menuAtPress(e.pointerId)) fingerMenusRef.current.add(e.pointerId);
      else fingerMenusRef.current.delete(e.pointerId);
      feedGesture('down', e, event.timeStamp);
      return;
    }
    if (e.kind === 'pen') {
      if (e.button === 0) penTipsRef.current.add(e.pointerId);
      // A finger's gesture under way ends before the pen's press arrives.
      feedGesture('down', e, event.timeStamp);
      if (e.button === PEN_ERASER_BUTTON) return;
    }
    const mayPing = e.kind === 'pen' && tapMayPing(menuAtPress(e.pointerId));
    const took = pressButton(withClickCount(e, event.timeStamp), 'mouse');
    if (e.kind === 'mouse') doubleTapRef.current.reset();
    else penTapRef.current = mayPing && pressedGround(took) ? { pointerId: e.pointerId, t: event.timeStamp, x: e.clientX, y: e.clientY } : null;
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const e = fromPointerEvent(event);
    if (e.kind === 'touch') {
      feedGesture('move', e, event.timeStamp);
      return;
    }
    // A second button pressed or let go while another is held fires no
    // pointerdown or pointerup: it is a move whose button is the one that
    // changed. A right press during a left fog drag cancels the box and pans.
    if (e.button !== -1) {
      if (e.buttons & buttonBit(e.button)) pressButton(withClickCount(e, event.timeStamp), 'mouse');
      else releaseButton(e.button, pointerAt(e, 'mouse'));
      return;
    }
    if (!currentMap) return;
    const at = pointerAt(e, 'mouse');
    if (at) movePointer(at);
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const e = fromPointerEvent(event);
    if (e.kind !== 'mouse') releasePointer(event);
    if (e.kind === 'touch') {
      feedGesture('up', e, event.timeStamp);
      fingerDownsRef.current.delete(e.pointerId);
      fingerMenusRef.current.delete(e.pointerId);
      clickSwallow.lifted(e.pointerId);
      return;
    }
    if (e.kind === 'pen') {
      penTipsRef.current.delete(e.pointerId);
      feedGesture('up', e, event.timeStamp);
      if (e.button === PEN_ERASER_BUTTON) return;
    }
    // A pen's press on empty ground was a tap if it has not moved the map,
    // as the token tool judged it (CLICK_COUNT_PX), read before the tools
    // let go of the press.
    const penPress = e.kind === 'pen' && penTapRef.current?.pointerId === e.pointerId ? penTapRef.current : null;
    const penTap = penPress && groundPressRef.current && !groundPressRef.current.panned ? penPress : null;
    releaseButton(e.button, pointerAt(e, 'mouse'));
    if (e.kind === 'pen') {
      penTapRef.current = null;
      countTap(penTap ? { kind: 'pen', t: penTap.t, x: penTap.x, y: penTap.y } : null);
    }
  };

  const handlePointerCancel = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const e = fromPointerEvent(event);
    // A press the browser took was no tap: a pen's, or a finger's while no
    // pen is on the glass. A palm resting beside a pen, which the browser may
    // cancel, leaves the pen's taps alone.
    if (penTapRef.current?.pointerId === e.pointerId) penTapRef.current = null;
    if (e.kind === 'pen' || (e.kind === 'touch' && penTipsRef.current.size === 0)) doubleTapRef.current.reset();
    if (e.kind !== 'mouse') releasePointer(event);
    if (e.kind === 'touch') {
      feedGesture('cancel', e, event.timeStamp);
      fingerDownsRef.current.delete(e.pointerId);
      fingerMenusRef.current.delete(e.pointerId);
      clickSwallow.lifted(e.pointerId);
      return;
    }
    if (e.kind === 'pen') {
      penTipsRef.current.delete(e.pointerId);
      feedGesture('cancel', e, event.timeStamp);
    }
    cancelPointer();
  };

  // The mouse is never captured, so a button let go outside the canvas never
  // reaches its pointerup, which left an erase or brush stroke, a box, a drag
  // or a right-button pan going. The window hears every release, a second
  // button's included; one over the canvas is the canvas's own.
  const onWindowPointer = useEffectEvent((event: PointerEvent) => {
    if (event.target === canvasRef.current) return;
    const e = fromPointerEvent(event);
    if (e.kind !== 'mouse') return;
    const released = event.type === 'pointerup' || (e.button !== -1 && !(e.buttons & buttonBit(e.button)));
    if (released) releaseButton(e.button, pointerAt(e, 'mouse'));
  });
  useEffect(() => {
    const listener = (event: PointerEvent) => onWindowPointer(event);
    window.addEventListener('pointerup', listener);
    window.addEventListener('pointermove', listener);
    return () => {
      window.removeEventListener('pointerup', listener);
      window.removeEventListener('pointermove', listener);
    };
  }, []);

  /**
   * The pointer left the canvas.
   */
  const handlePointerLeave = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const e = fromPointerEvent(event);
    // A mouse leaving puts a held token back and stops a pan, as it always
    // has. A finger leaves after every lift and a pen when it goes out of
    // range, and a token they picked up with a tap stays held.
    if (e.kind === 'mouse') {
      if (draggedToken) cancelHold();
      mapControls.stopDrag();
    } else if (e.buttons === 0 && draggedToken && carrierSquare) {
      // A pen that carried a held token as it hovered has gone out of range:
      // the token stays held, drawn on its own square, and the table is
      // shown it there again.
      showHeldTokenHome();
      setCarrierSquare(null);
    }

    // Clear hover state, unless a finger or a pen is still pressing
    if (e.kind === 'mouse' || e.buttons === 0) {
      for (const tool of pointerTools) tool.leave?.();
      setHoverCoords(null);
      setHoverToken(null);
      setHoveredDoorId(null);
      hoverMapPxRef.current = null;
    }
  };

  /**
   * Whether a drag is over the map's own element. The character sheet a
   * token opens, and its editor, are drawn on the body but are React children
   * of the map, so their drags reach these handlers too; a drag of text
   * between their boxes is theirs.
   */
  const dragOnMap = (e: React.DragEvent<HTMLDivElement>) =>
    e.target instanceof Node && containerRef.current?.contains(e.target) === true;

  /**
   * Drag-from-roster: allow drop onto map canvas
   */
  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!dragOnMap(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  /**
   * Drag-from-roster: receive character token drop and place on map
   */
  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    if (!dragOnMap(e)) return;
    e.preventDefault();
    // Paint takes the map: nothing is placed on it meanwhile.
    if (inputOwner === 'paint') return;
    if (!campaign?.id || !currentMap || userRole !== 'GM' || !canvasRef.current) return;

    const dragData = readCharacterTokenDrag(e.dataTransfer.getData('text/plain'));
    if (!dragData) return;

    // Convert screen position to map grid coordinates
    const rect = canvasRef.current.getBoundingClientRect();
    const screenX = e.clientX - rect.left;
    const screenY = e.clientY - rect.top;
    const gridCoords = mapControls.screenToGrid({ x: screenX, y: screenY });

    const position = droppedPosition(mapCells(currentMap), gridCoords, CHARACTER_TOKEN_SIZE);

    // Place on spirit layer if GM is in single-plane spirit view; otherwise material
    const targetLayer = (!gmViewBothPlanes && (campaign?.spiritLayerEnabled ?? false))
      ? TokenLayer.SPIRIT
      : TokenLayer.TOKEN;

    try {
      const result = await api.addToken(
        campaign.id,
        currentMap.id,
        characterTokenRequest(dragData, position, targetLayer),
      );
      useGameStore.getState().addToken(result.token, currentMap.id);
    } catch (err) {
      showToast(apiErrorMessage(err) || `Could not place ${dragData.name} on the map. Try again.`, 'error');
    }
  };

  /**
   * Handle right-click (context menu)
   * Cancels any picked-up token before showing menu
   */
  /**
   * Whether initiative may be rolled for a token from the map menu.
   *
   * Two conditions: the token is already in the initiative order, and the
   * viewer is either the GM or the token's controller. Rolling is how you take
   * part in a fight the GM has already put you in — it is not a way to add
   * yourself to one, which is why being in the order is required rather than
   * implied.
   *
   * The combat snapshot is read imperatively instead of subscribed to: this
   * component deliberately avoids re-rendering the canvas when a combatant's HP
   * ticks (see `useCurrentTurnTokenId`), and the answer is only needed at the
   * moment of a right-click.
   */
  // The sheet and roll entries, by the same rules as the initiative tracker's
  // menu (utils/tokenCharacter).
  const canRollForToken = (token: Token): boolean => canRollTokenCharacter(user, campaign, token);

  /**
   * Whether this viewer may turn a token: by the move rule, the GM any token
   * at any time, a player a token they control while the session is live.
   * The server checks the same.
   */
  const canRotateToken = canMoveToken;

  /** What Temporary HP... grants to on `token`, for this viewer, or null (utils/temporaryHp). */
  const temporaryHpOf = (token: Token): TemporaryHpTarget | null =>
    tokenTemporaryHp(token, campaign, characterHpCache, { userId: user?.id, role: userRole });

  /**
   * Give temporary hit points from Temporary HP...: a character's on its
   * sheet, over the socket, and a creature's to its token.
   */
  const takeTemporaryHp = async (target: TemporaryHpTarget, temporary: number, words: HitPointWords) => {
    if (target.kind === 'character') {
      socket?.emitCharacterTemporaryHp({ characterId: target.characterId, temporary });
      return;
    }
    if (!campaign?.id || !currentMap?.id) return;
    const hp = { ...target.hp, temp: temporary };
    try {
      await api.updateToken(campaign.id, currentMap.id, target.tokenId, { hp });
      useGameStore.getState().patchToken(target.tokenId, { hp }, currentMap.id);
    } catch (err) {
      showToast(apiErrorMessage(err) || `Could not give the token temporary ${words.text}. Try again.`, 'error');
    }
  };

  /**
   * This viewer, what they may do with `token`, and the table, as the token
   * menu reads them (map/tokenMenuItems.ts). The GM always has the token
   * actions; anyone else has the character's sheet and rolls, and turning a
   * token they control, so a creature or an object they do not control
   * opens no menu.
   */
  const tokenMenuView = (token: Token): TokenMenuView => ({
    role: userRole,
    mayViewSheet: campaignHasTokenCharacter(campaign, token.characterId),
    mayRoll: canRollForToken(token),
    mayGrantTemporaryHp: temporaryHpOf(token) !== null,
    hpLabel: tokenHitPointWords(token, campaign?.gameSystem).short,
    mayRotate: canRotateToken(token),
    mapId: currentMap?.id ?? null,
    maps: campaign?.maps ?? [],
    busy: { crossing: isMovingTokenLayer, moving: isMoveToMapLoading },
  });

  /**
   * Turn a token one step, shown at once. Read from the store, so presses in
   * a menu that stays open add up.
   */
  const rotateToken = (tokenId: string, step: number) => {
    if (!campaign?.id || !currentMap?.id) return;
    const token = useGameStore.getState().tokens[tokenId];
    if (!token) return;
    tokenTurns.change({ campaignId: campaign.id, mapId: currentMap.id, tokenId }, { rotation: turned(token.rotation, step) }, { rotation: token.rotation });
  };

  // ============================================
  // The token keys (map/keyboard.ts, map/selection.ts)
  // ============================================

  /** Give the keys back to the map: its focus stop takes focus, without scrolling the page. */
  const focusMap = () => {
    layersRef.current?.focus({ preventScroll: true });
  };

  /** Held arrow keys move a token at most once in ARROW_REPEAT_MS; each fresh press moves it. */
  const [arrowPacer] = useState(() => createRepeatPacer(ARROW_REPEAT_MS));

  /**
   * The selected token, as the store holds it, while the screen draws it.
   * Under fog, hidden on the spirit layer or left out of a preview, the keys
   * leave it alone and the screen reader is told nothing of it.
   */
  const selectedShown = (): Token | undefined =>
    selectedTokenId && drawnIds.has(selectedTokenId) ? useGameStore.getState().tokens[selectedTokenId] : undefined;

  /** `keepPointInView` for a token's centre; one with no place on the map pans nothing. */
  const keepInView = (token: Token, area: { width: number; height: number } = canvasSize): { dx: number; dy: number } => {
    const centre = currentMap && tokenCentre(token, currentMap.gridSize, currentMap.height);
    return centre ? keepPointInView(centre, area) : { dx: 0, dy: 0 };
  };

  /**
   * Pan just enough to bring a point of the map two squares inside the view
   * (at least 48 px, `keepInViewMargin`), and say how far it panned, in
   * canvas pixels.
   */
  const keepPointInView = (centre: { x: number; y: number }, area: { width: number; height: number } = canvasSize): { dx: number; dy: number } => {
    const onScreen = {
      x: centre.x * mapControls.zoom + mapControls.panOffset.x,
      y: centre.y * mapControls.zoom + mapControls.panOffset.y,
    };
    const pan = panToKeepInView(onScreen, area, keepInViewMargin(mapControls.getScaledGridSize()));
    if (pan.dx !== 0 || pan.dy !== 0) mapControls.panBy(pan.dx, pan.dy);
    return pan;
  };

  /**
   * Select the next token along (`.`) or the one before (`,`): for the GM
   * any token the map draws, and while following the selection in a preview
   * the whole party too; for anyone else their own, paused or not; in the
   * turn order during a fight, then by row from the top and by column.
   * False when there is nothing to step to. A key held down steps once.
   */
  const stepSelection = (direction: StepDirection, repeat: boolean): boolean => {
    if (!currentMap) return false;
    // Following the selection, the party is in reach wherever it stands.
    const candidates = previewing && following ? followStepTokens(tokens, drawnTokens, previewedPlane) : drawnTokens;
    const ordered = selectableTokens(candidates, isGM ? () => true : isOwnToken, useGameStore.getState().combat);
    if (ordered.length === 0) return false;
    if (repeat) return true;
    const nextId = nextSelectedId(ordered, selectedTokenId, direction);
    const next = ordered.find((t) => t.id === nextId);
    if (!next) return false;
    useGameStore.getState().selectToken(next.id);
    keepInView(next);
    return true;
  };

  /**
   * Move a token by an arrow key, by the same put-down a click makes, from
   * the last square sent by arrow while the server's echoes are still on
   * their way, and pan it into view. A token this viewer may not move now
   * is left where it is, and a move that goes nowhere (the token at the
   * edge) sends nothing unless the token is held, whose hold then ends
   * where it stands.
   */
  const moveByArrow = (token: Token, key: ArrowKey, squares: number) => {
    if (!currentMap || !canMoveToken(token)) return;
    const held = draggedToken?.id === token.id;
    const sent = arrowSentRef.current.get(token.id) ?? [];
    // One with no place on the map stands nowhere to be moved a square from.
    const from = sent[sent.length - 1] ?? placeOf(token.position);
    if (!from) return;
    const square = squareFromArrow(from, token.size, key, squares, currentMap);
    if (!held && square.x === from.x && square.y === from.y) return;
    if (!putDown(token, square, { start: !held })) return;
    arrowSentRef.current.set(token.id, [...sent, square]);
    keepInView({ ...token, position: square });
  };

  /**
   * Pan what an action sheet is on into the part of the map the sheet
   * leaves, with `keep`: above the sheet's top on the compact layout, left of
   * its left side on a phone held sideways. A turn pressed in a token's sheet
   * must be seen, and which door D has come to. A sheet that covers the whole
   * map leaves nothing to pan into.
   */
  const keepInViewBeside = (edge: SheetEdge, keep: (area: { width: number; height: number }) => void) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    keep(edge.side === 'right'
      ? { width: Math.min(canvasSize.width, edge.at - rect.left), height: canvasSize.height }
      : { width: canvasSize.width, height: Math.min(canvasSize.height, edge.at - rect.top) });
  };

  /** Whether the next token menu to open puts the cursor on its first item. */
  const focusMenuOnOpenRef = useRef(false);

  /**
   * Open a token's menu at its centre on screen, as Enter does, with the
   * cursor on its first item: the token is panned into view first, and the
   * menu is held inside the map once its size is known.
   */
  const openTokenMenuAt = (token: Token) => {
    if (!canvasRef.current || !currentMap) return;
    const { dx, dy } = keepInView(token);
    const rect = canvasRef.current.getBoundingClientRect();
    const centre = tokenCentre(token, currentMap.gridSize, currentMap.height);
    focusMenuOnOpenRef.current = true;
    setDoorContextMenu(null);
    setTokenMenuSubmenu(null);
    // One with no place on the map opens its menu in the middle of the view.
    const x = rect.left + (centre ? centre.x * mapControls.zoom + mapControls.panOffset.x + dx : canvasSize.width / 2);
    const y = rect.top + (centre ? centre.y * mapControls.zoom + mapControls.panOffset.y + dy : canvasSize.height / 2);
    rememberMenuPoint(x, y);
    setContextMenu({ token, x, y, fromKeyboard: true });
  };

  /** The door D last opened the menu of, and where the selected token stood then. */
  const lastDoorRef = useRef<{ id: string; standing: string } | null>(null);

  /**
   * Open the menu of the next door the map offers this viewer, as a
   * right-click on it does, with the cursor on its first item: the nearest to
   * the selected token first and then the ones further off, or with none
   * selected by row from the top. Pressed again it goes on to the next door,
   * and starts over once the token has moved. False when a tool has
   * the map (a GM's, Draw or Mapmaker), as a right-click opens nothing then,
   * or no door is offered.
   */
  const openNextDoorMenu = (repeat: boolean): boolean => {
    if (!canvasRef.current || !currentMap || inputOwner !== null) return false;
    const selected = selectedShown();
    const from = selected ? tokenCentre(selected, currentMap.gridSize, currentMap.height) : null;
    const doors = offeredDoorsInOrder(wallSegments, doorViewer(), from);
    if (doors.length === 0) return false;
    if (repeat) return true;
    const standing = selected && from ? `${selected.id} ${from.x} ${from.y}` : '';
    const last = lastDoorRef.current?.standing === standing ? lastDoorRef.current.id : null;
    const at = (doors.findIndex(({ door }) => door.id === last) + 1) % doors.length;
    const { door, middle } = doors[at];
    lastDoorRef.current = { id: door.id, standing };
    if (draggedToken) cancelHold();
    closeTokenMenu();
    const { dx, dy } = keepPointInView(middle);
    const rect = canvasRef.current.getBoundingClientRect();
    // From the menu of another door, this one shows once it has its own place.
    setDoorMenuPos(null);
    setDoorContextMenu({
      door,
      x: rect.left + middle.x * mapControls.zoom + mapControls.panOffset.x + dx,
      y: rect.top + middle.y * mapControls.zoom + mapControls.panOffset.y + dy,
      fromKeyboard: { place: at + 1, of: doors.length, middle },
    });
    return true;
  };

  /**
   * The keys that act on the selected token: the arrows move it, [ and ]
   * turn it, , and . step the selection, Enter opens its menu; D opens a
   * door's menu, and from it the next door's; and ? asks for the shortcuts window. True when the map used the key; only then is
   * the browser kept from doing anything with it. A held [, ], , . or ?
   * acts once per press, and a held arrow at the pacer's rate.
   */
  const tokenKey = (e: KeyboardEvent): boolean => {
    const action = mapKeyAction(e);
    if (!action) return false;
    // D is not a key of a door menu's own items, so it goes on from one door to the next.
    // On the compact layout the menu is an action sheet, which is a dialog itself: the only one the keyboard can be in.
    const focused = document.activeElement;
    const doorHasFocus = compact
      ? doorContextMenu !== null && focused !== null && focused.closest('[data-action-sheet]') !== null
      : !isAnyTrapOpen() && doorMenuRef.current !== null && doorMenuRef.current.contains(focused);
    const inDoorMenu = action.kind === 'door' && !e.defaultPrevented && doorHasFocus;
    if (!inDoorMenu && !keyBelongsToMap(e, layersRef.current, contextMenuRef.current)) return false;
    const selected = selectedShown();
    switch (action.kind) {
      case 'move':
        if (!selected || !canMoveToken(selected)) return false;
        if (arrowPacer.allow(e.repeat, Date.now())) moveByArrow(selected, action.key, action.squares);
        break;
      case 'turn':
        if (!selected || !canRotateToken(selected)) return false;
        if (!e.repeat) rotateToken(selected.id, action.step * ROTATION_STEP);
        break;
      case 'step':
        if (!stepSelection(action.direction, e.repeat)) return false;
        break;
      case 'menu':
        if (!selected || !tokenMenuHasItems(selected, tokenMenuView(selected))) return false;
        if (!e.repeat) openTokenMenuAt(selected);
        break;
      case 'door':
        if (!openNextDoorMenu(e.repeat)) return false;
        break;
      case 'shortcuts':
        if (!onShowShortcuts) return false;
        if (!e.repeat) onShowShortcuts();
        break;
    }
    e.preventDefault();
    return true;
  };

  const canRollInitiativeFor = (token: Token): boolean => {
    const combat = useGameStore.getState().combat;
    if (!combat.combatants.some((c) => c.tokenId === token.id)) return false;
    if (isGM) return true;
    // Once combat is under way a re-roll re-sorts the order and can skip a
    // turn, so that is the GM's call; and a spectator controls no token. The
    // server enforces both.
    if (combat.active) return false;
    return controlsToken(token, user?.id, userRole);
  };

  /**
   * Roll initiative for a token, sending the result to the tracker rather than
   * only to the dice log.
   *
   * No dice expression is sent. The server works out what initiative means for
   * this combatant from its character sheet or stat block — it is the only side
   * holding either, and some systems do not roll at all. That also means this
   * and the tracker's own die button cannot disagree.
   */
  const rollInitiativeForToken = (tokenId: string) => {
    if (!currentMap) return;
    const token = tokens.find((t) => t.id === tokenId);
    rollInitiative({
      tokenId,
      mapId: currentMap.id,
      characterName: token ? tokenPublicName(token) : undefined,
    });
  };

  /**
   * What the token menu's items do (map/tokenMenuItems.ts). The menu closes
   * before each runs, but for the turns, which keep it open.
   */
  const tokenMenuActions: TokenMenuActions = {
    viewSheet: async (token) => {
      if (!token.characterId) return;
      try {
        const { character } = await api.getCharacter(token.characterId);
        setViewingSheet({ character, tokenId: token.id });
      } catch (err) {
        console.error('Failed to load character sheet:', errorSummary(err));
        showToast(apiErrorMessage(err) || 'Could not open that character sheet. Try again.', 'error');
      }
    },
    rollCharacter: (token) => {
      if (!token.characterId) return;
      setRollPicker({
        characterId: token.characterId, tokenId: token.id, canRollInitiative: canRollInitiativeFor(token), at: menuPointRef.current,
      });
    },
    grantTemporaryHp: (token) => setTemporaryHpTokenId(token.id),
    rotate: (token, step) => { rotateToken(token.id, step); },
    rollCreature: (token) => setNpcRollPicker({ tokenId: token.id, at: menuPointRef.current }),
    edit: (token) => onEditToken?.(token),
    addToInitiative: (token, mapId) => socket?.emitInitiativeAdd({ tokenId: token.id, mapId }),
    duplicate: async (token) => {
      if (!campaign?.id || !currentMap?.id) return;
      const position = copyPosition(token, currentMap);
      if (!position) {
        showToast(NO_PLACE_TO_COPY, 'warning');
        return;
      }
      try {
        const result = await api.addToken(campaign.id, currentMap.id, {
          ...tokenCopyRequest(token, position),
          ...placedDrawnOn(token),
          // A copy starts fresh and belongs to nobody's character:
          // two tokens on one sheet would follow the same hit
          // points and both count as that player's own.
          characterId: null,
          controlledBy: copyController(token.controlledBy, campaign?.memberships),
          hp: token.hp ? { current: token.hp.max, max: token.hp.max, temp: 0 } : null,
          conditions: [],
        });
        useGameStore.getState().addToken(result.token, currentMap.id);
        const note = newSizeNote(token.size, 'copy');
        if (note) showToast(note, 'warning');
      } catch (err) {
        // Copied as the table held it before an update of the game system: the map is read again, as the update left it.
        if (await readAgainAfterUpdate(err, token.statBlock?.gameSystem, refreshCurrentMap)) {
          showToast(MAP_REFRESHED, 'warning');
          return;
        }
        // A copy is a new token, so an older one whose fields predate
        // validation is refused: say which, so the GM can fix it in Edit Token.
        showToast(apiErrorMessage(err) || 'Failed to duplicate the token. Try again.', 'error');
      }
    },
    saveAsTemplate: async (token) => {
      if (!campaign?.id) return;
      try {
        await api.saveTokenAsTemplate(campaign.id, {
          name: token.name,
          imageUrl: token.imageUrl || null,
          type: token.type,
          disposition: token.disposition,
          displayMode: token.displayMode || 'pog',
          size: sizeOfNew(token.size),
          notes: token.notes || null,
          hp: token.hp || null,
          showHpBar: token.showHpBar,
          statBlock: token.statBlock || null,
          sightRadius: token.sightRadius == null ? null : sightRadiusInCells(token.sightRadius),
        });
        showToast(`Saved ${tokenDisplayName(token)} as a template`, 'success');
        const note = newSizeNote(token.size, 'template');
        if (note) showToast(note, 'warning');
      } catch (err) {
        showToast(apiErrorMessage(err) || 'Could not save the token as a template. Try again.', 'error');
      }
    },
    setVisible: async (token, visible) => {
      if (!campaign?.id || !currentMap?.id) return;
      try {
        await setTokenFlag(campaign.id, currentMap.id, token, 'visible', visible);
      } catch (err) {
        showToast(apiErrorMessage(err) || (visible ? 'Could not show the token to players. Try again.' : 'Could not hide the token from players. Try again.'), 'error');
      }
    },
    setObscured: async (token, obscured) => {
      if (!campaign?.id || !currentMap?.id) return;
      try {
        await setTokenFlag(campaign.id, currentMap.id, token, 'obscured', obscured);
      } catch (err) {
        showToast(apiErrorMessage(err) || (obscured ? "Could not obscure the token's identity. Try again." : "Could not reveal the token's identity. Try again."), 'error');
      }
    },
    setLayer: async (token, layer) => {
      if (!campaign?.id || !currentMap?.id) return;
      setIsMovingTokenLayer(true);
      try {
        await api.updateToken(campaign.id, currentMap.id, token.id, { layer });
        useGameStore.getState().patchToken(token.id, { layer }, currentMap.id);
      } catch (err) {
        showToast(apiErrorMessage(err) || (layer === TokenLayer.SPIRIT
          ? 'Could not send the token to the spirit realm. Try again.'
          : 'Could not return the token to the material plane. Try again.'), 'error');
      } finally {
        setIsMovingTokenLayer(false);
      }
    },
    moveToMap: async (token, mapId) => {
      if (!campaign?.id || !currentMap?.id) return;
      setIsMoveToMapLoading(true);
      try {
        // One request: the server moves the token as it is and
        // tells everyone on this map itself.
        await api.moveTokens(campaign.id, currentMap.id, [token.id], mapId);
        useGameStore.getState().removeToken(token.id, currentMap.id);
      } catch (err) {
        showToast(apiErrorMessage(err) || 'Failed to move the token to that map. Try again.', 'error');
      } finally {
        setIsMoveToMapLoading(false);
      }
    },
    remove: (token) => setRemovingToken(token),
  };

  /**
   * Open the menu a right-click or a long-press opens at page point
   * (clientX, clientY), and say whether one opened: the token menu on a
   * token whose menu has something for this viewer, selecting it, else the
   * door menu on a door the map offers. A held token goes back first, as a
   * right-click always put it back. One function decides both, so a finger
   * is offered exactly what a mouse is.
   */
  const openMenuAt = (clientX: number, clientY: number): boolean => {
    if (!canvasRef.current || !currentMap) return false;

    // Always close any open door context menu first
    setDoorContextMenu(null);

    // Cancel any picked-up token (right-click cancels movement)
    if (draggedToken) cancelHold();

    // Get grid + screen coordinates of click
    const rect = canvasRef.current.getBoundingClientRect();
    const screenX = clientX - rect.left;
    const screenY = clientY - rect.top;
    const mapPx = screenToMapPx(screenX, screenY);

    // Check tokens first — they sit on a higher visual layer than doors. A
    // token whose menu would be empty for this viewer is passed over.
    // In Player Preview this finds a creature the preview hides too, and opens
    // the GM's menu for it: the GM previewing is still the GM.
    const token = getTokenAt({ gridCoords: mapControls.screenToGrid({ x: screenX, y: screenY }), mapPx });
    if (token && tokenMenuHasItems(token, tokenMenuView(token))) {
      rememberMenuPoint(clientX, clientY);
      if (drawnIds.has(token.id)) useGameStore.getState().selectToken(token.id);
      // A new menu opens with its submenu shut, as Enter's does, whatever was open in the last.
      setTokenMenuSubmenu(null);
      setContextMenu({ token, x: clientX, y: clientY });
      return true;
    }
    setContextMenu(null);

    // Door hit-test: right-click opens the full door state menu (only in pan
    // mode), for a door the map offers this viewer
    if (!wallMode && !fogMode) {
      const door = doorAt(mapPx);
      if (door) {
        setDoorContextMenu({ door, x: clientX, y: clientY });
        return true;
      }
    }
    return false;
  };

  /** Ping the map at page point (clientX, clientY), if that is on the map. */
  const pingAt = (clientX: number, clientY: number) => {
    if (!canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    pingMapPx(screenToMapPx(clientX - rect.left, clientY - rect.top));
  };
  /** Ping map pixel `at` for the table, as Tab does, if it is on the map. */
  const pingMapPx = (at: { x: number; y: number }) => {
    if (!currentMap) return;
    const { w, h } = gridExtentPx(mapGrid(currentMap));
    const onMap = at.x >= 0 && at.y >= 0 && at.x <= w && at.y <= h;
    if (onMap) socket?.emitMapPing({ mapId: currentMap.id, x: at.x, y: at.y });
  };

  const handleContextMenu = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const e = fromMouseEvent(event);
    e.preventDefault();
    if (!canvasRef.current || !currentMap) return;
    // The right button pans while a wall, fog, light or draw tool is up, so no menu
    // opens: some browsers send this event as the button goes down, before
    // any drag, so a drag cannot be told from a click here. A finger's
    // long-press does nothing there either, and its press stays free to drag.
    if (inputOwner !== null) return;

    // A stylus opens no menu by holding, but some browsers turn a stylus
    // held still into a right-click (Windows Ink does). Its barrel button's
    // right-click presses button 2, not the tip, and opens the menu.
    if (penTipsRef.current.size > 0) return;

    // A finger's press the recogniser is timing is the browser's own
    // long-press (Android's), whatever pointer type the event carries, which
    // Firefox's may not: the recogniser holds the press, so its lift is no
    // tap, and the long-press opens what its own timer would have. One it
    // already holds was the timer's: whichever of the two comes second does
    // nothing. Any other touch on the glass, such as a palm the recogniser
    // ignores beside a stylus, leaves a right-click a right-click.
    for (const pointerId of fingerDownsRef.current.keys()) {
      if (gestures.hold(pointerId)) {
        followPress();
        longPress(pointerId, e.clientX, e.clientY);
        return;
      }
      if (gestures.isHeld(pointerId)) return;
    }

    openMenuAt(e.clientX, e.clientY);
  };

  /**
   * Handle mouse wheel (zoom)
   */
  // On the hook's own handler, which keeps its identity: the controls object
  // is new each render, and the listener went off and on again with it.
  const wheelZoom = mapControls.handleWheel;
  const handleWheel = useCallback(
    (e: WheelEvent) => {
      if (!canvasRef.current) return;
      const rect = canvasRef.current.getBoundingClientRect();
      wheelZoom(e, rect);
    },
    [wheelZoom]
  );

  /**
   * Attach wheel event listener
   */
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    canvas.addEventListener('wheel', handleWheel, { passive: false });

    return () => {
      canvas.removeEventListener('wheel', handleWheel);
    };
  }, [handleWheel]);

  /**
   * Close context menu when clicking elsewhere
   */
  // The popover's: an action sheet closes itself, and a click on one of its
  // rows that keeps the menu open would close it.
  useEffect(() => {
    const handleClick = () => closeTokenMenu();
    if (!contextMenu || compact) return;
    window.addEventListener('click', handleClick);
    return () => window.removeEventListener('click', handleClick);
  }, [contextMenu, closeTokenMenu, compact]);

  // Close door context menu on any left-click outside it
  useEffect(() => {
    if (!doorContextMenu || compact) return;
    const handleClick = () => setDoorContextMenu(null);
    window.addEventListener('click', handleClick);
    return () => window.removeEventListener('click', handleClick);
  }, [doorContextMenu, compact]);

  // A menu opened elsewhere, the roster's or the tracker's, closes these: the
  // right-click or long-press that opened it sent no click. And their opening
  // closes one of those, which a long-press here, sending no mousedown, would
  // leave open beside them.
  const mapMenuOpen = contextMenu !== null || doorContextMenu !== null;
  useEffect(() => {
    if (!mapMenuOpen) return;
    menuOpened();
    return whenMenuOpens(() => {
      closeTokenMenu();
      setDoorContextMenu(null);
    });
  }, [mapMenuOpen, closeTokenMenu]);
  // While one is open it is a menu on the screen, as the roll pickers and the
  // roster's menu are, so the tap that closes it is not the first of a double
  // tap to ping.
  useEffect(() => (mapMenuOpen ? menuShown() : undefined), [mapMenuOpen]);

  // After context menu renders, adjust position so it doesn't overflow the
  // viewport; again when Move to Map… opens or closes, which changes its
  // height. On a touch screen its height is capped at the viewport's (the
  // menu scrolls), so a menu opened upward from the point keeps its top on
  // the screen.
  useEffect(() => {
    if (!contextMenu || !contextMenuRef.current) {
      // An action sheet, which the compact layout draws, puts the focus on
      // its first item itself.
      if (contextMenu) focusMenuOnOpenRef.current = false;
      setContextMenuPos(null);
      return;
    }
    setContextMenuPos(menuPlace(contextMenu, contextMenuRef.current, canvasRef.current));
    // `compact`: a menu open as the layout turns from the compact one, which
    // drew it as an action sheet, is placed as the popover and shown.
  }, [contextMenu, tokenMenuSubmenu, compact]);
  // The door menu is placed as the token menu is.
  useEffect(() => {
    if (!doorContextMenu || !doorMenuRef.current) {
      setDoorMenuPos(null);
      return;
    }
    setDoorMenuPos(menuPlace({ ...doorContextMenu, fromKeyboard: doorContextMenu.fromKeyboard !== undefined }, doorMenuRef.current, canvasRef.current));
  }, [doorContextMenu, compact]);

  // A menu opened from the keyboard puts the cursor on its first item once
  // it is placed, and so visible: a hidden button cannot take focus.
  useEffect(() => {
    if (!contextMenuPos || !focusMenuOnOpenRef.current) return;
    focusMenuOnOpenRef.current = false;
    contextMenuRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
  }, [contextMenuPos]);
  // So does a door's, opened by D. A locked door gives a player nothing to
  // press, only a line to read: the menu itself takes the keyboard then.
  const doorMenuByKey = doorContextMenu?.fromKeyboard !== undefined;
  useEffect(() => {
    if (!doorMenuPos || !doorMenuByKey) return;
    (doorMenuRef.current?.querySelector<HTMLButtonElement>('button') ?? doorMenuRef.current)?.focus();
  }, [doorMenuPos, doorMenuByKey]);

  // (Token tween + fog reveal rAF loops live in ./map/useMapAnimations)

  // What a screen reader hears of the selection: the token and its square,
  // or on a map with no grid how far it is from the edges, said again as it
  // moves. Nothing for a token the screen does not draw.
  const selectedToken = selectedShown();
  // The selected token's details, after a finger's or a pen's press, where
  // no hover card shows: the token as the screen draws it (in a preview, as
  // the previewed viewer is sent it), and nothing for one it does not draw.
  const selectionDetails = selectedToken && !(hoverToken && hoverCoords) && selectionDetailsClosedFor !== selectedToken.id
    && (lastPressKind === 'touch' || lastPressKind === 'pen')
    ? drawnTokens.find((t) => t.id === selectedToken.id) ?? null
    : null;
  const selectionAnnouncement = selectedToken
    ? `Selected ${tokenDisplayName(selectedToken)}, ${(currentMap && announcedStanding(currentMap, selectedToken)) ?? `square ${selectedToken.position.x}, ${selectedToken.position.y}`}`
    : '';

  // The toolbar buttons that say what they show now: the tooltip and the
  // name a screen reader hears.
  const gridColorName = gridColorLabel(gridColor);
  const rulerColorName = rulerColorLabel(rulerColor);
  const spiritTokensLabel = gmShowSpiritTokens ? 'Spirit tokens shown, click to hide' : 'Spirit tokens hidden - click to show';
  // What the toolbar's buttons do, and on the compact layout the rows of
  // Map controls, which hold the buttons its one row leaves out.
  const mapControlActions: MapControlsActions = {
    fit: () => mapControls.fitToScreen(canvasSize.width, canvasSize.height),
    toggleGrid: () => setShowGrid((prev) => !prev),
    nextGridColor: () => setGridColor((prev) => (prev === 'black' ? 'white' : 'black')),
    toggleRuler: () => { setDrawKind(null); handleToggleRuler(); },
    nextRulerColor: () => setRulerColor((prev) => prev === 'amber' ? 'purple' : prev === 'purple' ? 'black' : 'amber'),
    toggleAoE: () => { setDrawKind(null); handleToggleAoE(); },
    toggleSpiritTokens: () => setGmShowSpiritTokens((prev) => !prev),
    toggleTools: () => (stackShown ? hideTools() : showTools()),
    togglePaint: () => togglePaint(),
  };
  // Where the Put back bar starts: null keeps its place under one row of a
  // mouse's buttons. The compact layout's band spans the map, so it starts
  // under the band there. The AoE panel starts under the band with every
  // pointer, and while both show, under the bar, which would otherwise lie
  // over its shape buttons. On a phone on its side there is no height for
  // that: the bar and the dock's rows stand beside the panel. The panel up or
  // not, the dock on such a phone has the room under the bar and leaves out
  // what does not fit it (DockParts). A strip in the dock still spans the map.
  const underToolbar = underBand(topBand, coarsePointer || compact);
  const putBackShown = draggedToken !== null && putBackOffered && !fingerCarrying;
  const heldBarBottom = useMeasuredBottom(heldBarRef, containerRef, putBackShown, underToolbar);
  const lowDock = compact && short && drawKind === null && !paint.on;
  const aoeBesideDock = lowDock && showAoE;
  const underHeldBar = heldBarBottom !== null ? heldBarBottom + BAND_GAP : null;
  const aoeTop = (aoeBesideDock ? null : underHeldBar) ?? belowBand(topBand);
  const dockTop = lowDock ? underHeldBar ?? belowBand(topBand) : null;
  const dockRoom = dockTop !== null && canvasSize.height > 0 ? canvasSize.height - dockTop - DOCK_FOOT : null;
  const aoeMaxHeight = aoeBesideDock
    ? `calc(100% - ${(aoeTop ?? 0) + BAND_GAP}px)`
    : compact && dockHeight !== null
      ? `max(8rem, calc(100% - ${aoeTop ?? 0}px - ${dockHeight + BAND_GAP}px))`
      : `calc(100% - ${aoeTop ?? 0}px - 1rem)`;

  /**
   * Open Draw with the pen, putting away what would take its presses (a GM
   * tool, the ruler, the area template, a held token); or put it away.
   */
  const toggleDraw = () => {
    if (drawKind) {
      setDrawKind(null);
      return;
    }
    setGmTool(null);
    setSelectedLightId(null);
    putRulerAway();
    if (draggedToken) cancelHold();
    // On the compact layout the strip and the stack take turns.
    if (compact) setToolsShown(false);
    setDrawKind(eraseOnly ? 'eraser' : 'pen');
  };
  /**
   * Turn Paint on, putting away what would take its presses or keys (Draw,
   * a GM tool and the chosen light, the ruler and the area template, the
   * armed Ping, a held token, the selected token and walls) and Player
   * Preview, which Paint is not drawn in; or turn it off.
   */
  const togglePaint = () => {
    if (paint.on) {
      paint.close();
      return;
    }
    openPaint();
  };
  const openPaint = () => {
    setDrawKind(null);
    setGmTool(null);
    setSelectedLightId(null);
    putRulerAway();
    setPingArmed(false);
    if (draggedToken) cancelHold();
    useGameStore.getState().selectToken(null);
    setSelectedWallIds(new Set());
    setHoverToken(null);
    setGmPreviewPlayerView(false);
    if (compact) setToolsShown(false);
    // The lighting's map-sized canvases are drawn for a preview alone, and
    // made again when one is next on: their memory goes to the picture.
    for (const ref of [lightingOffscreenRef, lightCoverageOffscreenRef, lightOnlyOffscreenRef, memoryMaskOffscreenRef, memoryOffscreenRef, tokensOverFogOffscreenRef]) {
      if (ref.current) releaseCanvas(ref.current);
      ref.current = null;
    }
    lightingCompositeRef.current = null;
    paint.open();
  };
  // Draw, a GM tool, the ruler, the area template or the armed Ping coming
  // up from anywhere (a panel, Map controls on a phone) puts Paint away, as
  // Paint puts each of them away; so does the map's picture turning out to
  // be an uploaded one.
  const putPaintAway = useEffectEvent(() => {
    if (paint.on) paint.close();
  });
  const areas = areaSizes(scale);
  const otherToolUp = drawKind !== null || gmTool !== null || showRuler || showAoE || pingArmed || pictureKind === 'uploaded';
  useEffect(() => {
    if (otherToolUp) putPaintAway();
  }, [otherToolUp]);
  // A map just made with Draw a map opens with Paint on, once it is on
  // screen and its picture is known to be drawn.
  const openOnMapId = usePaintStore((st) => st.openOnMapId);
  const openPaintWhenShown = useEffectEvent(() => {
    usePaintStore.getState().openWhenShown(null);
    openPaint();
  });
  // Paint pressed before its draft had been looked for waits here too.
  useEffect(() => {
    if (openOnMapId !== null && openOnMapId === currentMap?.id && paintOffered && paint.ready && !paint.on) openPaintWhenShown();
  }, [openOnMapId, currentMap?.id, paintOffered, paint.ready, paint.on]);
  /**
   * On the compact layout the GM's tool stack shows while Tools is on, and
   * while a tool from it is armed, so a tool armed as the layout turns
   * compact keeps its panel, with its Done and Cancel, in sight.
   */
  const stackShown = toolsShown || gmTool !== null;
  /** Put the GM's armed tool away, with what it had begun: a wall line or polygon, a fog box, the chosen light. */
  const putGmToolAway = () => {
    wallPanel.onCollapse?.();
    setFogMode(null);
    cancelFogDrag();
    setLightMode(null);
    setSelectedLightId(null);
  };
  /** Tools on: the stack shows, and Draw is put away, as a GM tool puts it away. */
  const showTools = () => {
    setDrawKind(null);
    setToolsShown(true);
  };
  /** Tools off: the stack hides, and takes its armed tool with it. */
  const hideTools = () => {
    putGmToolAway();
    setToolsShown(false);
  };
  /** How many drawings Clear mine, or for the GM Clear drawings, would erase. */
  const clearableDrawings = mapDrawings.drawings.filter((d) => d.layer === 'MARKUP' && !d.id.startsWith('pending:')
    && (isGM || (d.authorId === user?.id && canEraseDrawing(userRole ?? undefined, user?.id, d)))).length;
  /** For the GM: each other member with drawings Clear one member's would erase, and how many. */
  const membersWithDrawings = useMemo((): MemberDrawings[] => {
    if (!isGM) return [];
    const counts = new Map<string, number>();
    for (const d of mapDrawings.drawings) {
      if (d.layer !== 'MARKUP' || d.audience !== 'ALL' || !d.authorId || d.authorId === user?.id || d.id.startsWith('pending:')) continue;
      counts.set(d.authorId, (counts.get(d.authorId) ?? 0) + 1);
    }
    const named = [...counts].map(([authorId, count]) => ({
      authorId,
      name: campaign?.memberships?.find((m) => m.userId === authorId)?.user?.displayName ?? null,
      count,
    }));
    // By name, and anyone who has left after the members.
    return named.sort((a, b) => (a.name === null ? 1 : 0) - (b.name === null ? 1 : 0) || (a.name ?? '').localeCompare(b.name ?? ''));
  }, [isGM, mapDrawings.drawings, user?.id, campaign?.memberships]);
  // A label's box takes the keys as it opens, after the press that opened it.
  const labelBoxRef = useRef<HTMLInputElement>(null);
  const labelAt = drawTool.textBox?.at;
  useLayoutEffect(() => {
    if (labelAt) labelBoxRef.current?.focus({ preventScroll: true });
  }, [labelAt]);
  // And Paint's text box, likewise.
  const paintTextRef = useRef<HTMLInputElement>(null);
  const paintTextAt = paint.textBox?.at;
  useLayoutEffect(() => {
    if (paintTextAt) paintTextRef.current?.focus({ preventScroll: true });
  }, [paintTextAt]);

  // The rows of Map controls on the compact layout, which its tooltip names.
  const mapControlRows = mapControlItems({
    isGM,
    hasMap: !!currentMap,
    hasGrid,
    showGrid,
    gridColor,
    showRuler,
    rulerColor,
    showAoE,
    spiritTokensShown: gmShowSpiritTokens,
    toolsShown: stackShown,
    paint: paintOffered ? (paint.on ? 'on' : 'offered') : null,
  }, mapControlActions);
  // The buttons both layouts' toolbars hold: the zoom buttons and their
  // readout, Ping and Draw.
  const zoomOutButton = (
    <Button
      onClick={() => mapControls.zoomOut({ x: canvasSize.width / 2, y: canvasSize.height / 2 })}
      disabled={mapControls.zoom <= mapControls.minZoom}
      variant="secondary" iconOnly
      title="Zoom Out"
      aria-label="Zoom Out"
    >
      <ZoomOut className="w-4 h-4" />
    </Button>
  );
  // 48 pixels on a touch screen, room for "300%", so a GM's toolbar of
  // 44-pixel buttons keeps one row on an iPad in landscape with both side
  // panels at their minimums. On a phone under 384 pixels wide it is 40, and
  // the toolbar's gaps smaller, so the row ends inside a 320-pixel screen.
  const zoomReadout = (
    <span className="text-xs text-stone-gray font-mono min-w-16 pointer-coarse:min-w-12 pointer-coarse:max-[24rem]:min-w-10 text-center">
      {Math.round(mapControls.zoom * 100) || '<1'}%
    </span>
  );
  const zoomInButton = (
    <Button
      onClick={() => mapControls.zoomIn({ x: canvasSize.width / 2, y: canvasSize.height / 2 })}
      disabled={mapControls.zoom >= mapControls.maxZoom}
      variant="secondary" iconOnly
      title="Zoom In"
      aria-label="Zoom In"
    >
      <ZoomIn className="w-4 h-4" />
    </Button>
  );
  // Ping: Tab's ping without a keyboard, for the next tap or click.
  const pingButton = (
    <Button
      onClick={() => setPingArmed((armed) => !armed)}
      variant="secondary" iconOnly className={pingArmed ? TOOL_ON : undefined}
      aria-label="Ping"
      aria-pressed={pingArmed}
      title="Ping: tap or click the map to show everyone a spot"
    >
      <MapPin className="w-4 h-4" />
    </Button>
  );
  // Draw, for whoever may draw now: the GM, or a player while Players may
  // draw is on and the session is live.
  const drawButton = drawOffered && (
    <Button
      ref={drawButtonRef}
      onClick={toggleDraw}
      variant="secondary" iconOnly className={drawKind ? TOOL_ON : undefined}
      aria-label="Draw"
      aria-pressed={drawKind !== null}
      title={eraseOnly ? `Draw: erase your own drawings. ${notDrawing}.` : 'Draw: a pen, shapes, labels and the laser pointer'}
    >
      <Pencil className="w-4 h-4" />
    </Button>
  );

  // Paint, for the GM, on a map drawn in CozyVTT or one with no picture.
  const paintButton = paintOffered && (
    <Button
      onClick={togglePaint}
      variant="secondary" iconOnly className={paint.on ? TOOL_ON : undefined}
      aria-label="Mapmaker"
      aria-pressed={paint.on}
      title="Mapmaker: draw on the map's picture, on your screen until it is saved"
    >
      <Paintbrush className="w-4 h-4" />
    </Button>
  );

  // The GM's Player Preview controls, offered while dynamic lighting or
  // fog is on, and kept while a preview is on; not while Paint is on.
  const previewOffered = userRole === 'GM' && !paint.on && (gmPreviewPlayerView || (currentMap?.lightingEnabled ?? false) || fogEnabled);
  const previewHint = isPreparing
    ? 'Preview Player View is off while you prepare a map the table is not on'
    : gmPreviewPlayerView ? 'Back to GM view (see all)' : 'Preview this map as one of your players sees it';
  const playerPreviewControls = (
    <>
      {gmPreviewPlayerView && !isPreparing && (
        <select
          value={previewSelection ? encodePreviewSelection(previewSelection) : ''}
          onChange={(e) => setPreviewSelection(decodePreviewSelection(e.target.value))}
          aria-label="Player or token to preview as"
          className="touch-target min-w-11 shrink px-2 py-1.5 rounded-sm text-xs bg-surface text-ink field-edge"
        >
          {previewChoices.length === 0 && <option value="">Nothing to preview</option>}
          {/* Looks through whichever token is selected, as , and . step. */}
          <option value={encodePreviewSelection({ kind: 'selected' })}>Follow my selection</option>
          {(['players', 'tokens'] as const).map((group) => {
            const entries = previewChoices.filter((o) => o.group === group);
            if (entries.length === 0) return null;
            return (
              <optgroup key={group} label={group === 'players' ? 'Players' : 'Tokens'}>
                {entries.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </optgroup>
            );
          })}
        </select>
      )}
      <button
        onClick={() => {
          const next = !gmPreviewPlayerView;
          if (next && previewSelection === null) setPreviewSelection(defaultPreviewSelection(campaign?.memberships ?? [], tokens));
          setGmPreviewPlayerView(next);
        }}
        disabled={isPreparing}
        className={`touch-target shrink-0 whitespace-nowrap px-3 py-1.5 rounded text-xs font-medium transition-colors border disabled:opacity-60 disabled:cursor-not-allowed ${
          gmPreviewPlayerView && !isPreparing
            ? 'bg-surface text-info-ink border-info-ink hover:bg-canvas'
            // Solid, in the colours of the toolbar: a map of any colour is under it.
            : 'bg-surface text-ink border-ink-secondary hover:bg-canvas'
        }`}
        title={previewHint}
      >
        {/* Named by the words it shows, which say what a press does, so a
            voice command for them finds it. */}
        {gmPreviewPlayerView && !isPreparing
          ? <><span aria-hidden="true">👁</span> GM View</>
          : <><span aria-hidden="true">🎭</span> Preview Player View</>}
      </button>
      {/* Said as well as greyed out: a touch screen shows no tooltip. */}
      {isPreparing && (
        <span className="px-2 py-1 rounded-sm text-xs bg-surface text-ink">Off while you prepare a map</span>
      )}
    </>
  );
  // The drawing tools, while Draw is open: the stack's panel, or on the
  // compact layout the strip at the map's foot.
  const drawPanel: DrawControlsProps | null = drawKind && {
    kind: drawKind,
    onKindChange: setDrawKind,
    settings: drawSettings,
    onSettingsChange: (patch) => setDrawSettings((prev) => ({ ...prev, ...patch })),
    canSnap: hasGrid,
    isGM,
    onlyErase: eraseOnly ? notDrawing : null,
    polygonCorners: drawTool.polygonCorners,
    onPolygonDone: drawTool.finishPolygon,
    onPolygonCancel: drawTool.cancelPolygon,
    clearable: clearableDrawings,
    onClear: isGM ? mapDrawings.clearAll : mapDrawings.clearMine,
    members: membersWithDrawings,
    onClearMember: mapDrawings.clearMember,
    onClose: () => {
      setDrawKind(null);
      // The strip's Done goes with the strip: the keys go to Draw, which opened it.
      if (compact) drawButtonRef.current?.focus({ preventScroll: true });
    },
  };
  // Anyone but the GM with no token of theirs on the map measures from nothing.
  const notMeasuring = showRuler ? whyNotMeasure(userRole, effectiveRulerOrigin !== null) : null;
  // Whether the viewer looks at the spirit realm: a player, or the player
  // the GM previews.
  const viewerInSpiritRealm = previewing
    ? previewedPlane === 'spirit'
    : userRole !== 'GM' && ((campaign?.spiritLayerEnabled ?? false) || playerSpiritVisible);
  // Lighting draws a player's view from the tokens they control on the plane
  // they look at and nothing else, so with none a lit map is black, Global
  // Illumination or not (drawDynamicLighting). In a preview, viewerOwn keeps
  // to the previewed player's plane and visible tokens, as the server sends them.
  const noTokenNote = (currentMap?.lightingEnabled ?? false)
    && (previewing ? previewViewer?.kind === 'player' : userRole === 'PLAYER')
    && !tokens.some(viewerOwn)
    ? NO_TOKEN_TO_SEE_THROUGH[viewerInSpiritRealm ? 'spirit' : 'material']
    : null;

  // The square or the hex under the pointer, or on a map with no grid how far
  // it is from the edges, shown where the details card goes while no card shows.
  const hoverPlace = hoverCoords && (hoverStanding ?? `(${hoverCoords.x}, ${hoverCoords.y})`);
  const hoverCoordsShown = hoverPlace !== null && !hoverToken && !selectionDetails;
  const hoverCoordsText = hoverPlace && (
    <span className="text-xs text-stone-gray font-mono font-semibold">
      {hoverPlace}
    </span>
  );
  // While a token is held, how far it has come from its square to where it
  // would be put down, as the ruler measures (map/tokenHold.ts): beside the
  // square under the pointer, or above the details card where one shows.
  // Nothing for a token the screen does not draw.
  const heldDistance = draggedToken && currentMap && drawnIds.has(draggedToken.id)
    ? carriedDistance(
      tokens.find((t) => t.id === draggedToken.id) ?? draggedToken,
      carrierSquare && dragOffset ? { square: carrierSquare, offset: dragOffset } : null,
      currentMap,
    )
    : null;
  const heldDistanceText = heldDistance && (
    <span className="text-xs text-stone-gray font-mono font-semibold">Carried {gridDistanceLabel(heldDistance)}</span>
  );
  const heldDistanceCard = heldDistanceText && (
    <div className="glass-panel px-3 py-1.5 bg-parchment">{heldDistanceText}</div>
  );
  const detailsCardShown = (hoverToken !== null && hoverCoords !== null) || selectionDetails !== null;
  const cornerPanelShown = hoverCoordsShown || (heldDistance !== null && !detailsCardShown);
  const cornerPanelText = (
    <>
      {hoverCoordsShown && hoverCoordsText}
      {!detailsCardShown && heldDistanceText}
    </>
  );
  // In the card itself on a phone on its side, where a line above it has no room.
  const heldDistancePlace = aoeBesideDock || (lowDock && heldDistanceText)
    ? { low: true, carried: heldDistanceText }
    : { above: heldDistanceCard };
  /**
   * The token's details: in the map's bottom left corner, or `docked` in
   * the compact layout's dock, across the map's foot.
   */
  const tokenDetails = (docked: boolean) => (
    <>
      {/* The hovered token's details (TokenDetailsCard), with only what this
          viewer may see. A player token follows its character sheet, which
          every campaign member can already read; an NPC's own hit points are
          the GM's to reveal, so they appear only once the HP bar is turned
          on, the rule the bar on the token itself draws by. */}
      {hoverToken && hoverCoords && (
        <TokenDetailsCard
          token={hoverToken}
          square={hoverCoords}
          standing={currentMap && tokenStanding(currentMap, drawnTokens.find((t) => t.id === hoverToken.id) ?? hoverToken)}
          hp={visibleTokenHp(hoverToken, characterHpCache, isGM && !previewing)}
          hpLabel={tokenHitPointWords(hoverToken, campaign?.gameSystem).short}
          imageSrc={cachedTokenImage(hoverToken, tokenImages)?.src}
          cannotMove={whyNotMove(atTable, controlsToken(hoverToken, user?.id, userRole))}
          docked={docked}
          {...heldDistancePlace}
        />
      )}

      {/* The selected token's details, in the same place, after a tap: a
          finger has no hover. Closed, they stay closed until the selection
          changes; the selection itself stays, for the keys. */}
      {selectionDetails && (
        <TokenDetailsCard
          token={selectionDetails}
          square={selectionDetails.position}
          standing={currentMap && tokenStanding(currentMap, selectionDetails)}
          hp={visibleTokenHp(selectionDetails, characterHpCache, isGM && !previewing)}
          hpLabel={tokenHitPointWords(selectionDetails, campaign?.gameSystem).short}
          imageSrc={cachedTokenImage(selectionDetails, tokenImages)?.src}
          cannotMove={whyNotMove(atTable, controlsToken(selectionDetails, user?.id, userRole))}
          onClose={() => setSelectionDetailsClosedFor(selectionDetails.id)}
          docked={docked}
          {...heldDistancePlace}
        />
      )}
    </>
  );

  // ============================================
  // Render
  // ============================================

  // The dock's rows from the top (see where it is drawn, below). Preview's
  // controls stay on the screen first, then a note that says why there is
  // nothing to see or measure, then the token's details; where those do not
  // fit, how far a held token has come is said without them, as Put back
  // names it.
  const mapNote = lowDock ? MAP_NOTE_LOW : MAP_NOTE;
  const dockParts: (DockPart | null)[] = compact ? [
    noTokenNote ? { name: 'no-token', rank: 1, content: <div className={`self-center ${mapNote}`}>{noTokenNote}</div> } : null,
    notMeasuring ? { name: 'ruler', rank: 2, content: <div className={`self-center ${mapNote}`}>{notMeasuring}</div> } : null,
    lowDock && detailsCardShown && heldDistanceCard
      ? { name: 'carried', rank: 4, insteadOf: 'details', content: <div className="self-start">{heldDistanceCard}</div> }
      : null,
    // The square under the pointer and the GM's Preview controls share a row,
    // the square at the left: stacked, the controls rose and fell as the
    // square came and went, out from under the pointer. Where they do not
    // fit one row the square goes on one above.
    previewOffered || cornerPanelShown ? {
      name: 'controls',
      rank: 0,
      content: (
        <div className="flex flex-wrap items-end justify-between gap-2">
          {cornerPanelShown && (
            <div className="self-start min-w-0 glass-panel px-3 py-1.5 bg-parchment flex items-baseline gap-3">
              {cornerPanelText}
            </div>
          )}
          {previewOffered && (
            <div className="self-end ml-auto min-w-0 max-w-full flex items-center gap-1 pointer-events-auto *:min-h-11">
              {playerPreviewControls}
            </div>
          )}
        </div>
      ),
    } : null,
    // Not while the strip is up: the two left a phone little map to draw on.
    detailsCardShown && !drawPanel && !paint.on ? { name: 'details', rank: 3, content: tokenDetails(true) } : null,
  ] : [];

  return (
    <div
      ref={containerRef}
      className={`relative w-full h-full bg-parchment ${AOE_SIDE}`}
      style={{ opacity: isFading ? 0 : 1, transition: 'opacity 0.3s ease' }}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
    >
      {/* Three stacked canvases. The vibe CSS filter is applied to
          the wrapper so it tints the composite of all three, matching the old
          single-canvas behaviour. The layout effect above sizes them at the
          screen's ratio. Only the top canvas takes input. A press on the
          map selects no text and a long-press opens no callout; the panels
          over it keep theirs. */}
      <div
        ref={layersRef}
        // The map's focus stop: it takes the token keys, and holds only the
        // canvases, so the panels over the map keep their own roles.
        tabIndex={0}
        role="application"
        aria-label="Map"
        aria-describedby={mapHintId}
        className="absolute inset-0 select-none [-webkit-touch-callout:none] outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-ink"
        style={{
          // Re-checked here as well as on the server: a filter is CSS.
          filter: activeVibeEffect && isSafeVibeFilter(activeVibeEffect.filter) ? activeVibeEffect.filter : undefined,
          transition: 'filter 3s ease',
        }}
      >
        <canvas
          ref={terrainCanvasRef}
          className="absolute inset-0 pointer-events-none"
        />
        <canvas
          ref={tokenCanvasRef}
          className="absolute inset-0 pointer-events-none"
        />
        <canvas
          ref={canvasRef}
          className={`absolute inset-0 touch-none ${
            pingArmed ? 'cursor-crosshair' :
            draggedToken ? 'cursor-grabbing' :
            paint.on ? 'cursor-crosshair' :
            drawKind === 'eraser' ? 'cursor-cell' :
            drawKind === 'text' ? 'cursor-text' :
            drawKind ? 'cursor-crosshair' :
            wallMode === 'wall-draw' ? 'cursor-crosshair' :
            wallMode === 'wall-polygon' ? 'cursor-crosshair' :
            wallMode === 'wall-split' ? (splitHoverPoint ? 'cursor-pointer' : 'cursor-crosshair') :
            wallMode === 'wall-erase' ? 'cursor-cell' :
            wallMode === 'wall-brush' ? 'cursor-crosshair' :
            wallMode === 'wall-select' ? (wallDragEndpointRef.current ? 'cursor-grabbing' : nearEndpoint ? 'cursor-grab' : hoveredWallId ? 'cursor-pointer' : 'cursor-default') :
            lightMode === 'light-place' ? 'cursor-crosshair' :
            lightMode === 'light-select' ? (draggingLightRef.current ? 'cursor-grabbing' : 'cursor-pointer') :
            (hoverToken || hoveredDoorId) ? 'cursor-pointer' :
            'cursor-move'
          }`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onPointerLeave={handlePointerLeave}
          onContextMenu={handleContextMenu}
          // While a label's box is open the press on the map that follows
          // a pointer's down must not take the keys back from it.
          onMouseDown={(e) => { if (drawTool.textOpen() || paint.textOpen()) e.preventDefault(); }}
        />
      </div>

      <p id={mapHintId} className="sr-only">{MAP_KEYS_HINT}</p>
      <p role="status" aria-live="polite" className="sr-only">{selectionAnnouncement}</p>

      {/* Vibe hue tint overlay — color tint layered on top of canvas */}
      {activeVibeEffect && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            backgroundColor: isHexColor(activeVibeEffect.hue) ? activeVibeEffect.hue : undefined,
            opacity: 0.12,
            mixBlendMode: 'multiply',
            transition: 'background-color 3s ease, opacity 3s ease',
          }}
        />
      )}

      {/* Atmosphere particle overlay */}
      <AtmosphereOverlay effect={activeAtmosphereEffect} />

      {/* Spirit Layer CSS overlay — atmospheric effect of the Ethereal Plane */}
      {currentMap?.spiritLayerUrl && spiritLayerImage && (
        (() => {
          // A preview shows the overlay as the previewed viewer sees it.
          const isGM = userRole === 'GM' && !previewing;
          const spiritActive = campaign?.spiritLayerEnabled ?? false;
          // Non-GM players are in spirit realm if globally enabled OR their personal token is there
          const playerSpiritPersonal = previewing ? previewedPlane === 'spirit' : playerSpiritVisible;
          const playerEffectivelyInSpirit = spiritActive || playerSpiritPersonal;
          // Show overlay only when spirit realm is actually visible to this viewer
          if (!isGM && !playerEffectivelyInSpirit) return null;
          // GM in single-plane material view: no overlay (they're not perceiving the spirit realm)
          if (isGM && !gmViewBothPlanes && !spiritActive) return null;

          // The style is validated on both write paths and re-checked here:
          // anything outside the allowlist reads as plain wispy.
          const { effect, customColor } = parseSpiritStyle(campaign?.spiritLayerStyle);
          // The named class carries the animations and ::before/::after particles;
          // a custom colour only overrides its base tint.
          const overlayClass = `spirit-overlay-${effect}`;
          const inlineStyle: React.CSSProperties = customColor
            ? { background: `${customColor}44` } // custom hue at ~27% alpha as base tint
            : {};

          // When GM views spirit realm that's hidden from most players, reduce overlay intensity
          // Full opacity when fully active (global toggle or personal crossover)
          const overlayOpacity = (!isGM && !spiritActive && playerSpiritPersonal)
            ? 1.0   // player's own token is in spirit realm — full immersion
            : (!spiritActive ? 0.4 : 1.0); // GM hint view vs full view

          return (
            <>
              <div
                className={`spirit-layer-overlay ${overlayClass}`}
                style={{
                  opacity: spiritLayerOpacity * overlayOpacity,
                  transition: 'opacity 0.5s ease',
                  ...inlineStyle,
                }}
              />
              {/* GM-only indicator: red dashed border shows spirit realm is hidden from players */}
              {/* Only shown in dual-plane mode where the ghost overlay is visible */}
              {isGM && !spiritActive && gmViewBothPlanes && (
                <div className="spirit-layer-hidden-indicator" title="Spirit realm hidden from players" />
              )}
            </>
          );
        })()
      )}

      {/* The band across the top of the map: the toolbar, and the spirit
          realm label on the right. Where they do not fit one row, the
          toolbar wraps between its groups and the label goes under it; the
          panels under the band are placed from its measured bottom edge
          (map/toolbarLayout.ts). It passes clicks through between the two.
          On the compact layout the toolbar is one row across the map, and
          Map controls opens what that row leaves out. */}
      <div ref={topBandRef} className={compact ? COMPACT_BAND : 'absolute top-4 left-4 right-0 flex flex-wrap items-start gap-2 pointer-events-none'}>
        {compact ? (
          // Across the map on a phone, with More at its far end; from a
          // small tablet up as wide as its buttons, More beside Draw.
          <div ref={toolbarRef} role="group" aria-label="Map tools" className="glass-panel w-full sm:w-auto p-1.5 flex items-center gap-1.5 max-[24rem]:gap-1 bg-parchment pointer-events-auto">
            {zoomOutButton}
            {zoomReadout}
            {zoomInButton}
            <div className="w-px h-6 shrink-0 bg-moss-green/20" />
            {currentMap && !paint.on && pingButton}
            {currentMap && !paint.on && drawButton}
            {/* Paint is in More here, so the row stays one row. */}
            {/* "More", and named for what it holds, its name starting with
                the word it shows. The word goes on a screen under 384
                pixels wide, where the row has room for the icon alone. */}
            <Button
              ref={mapControlsButtonRef}
              onClick={() => setMapControlsOpen(true)}
              variant="secondary" size="sm"
              className="ml-auto sm:ml-0 shrink-0 inline-flex items-center justify-center"
              aria-label="More map controls"
              aria-haspopup="dialog"
              aria-expanded={mapControlsOpen}
              title={mapControlsTitle(mapControlRows)}
            >
              <SlidersHorizontal className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="ml-1.5 max-[24rem]:sr-only">More</span>
            </Button>
          </div>
        ) : (
        /* Toolbar - Glassmorphism */
        <div ref={toolbarRef} className="glass-panel p-2 flex flex-wrap items-center gap-2 bg-parchment pointer-events-auto">
          <div className="flex items-center gap-2">
            {zoomOutButton}
            {zoomReadout}
            {zoomInButton}
          </div>

          <div className="flex items-center gap-2">
            {/* Divider */}
            <div className="w-px h-6 bg-moss-green/20" />

            {/* Reset View — fit and center the map in the canvas */}
            <Button
              onClick={mapControlActions.fit}
              variant="secondary" iconOnly
              title="Fit to Screen"
              aria-label="Fit to Screen"
            >
              <Maximize2 className="w-4 h-4" />
            </Button>

            {/* Toggle Grid, on a map that has one */}
            {hasGrid && (
              <Button
                onClick={mapControlActions.toggleGrid}
                variant="secondary" iconOnly className={showGrid ? TOOL_ON : undefined}
                title="Toggle Grid"
                aria-label="Toggle Grid"
                aria-pressed={showGrid}
              >
                <Grid3x3 className="w-4 h-4" />
              </Button>
            )}

            {/* Grid Color Toggle (only show if grid is enabled) */}
            {hasGrid && showGrid && (
              <Button
                onClick={mapControlActions.nextGridColor}
                variant="secondary" iconOnly
                title={gridColorName}
                aria-label={gridColorName}
              >
                <Palette className="w-4 h-4" />
              </Button>
            )}
          </div>

          {/* Toggle Ruler */}
          {currentMap && (
            <div className="flex items-center gap-2">
              <div className="w-px h-6 bg-moss-green/20" />
              {/* While Paint is on, its button alone: it takes the map. */}
              {!paint.on && (<>
              <Button
                onClick={mapControlActions.toggleRuler}
                variant="secondary" iconOnly className={showRuler ? TOOL_ON : undefined}
                aria-pressed={showRuler}
                title="Ruler - measure distance"
                aria-label="Ruler - measure distance"
              >
                <Ruler className="w-4 h-4" />
              </Button>
              {showRuler && (
                <Button
                  onClick={mapControlActions.nextRulerColor}
                  variant="secondary" iconOnly className="group"
                  title={rulerColorName}
                  aria-label={rulerColorName}
                >
                  <Palette className={`w-4 h-4 group-hover:text-brand-text ${rulerColor === 'purple' ? 'text-spirit-ink' : rulerColor === 'black' ? 'text-stone-gray' : 'text-accent-ink'}`} />
                </Button>
              )}

              {/* Toggle AoE tool */}
              <Button
                onClick={mapControlActions.toggleAoE}
                variant="secondary" iconOnly className={showAoE ? TOOL_ON : undefined}
                aria-pressed={showAoE}
                title="AoE Shape - area of effect overlay"
                aria-label="AoE Shape - area of effect overlay"
              >
                <Zap className="w-4 h-4" />
              </Button>

              {pingButton}
              {drawButton}
              </>)}
              {paintButton}
            </div>
          )}

          {/* GM-only: toggle spirit layer token visibility */}
          {userRole === 'GM' && (
            <div className="flex items-center gap-2">
              <div className="w-px h-6 bg-moss-green/20" />
              <Button
                onClick={mapControlActions.toggleSpiritTokens}
                variant="secondary" iconOnly className={gmShowSpiritTokens ? SPIRIT_TOOL_ON : undefined}
                aria-pressed={gmShowSpiritTokens}
                title={spiritTokensLabel}
                aria-label={spiritTokensLabel}
              >
                <Ghost className="w-4 h-4" />
              </Button>
            </div>
          )}
        </div>
        )}

        {/* Spirit Realm indicator — shown to players when in spirit realm (global or personal) */}
        {viewerInSpiritRealm && (
          // An opaque backing under the tint, as the zoom panel has, so the
          // words read over any map.
          <div className="ml-auto mr-4 z-10 rounded-cozy bg-parchment animate-pulse-soft pointer-events-auto">
            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-cozy bg-spirit-purple/20 border border-spirit-purple/40">
              <Ghost className="w-3.5 h-3.5 text-spirit-ink" />
              <span className="text-xs font-semibold text-spirit-ink">Spirit Realm</span>
            </div>
          </div>
        )}
      </div>

      {/* Map controls, on the compact layout: what the toolbar's one row
          leaves out, as an action sheet. */}
      {compact && mapControlsOpen && (
        <ActionSheet
          open
          title="Map controls"
          items={mapControlRows}
          onClose={() => setMapControlsOpen(false)}
        />
      )}

      {/* Put back, while a finger or a pen holds a token still. In Player
          Preview it names only what the preview draws, as the previewed
          player is sent it; a token the preview leaves out goes unnamed. */}
      {draggedToken && putBackShown && (() => {
        const shown = drawnTokens.find((t) => t.id === draggedToken.id);
        const name = previewing ? (shown ? tokenDisplayName(shown) : UNKNOWN_CREATURE) : tokenDisplayName(draggedToken);
        return (
          <HeldTokenBar
            name={name}
            top={underToolbar}
            besideAoe={aoeBesideDock}
            low={lowDock}
            ref={heldBarRef}
            onPutBack={() => {
              cancelHold();
              // The button goes with the hold; the keys go back to the map.
              focusMap();
            }}
          />
        );
      })()}

      {/* The tool panels, in a stack that can be dragged: the drawing tools
          for whoever has Draw open, then the GM's Fog, Walls and Lights. On
          the compact layout the drawing tools are a strip in the dock at
          the map's foot instead. */}
      {(userRole === 'GM' || (drawPanel && !compact)) && currentMap && (
        <GmToolPanelContainer
          containerRef={containerRef}
          band={topBand}
          // On the compact layout it hides behind Tools, in Map controls,
          // and a drag keeps it under the band, where Map controls is.
          hidden={compact && !stackShown}
          onHide={compact ? () => {
            hideTools();
            mapControlsButtonRef.current?.focus({ preventScroll: true });
          } : undefined}
          topLimit={compact ? underToolbar ?? 0 : undefined}
          // Above the dock, Preview and the details card in it, however tall.
          roomBelow={compact && dockHeight !== null ? dockHeight + BAND_GAP : undefined}
        >
          {/* On the compact layout Paint's tools are a strip at the map's foot instead. */}
          {paint.on && !compact && (
            <PaintControls
              settings={paint.settings}
              onSettingsChange={(patch) => paint.setSettings((prev) => ({ ...prev, ...patch }))}
              canUndo={paint.canUndo}
              canRedo={paint.canRedo}
              onUndo={paint.undo}
              onRedo={paint.redo}
              unsaved={paint.unsaved}
              onSave={pressSave}
              saving={paint.saving}
              onDownload={() => { void paint.download(); }}
              signedOut={paintGuards.signedOut}
              onClose={paint.close}
              selection={paint.selection}
            />
          )}
          {drawPanel && !compact && <DrawControls {...drawPanel} />}
          {/* On a phone the stack is put away while Paint is on, so the map keeps room to paint on. */}
          {userRole === 'GM' && !(compact && paint.on) && (<>
          <GmFogControls
            fogMode={fogMode}
            fogEnabled={fogEnabled}
            onResetExploration={(currentMap.lightingEnabled ?? false) && explorationEnabled
              ? () => { socket?.emitExplorationReset(currentMap.id); }
              : undefined}
            onFogEnabledChange={async (enabled) => {
              if (!campaign || !currentMap) return;
              // Shown at once; the settings broadcast confirms it for every
              // client, this one included. Put back if the save fails.
              // On the map on screen, which may be one being prepared: the
              // table stays where it is.
              const { id: mapId, fogEnabled: before } = currentMap;
              updateMap(mapId, (latest) => ({ ...latest, fogEnabled: enabled }));
              if (!enabled) { setFogMode(null); cancelFogDrag(); }
              try {
                await mapService.updateMap(campaign.id, mapId, { fogEnabled: enabled });
              } catch (err) {
                // Say why: a map stored larger than the size limits is
                // refused fog, and the box would otherwise just untick.
                if (!(err instanceof SavedAndNotSent)) updateMap(mapId, (latest) => ({ ...latest, fogEnabled: before }));
                showToast(apiErrorMessage(err) || 'Could not change fog of war for this map. Try again.', 'error');
              }
            }}
            onCollapse={() => {
              setFogMode(null);
              cancelFogDrag();
            }}
            onFogModeChange={(mode) => {
              setFogMode(mode);
              // Deactivate wall/light tools when switching to fog tool
              if (mode) {
                setDrawKind(null);
                setWallMode(null);
                setLightMode(null);
                setSelectedLightId(null);
                setSelectedWallIds(new Set());
              }
            }}
            onRevealAll={() => fogWholeMap(true)}
            onHideAll={() => fogWholeMap(false)}
          />
          <GmWallControls
            {...wallPanel}
            onWallModeChange={(mode) => {
              wallPanel.onWallModeChange(mode);
              // Deactivate fog/light tools when switching to wall tool
              if (mode) { setFogMode(null); setLightMode(null); setSelectedLightId(null); setDrawKind(null); }
            }}
          />
          <GmLightControls
            lightMode={lightMode}
            onLightModeChange={(mode) => {
              setLightMode(mode);
              if (mode !== 'light-select') setSelectedLightId(null);
              // Deactivate wall/fog tools when switching to light tool
              if (mode) { setWallMode(null); setFogMode(null); setDrawKind(null); }
            }}
            onCollapse={() => {
              setLightMode(null);
              setSelectedLightId(null);
            }}
            lightCount={lightSources.length}
            onClearAll={clearLights}
            selectedLight={selectedLightId ? lightSources.find((l) => l.id === selectedLightId) ?? null : null}
            onSelectedLightChange={updateLight}
            onDeleteSelected={deleteSelectedLight}
            lightingEnabled={currentMap.lightingEnabled ?? false}
            globalIllumination={currentMap.globalIllumination ?? true}
            onGlobalIlluminationChange={async (on) => {
              if (!campaign) return;
              const { id: mapId, globalIllumination: before } = currentMap;
              updateMap(mapId, (latest) => ({ ...latest, globalIllumination: on }));
              try {
                await mapService.updateMap(campaign.id, mapId, { globalIllumination: on });
              } catch (err) {
                if (!(err instanceof SavedAndNotSent)) updateMap(mapId, (latest) => ({ ...latest, globalIllumination: before }));
                showToast(apiErrorMessage(err) || 'Could not change Global Illumination. Try again.', 'error');
              }
            }}
            placementDefaults={lightPlacementDefaults}
            onDefaultsChange={setLightPlacementDefaults}
          />
          </>)}
        </GmToolPanelContainer>
      )}

      {/* A text label being written, in a box at its point on the map. */}
      {drawTool.textBox && currentMap && (
        <input
          ref={labelBoxRef}
          aria-label="Label"
          value={drawTool.textBox.draft}
          maxLength={DRAWING_LIMITS.maxTextLength}
          enterKeyHint="done"
          autoComplete="off"
          onChange={(e) => drawTool.setTextDraft(e.target.value)}
          onKeyDown={(e) => {
            // An input method's Enter confirms, and its Esc cancels, what it is composing.
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              drawTool.commitText();
              focusMap();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              drawTool.cancelText();
              focusMap();
            }
          }}
          onBlur={() => drawTool.commitText()}
          className="absolute z-20 m-0 p-0 min-w-24 bg-parchment/40 border border-dashed border-brand-ink rounded-sm focus-on-map"
          style={{
            left: drawTool.textBox.at[0] * mapControls.zoom + mapControls.panOffset.x,
            top: drawTool.textBox.at[1] * mapControls.zoom + mapControls.panOffset.y,
            // At least 16 pixels on a touch screen, below which iOS zooms the page to type.
            fontSize: Math.max(coarsePointer ? 16 : 8, labelFontSize(drawSettings.width) * mapControls.zoom),
            lineHeight: 1.25,
            fontWeight: 600,
            fontFamily: "'Inter', system-ui, sans-serif",
            color: drawSettings.color,
          }}
        />
      )}

      {labelSignedOut && drawTool.textBox && currentMap && (
        <SignedOutNotice
          className="absolute z-30 top-16 left-1/2 -translate-x-1/2 mb-0 w-[min(28rem,calc(100%-1rem))]"
          kept="Your label is still here, but it can't be added until you sign in again."
          then="then come back and press Enter in its box."
        />
      )}

      {/* Paint's line of text being written, in a box at its point on the map. */}
      {paint.textBox && currentMap && (
        <input
          ref={paintTextRef}
          aria-label="Text to paint"
          value={paint.textBox.draft}
          maxLength={DRAWING_LIMITS.maxTextLength}
          enterKeyHint="done"
          autoComplete="off"
          onChange={(e) => paint.setTextDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              paint.commitText();
              focusMap();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              paint.cancelText();
              focusMap();
            }
          }}
          onBlur={() => paint.commitText()}
          className="absolute z-20 m-0 p-0 min-w-24 bg-parchment/40 border border-dashed border-brand-ink rounded-sm focus-on-map"
          style={{
            left: paint.textBox.at[0] * mapControls.zoom + mapControls.panOffset.x,
            top: paint.textBox.at[1] * mapControls.zoom + mapControls.panOffset.y,
            // As tall as it is painted, and at least 16 pixels on a touch screen, below which iOS zooms the page to type.
            fontSize: Math.max(coarsePointer ? 16 : 8, (labelFontSize(paint.settings.width) / paint.scale) * mapControls.zoom),
            lineHeight: 1.25,
            fontWeight: 600,
            fontFamily: "'Inter', system-ui, sans-serif",
            color: paint.settings.colour,
          }}
        />
      )}

      {/* GM Preview Player View — offered while dynamic lighting or fog is
         on, and kept while a preview is on, so turning both off mid-preview
         still leaves the way back to the GM's view. On the compact layout
         it is in the dock at the foot of the map, over the details card. */}
      {previewOffered && !compact && (
        <div className="absolute bottom-20 right-2 z-30 flex items-center gap-1">
          {playerPreviewControls}
        </div>
      )}

      {/* Why a lit map is dark for a player with no token on it, and the
          ruler's hint for one with no token, stacked up from the foot. In
          Player Preview they sit above Preview's controls (bottom-20). */}
      {(noTokenNote || notMeasuring) && !compact && (
        <div className={`absolute ${previewing ? 'bottom-32' : 'bottom-16'} left-1/2 -translate-x-1/2 w-max max-w-[calc(100%-2rem)] flex flex-col items-center gap-2 pointer-events-none`}>
          {noTokenNote && <div className={MAP_NOTE}>{noTokenNote}</div>}
          {notMeasuring && <div className={MAP_NOTE}>{notMeasuring}</div>}
        </div>
      )}

      {/* AoE panel, under the toolbar's band (top-12 until the band is
          measured), and under Put back while that shows. On a phone its
          controls lie side by side, and it folds to its row of shapes, so
          the map stays in sight: held upright it lies across the map and
          stops above what the dock holds, such as a token's details; on its
          side it is at the left, and Put back and the dock's rows start
          beside it. */}
      {showAoE && currentMap && (
        <div
          className="absolute top-12 left-2 z-10 p-3 space-y-3 w-52 phone:left-[max(0.5rem,env(safe-area-inset-left))] max-sm:right-[max(0.5rem,env(safe-area-inset-right))] max-sm:w-auto short:right-auto short:w-(--aoe-side) phone:p-2 phone:space-y-2 shadow-xl rounded-xl border border-moss-green/30 bg-parchment"
          // Moved down, it keeps to the map, scrolling inside where it is
          // taller than the room below it.
          style={aoeTop !== null
            ? { top: aoeTop, maxHeight: aoeMaxHeight, overflowY: 'auto', overscrollBehavior: 'contain' }
            : undefined}
        >
          <p className="text-xs font-semibold text-brand-ink phone:sr-only">AoE Shape</p>

          {/* Shape selector */}
          <div className="flex flex-wrap gap-1.5">
            {(['sphere', 'cone', 'line', 'cube'] as AoEShape[]).map((shape) => (
              <button
                key={shape}
                aria-pressed={aoeConfig.shape === shape}
                onClick={() => setAoEConfig((prev) => ({ ...prev, shape }))}
                className={`touch-target text-xs px-2 py-1 rounded border transition-colors capitalize ${
                  aoeConfig.shape === shape
                    ? `${CHOICE_ON} font-medium`
                    : `${CHOICE} hover:text-brand-ink`
                }`}
              >
                {shape === 'sphere' ? 'Circle' : shape.charAt(0).toUpperCase() + shape.slice(1)}
              </button>
            ))}
            {compact && (
              <button
                type="button"
                onClick={() => setAoeFolded((prev) => !prev)}
                aria-expanded={!aoeFolded}
                aria-controls={aoeOptionsId}
                aria-label="Size and placement"
                title="Size and placement"
                className="touch-target ml-auto hidden phone:inline-flex items-center justify-center rounded border border-stone-gray/30 text-stone-gray hover:text-brand-ink"
              >
                {aoeFolded ? <ChevronDown className="w-4 h-4" aria-hidden="true" /> : <ChevronUp className="w-4 h-4" aria-hidden="true" />}
              </button>
            )}
          </div>

          <div id={aoeOptionsId} className={`space-y-3 phone:space-y-2${compact && aoeFolded ? ' phone:hidden' : ''}`}>
          <div className="space-y-3 phone:flex phone:gap-2 phone:space-y-0">
          {/* Size input */}
          <div className="space-y-1 phone:flex-1 phone:min-w-0">
            <label htmlFor="aoe-size" className="text-xs font-medium text-stone-gray">
              {aoeConfig.shape === 'sphere' ? 'Radius' : 'Length'} ({scale.unit})
            </label>
            <DistanceBox
              id="aoe-size"
              min={areas.smallest}
              max={areas.largest}
              step={areas.smallest}
              value={aoeConfig.size}
              onChange={(size) => setAoEConfig((prev) => ({ ...prev, size }))}
              className="w-full input-cozy text-sm py-1"
            />
          </div>

          {/* Width input (line only) */}
          {aoeConfig.shape === 'line' && (
            <div className="space-y-1 phone:flex-1 phone:min-w-0">
              <label htmlFor="aoe-width" className="text-xs font-medium text-stone-gray">Width ({scale.unit})</label>
              <DistanceBox
                id="aoe-width"
                min={areas.smallest}
                max={areas.largest}
                step={areas.smallest}
                value={aoeConfig.width ?? areas.lineWidth}
                onChange={(width) => setAoEConfig((prev) => ({ ...prev, width }))}
                className="w-full input-cozy text-sm py-1"
              />
            </div>
          )}

          </div>

          {/* Quick-size presets */}
          <div className="space-y-1">
            <p className="text-xs font-medium text-stone-gray phone:sr-only">Presets</p>
            <div className="flex flex-wrap gap-1">
              {areas.presets.map((size) => (
                <button
                  key={size}
                  onClick={() => setAoEConfig((prev) => ({ ...prev, size }))}
                  className="touch-target text-xs px-1.5 py-0.5 rounded-sm bg-moss-green/10 hover:bg-moss-green/15 text-brand-ink border border-moss-green/20 transition-colors"
                >
                  {distanceText(size, scale.unit)}
                </button>
              ))}
            </div>
          </div>

          {(hasGrid || aoeAnchor) && (
          <div className="space-y-3 phone:flex phone:flex-wrap phone:gap-x-4 phone:space-y-0">
          {/* Alt's free placement, for a finger or a pen. With no grid every
              shape is placed so. */}
          {hasGrid && (
            <label className="flex items-center gap-2 cursor-pointer touch-target">
              <input
                type="checkbox"
                checked={aoeSnap}
                onChange={(e) => setAoESnap(e.target.checked)}
              />
              <span className="text-xs font-medium text-stone-gray">Snap to grid</span>
            </label>
          )}

          {/* Clear the anchor */}
          {aoeAnchor && (
            <button
              onClick={() => setAoEAnchor(null)}
              className="touch-target text-xs text-stone-gray hover:text-danger-ink transition-colors"
            >
              × Clear placement
            </button>
          )}
          </div>
          )}

          <p className="text-xs text-stone-gray">
            {aoeAnchor ? 'Click map to reposition' : 'Click map to place shape'}
          </p>
          {/* Cone and line pivot about the square or hex you click, so most of the
              time you want them on your token. Alt, or Snap to grid off, is
              the escape hatch for an effect cast at a distance — a wall of
              fire, say. */}
          {(aoeConfig.shape === 'cone' || aoeConfig.shape === 'line') && (hasGrid || aoeAnchor) && (
            <p className="text-xs text-stone-gray">
              {/* A finger has no hover to aim with, nor an Alt key. */}
              {aoeAnchor
                ? (coarsePointer
                  ? `Drag from ${hasGrid ? 'its' : 'that'} ${aimedAround} to aim it`
                  : `Move the cursor to aim it around that ${aimedAround}`)
                : !aoeSnap ? 'Placed freely, off the grid'
                  : coarsePointer ? 'Untick Snap to grid to place it freely, off the grid' : 'Alt+click to place it freely, off the grid'}
            </p>
          )}
          </div>
        </div>
      )}

      {/* Hover Coordinates, unless the selection's details sit there, and
          how far a held token has come */}
      {cornerPanelShown && !compact && (
        <div className="absolute bottom-4 left-4 glass-panel px-3 py-1.5 bg-parchment flex items-baseline gap-3">
          {cornerPanelText}
        </div>
      )}

      {!compact && tokenDetails(false)}

      {/* The compact layout's dock at the foot of the map, from the top: why
          a lit map is dark for a player with no token, the ruler's hint, a
          row of the square under the pointer at the left and the GM's
          Player Preview controls at the right, and the token's details.
          Laid out as a column from the foot, so each stands clear of the
          one below it whatever its height (DockParts). It is the map's size, a size container, so the
          Draw strip's height is a share of the map's (cqh). It lets presses
          through to the map, except on its controls. */}
      {compact && (
        <div data-map-dock="" className="absolute inset-0 z-30 flex flex-col justify-end pointer-events-none [container-type:size]">
          {/* What the dock holds, measured: the GM's stack stops above it. */}
          <div ref={dockContentRef} className="flex min-h-0 flex-col">
            <div className={`${DOCK_ROW} pb-2${aoeBesideDock ? ` ${DOCK_ROW_BESIDE_AOE}` : ''}`}>
              <DockParts room={dockRoom} parts={dockParts} />
            </div>
            {drawPanel && currentMap && <DrawStrip {...drawPanel} />}
            {paint.on && currentMap && (
              <PaintStrip
                settings={paint.settings}
                onSettingsChange={(patch) => paint.setSettings((prev) => ({ ...prev, ...patch }))}
                canUndo={paint.canUndo}
                canRedo={paint.canRedo}
                onUndo={paint.undo}
                onRedo={paint.redo}
                unsaved={paint.unsaved}
                onSave={pressSave}
                saving={paint.saving}
                onDownload={() => { void paint.download(); }}
                signedOut={paintGuards.signedOut}
                onClose={paint.close}
                selection={paint.selection}
              />
            )}
          </div>
        </div>
      )}

      {/* Image Loading State */}
      {shownImageState === 'loading' && (
        <div className="absolute inset-0 flex items-center justify-center bg-parchment/80">
          <div className="text-center">
            <div className="w-8 h-8 border-4 border-moss-green/30 border-t-moss-green rounded-full animate-spin mx-auto mb-2" />
            <p className="text-sm text-stone-gray">Loading map...</p>
          </div>
        </div>
      )}

      {/* No Picture State: an imported map whose picture the export left out */}
      {shownImageState === 'missing' && (
        <div className="absolute inset-0 flex items-center justify-center bg-parchment/80">
          <div className="glass-panel p-4 text-center max-w-sm">
            <p className="text-sm text-brand-ink mb-1">This map has no picture.</p>
            <p className="text-xs text-stone-gray">
              {isGM
                ? 'Choose one in Edit Map, or draw one with Mapmaker; its walls, tokens and fog are kept.'
                : 'The GM has to choose one before the map can be shown.'}
            </p>
          </div>
        </div>
      )}

      {/* Image Error State. A new picture that did not load leaves the one
          before it drawn, and presses pass through the message to the map. */}
      {(shownImageState === 'error' || shownImageState === 'kept') && (
        <div className={`absolute inset-0 flex items-center justify-center ${shownImageState === 'kept' ? 'pointer-events-none' : 'bg-parchment/80'}`}>
          <div role="alert" className="glass-panel bg-parchment p-4 text-center">
            <p className="text-sm text-danger-ink mb-2">{imageError}</p>
            <p className="text-xs text-stone-gray">Reload the page to try again.</p>
          </div>
        </div>
      )}

      {/* No Map State */}
      {shownImageState === 'none' && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="text-center">
            <Grid3x3 className="w-12 h-12 text-brand-ink/30 mx-auto mb-3" />
            <p className="text-sm text-warm-gray mb-2">No map loaded</p>
            <p className="text-xs text-stone-gray">
              {isGM
                ? `Open ${MAP_LIBRARY_TOOL.label} and choose Create Map.`
                : 'Your GM has not put a map on the table yet.'}
            </p>
            {isGM && onCreateMap && (
              <Button type="button" onClick={onCreateMap} className={`mt-4 inline-flex items-center gap-2${compact ? ' min-h-11' : ''}`}>
                <Plus className="w-4 h-4" aria-hidden="true" />
                Create Map
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Token Context Menu.

          `flex flex-col` is what actually makes this fit its content, and it
          has to be paired with `w-max`. A <button> is inline-block by default,
          so in plain block layout every item shared one inline formatting
          context and the menu's max-content width came out as the *sum* of all
          the labels laid end to end — measured at 935px for an eleven-item
          menu, which is why it stretched most of the way across the screen.
          The items only looked stacked because `w-full` pushed each onto its
          own line. In a flex column they are real block-level items, so
          max-content is the *widest* label instead of the total.

          `max-w` is now only a guard against one very long label (a map name
          in the Move to Map submenu), not the thing doing the sizing.

          Drawn on the body (FloatingLayer), where the panel divider beside
          the map cannot take a press on an item that lies over it. */}
      {contextMenu && compact && (
        <ActionSheet
          // A new token's menu opens on its first page.
          key={contextMenu.token.id}
          open
          title={tokenDisplayName(contextMenu.token)}
          subtitle={tokenSheetLine(
            contextMenu.token,
            user?.id,
            campaign?.memberships,
            visibleTokenHp(contextMenu.token, characterHpCache, isGM && !previewing),
            tokenHitPointWords(contextMenu.token, campaign?.gameSystem).short,
          )}
          leading={<TokenSheetPicture token={contextMenu.token} imageSrc={cachedTokenImage(contextMenu.token, tokenImages)?.src} />}
          items={tokenMenuItems(contextMenu.token, { ...tokenMenuView(contextMenu.token), actions: tokenMenuActions })}
          onClose={closeTokenMenu}
          onPlaced={(edge) => keepInViewBeside(edge, (area) => keepInView(contextMenu.token, area))}
        />
      )}
      {contextMenu && !compact && (
        <FloatingLayer>
          <div
            ref={contextMenuRef}
            className="focus-inside fixed z-50 glass-panel bg-parchment border border-moss-green/20 shadow-lg py-1 flex flex-col w-max min-w-[160px] max-w-[18rem] pointer-coarse:max-h-[calc(100dvh-1rem)] pointer-coarse:overflow-y-auto pointer-coarse:overscroll-contain"
            style={{
              left: `${contextMenuPos ? contextMenuPos.x : contextMenu.x}px`,
              top: `${contextMenuPos ? contextMenuPos.y : contextMenu.y}px`,
              visibility: contextMenuPos ? 'visible' : 'hidden',
            }}
            onClick={(e) => e.stopPropagation()}
            // A held Enter that opened the menu must not press its first item.
            onKeyDown={(e) => { if (e.key === 'Enter' && e.repeat) e.preventDefault(); }}
          >
            <MapMenuRows
              items={tokenMenuItems(contextMenu.token, { ...tokenMenuView(contextMenu.token), actions: tokenMenuActions })}
              onClose={closeTokenMenu}
              openSubmenu={tokenMenuSubmenu}
              onToggleSubmenu={(id) => setTokenMenuSubmenu((open) => (open === id ? null : id))}
            />
          </div>
        </FloatingLayer>
      )}

      {/* Paint not saved, before something takes it off the screen; and left behind by a map gone without asking. */}
      <PaintSaveQuestion
        open={paint.on && askingSaveOf !== null && askingSaveOf === currentMap?.id}
        mapName={currentMap?.name ?? 'this map'}
        sharing={currentMap ? mapsSharingPicture(currentMap.id, currentMap.imageUrl).map((m) => m.name) : []}
        onSave={() => {
          setAskingSaveOf(null);
          void paint.save();
        }}
        onCancel={() => setAskingSaveOf(null)}
      />
      <PaintLeaveQuestion
        leaving={paintGuards.leaving}
        mapName={currentMap?.name ?? 'this map'}
        overwrites={saveOverwrites}
        answering={paintGuards.answering}
        onAnswer={(choice) => { void paintGuards.answer(choice); }}
      />
      <PaintLeftoverQuestion
        leftover={paint.leftover}
        onDownload={() => { void paint.downloadLeftover(); }}
        onDiscard={paint.discardLeftover}
      />

      {/* A draft of what was painted here and not saved, offered back as Paint opens. */}
      <ConfirmDialog
        isOpen={paint.offer !== null}
        title="Restore your painting?"
        message={paint.offer?.older
          ? `Your unsaved painting from ${draftTime(paint.offer.header.savedAt)} was painted on an older picture of this map. Restore it over this picture, or discard it?`
          : `Restore your unsaved painting from ${paint.offer ? draftTime(paint.offer.header.savedAt) : ''}?`}
        confirmLabel={paint.offer?.older ? 'Restore it over this picture' : 'Restore my painting'}
        cancelLabel="Not now"
        variant="info"
        onConfirm={() => { void paint.answerOffer('restore'); }}
        onCancel={() => { void paint.answerOffer('later'); }}
      >
        <button
          type="button"
          onClick={() => { void paint.answerOffer('discard'); }}
          className="touch-target text-sm text-danger-ink underline underline-offset-2 hover:no-underline"
        >
          Discard it
        </button>
      </ConfirmDialog>

      {/* Paint not saved over a picture changed elsewhere: what to do with it. */}
      <ConfirmDialog
        isOpen={paint.asking}
        title="This map's picture changed"
        message={`The picture of ${currentMap?.name ?? 'this map'} was changed elsewhere, in Edit Map or another tab or device, while you had paint here not saved. Save your painting over the new picture, or discard it?`}
        confirmLabel="Save my painting over it"
        cancelLabel="Not now"
        variant="warning"
        onConfirm={() => paint.answer('save')}
        onCancel={() => paint.answer('later')}
      >
        <button
          type="button"
          onClick={() => paint.answer('discard')}
          className="touch-target text-sm text-danger-ink underline underline-offset-2 hover:no-underline"
        >
          Discard my painting
        </button>
      </ConfirmDialog>

      <RemoveTokenDialog
        token={removingToken}
        hitPoints={removingToken ? tokenHitPointWords(removingToken, campaign?.gameSystem).text : undefined}
        onCancel={() => setRemovingToken(null)}
        onConfirm={async () => {
          const token = removingToken;
          setRemovingToken(null);
          if (!token || !campaign?.id || !currentMap?.id) return;
          try {
            await api.deleteToken(campaign.id, currentMap.id, token.id);
            useGameStore.getState().removeToken(token.id, currentMap.id);
          } catch (err) {
            showToast(apiErrorMessage(err) || 'Failed to remove the token. Try again.', 'error');
          }
        }}
      />

      {/* Temporary HP..., from the token menu. It goes when the token, or the right to grant them, does. */}
      {temporaryHpTokenId && (() => {
        const token = tokens.find((t) => t.id === temporaryHpTokenId);
        const target = token ? temporaryHpOf(token) : null;
        if (!token || !target) return null;
        const words = tokenHitPointWords(token, campaign?.gameSystem);
        return (
          <TemporaryHpDialog
            name={tokenDisplayName(token)}
            current={target.kind === 'character' ? target.current : target.hp.temp}
            system={target.system}
            words={words}
            onTake={(temporary) => { void takeTemporaryHp(target, temporary, words); }}
            onClose={() => setTemporaryHpTokenId(null)}
          />
        );
      })()}

      {/* Character Sheet Viewer (opened from token context menu) */}
      {viewingSheet && campaign && (() => {
        const membership = campaign.memberships?.find((m) => m.userId === user?.id);
        if (!membership) return null;
        return (
          <CharacterSheetViewerModal
            character={viewingSheet.character}
            campaignId={campaign.id}
            membership={membership}
            // Rolls from it reach the players who are sent the token, as
            // from Roll... below, or the GM alone from a map being prepared.
            publicName={characterRollPublicName(tokens.find((t) => t.id === viewingSheet.tokenId), user?.id)}
            secretRolls={isPreparing}
            rolledFrom={fromToken(viewingSheet.tokenId, currentMap?.id)}
            onClose={() => setViewingSheet(null)}
          />
        );
      })()}

      {/* Roll Picker (opened from token context menu) */}
      {rollPicker && (
        <CharacterRollPicker
          characterId={rollPicker.characterId}
          onSpendHitDie={(index) =>
            socket?.emitHitDiceSpend({ characterId: rollPicker.characterId, index })
          }
          anchorX={rollPicker.at.x}
          anchorY={rollPicker.at.y}
          // The dice log goes to whoever is sent the token, so an obscured
          // one's rolls are filed under the name everyone may see.
          publicName={characterRollPublicName(tokens.find((t) => t.id === rollPicker.tokenId), user?.id)}
          readerIsGm={isGM}
          // A roll that read a number that goes back after a roll sets it back with a save, so only for a reader who may save the character, as its sheet's window decides.
          readerMaySave={(owner) => {
            const membership = campaign?.memberships?.find((m) => m.userId === user?.id);
            return user ? canEditCharacter(user, owner, membership) : false;
          }}
          // A token on a map the table is not on is the GM's to know of, so
          // its rolls are secret while the GM prepares that map.
          // A roll of a part of a package's sheet for the GM alone is secret wherever.
          onRoll={(expression, purpose, characterName, secret) =>
            tableRoll({ expression, purpose, characterName, ...fromToken(rollPicker.tokenId, currentMap?.id), ...secretRoll(isPreparing, secret) })
          }
          // Only offered when this token is already in the initiative order and
          // this viewer may roll for it — the GM for anyone, a player for a
          // token they control. The server checks the same thing.
          onRollInitiative={
            rollPicker.canRollInitiative
              ? () => rollInitiativeForToken(rollPicker.tokenId)
              : undefined
          }
          onClose={() => setRollPicker(null)}
        />
      )}

      {/* NPC Roll Picker (GM-only, opened from token context menu) */}
      {npcRollPicker && (() => {
        const npcToken = tokens.find((t) => t.id === npcRollPicker.tokenId);
        if (!npcToken) return null;
        return (
          <NpcRollPicker
            token={npcToken}
            gameSystem={campaign?.gameSystem ?? null}
            anchorX={npcRollPicker.at.x}
            anchorY={npcRollPicker.at.y}
            onRoll={(expression, purpose, characterName) =>
              tableRoll({ expression, purpose, characterName, ...fromToken(npcToken.id, currentMap?.id), ...secretRoll(isPreparing, false) })
            }
            onClose={() => setNpcRollPicker(null)}
          />
        );
      })()}

      {/* Door Context Menu — right-click on a door segment, its items from
          map/doorMenuItems.ts. Same flex-column sizing as the token menu
          above, drawn on the body and placed as it is; see the notes there. */}
      {doorContextMenu && compact && (() => {
        const { door, fromKeyboard } = doorContextMenu;
        const menu = headedMenu(doorMenuItems(door, { role: userRole, actions: { setType: setDoorType } }), 'Door');
        return (
          <ActionSheet
            // Another door's menu is another sheet, so its name is read out.
            key={door.id}
            open
            title={fromKeyboard ? `${menu.title}, ${fromKeyboard.place} of ${fromKeyboard.of}` : menu.title}
            leading={menu.mark ? <span aria-hidden="true" className="text-2xl leading-none">{menu.mark}</span> : undefined}
            items={menu.items}
            onClose={() => setDoorContextMenu(null)}
            onPlaced={fromKeyboard && ((edge) => keepInViewBeside(edge, (area) => { keepPointInView(fromKeyboard.middle, area); }))}
          />
        );
      })()}
      {doorContextMenu && !compact && (
        <FloatingLayer>
          <div
            // Another door's menu is another element, so its name is read out.
            key={doorContextMenu.door.id}
            ref={doorMenuRef}
            role="group"
            aria-label={doorMenuName(doorContextMenu.door, doorContextMenu.fromKeyboard)}
            tabIndex={-1}
            className="focus-inside fixed z-50 glass-panel bg-parchment border border-moss-green/20 shadow-lg py-1 flex flex-col w-max min-w-[160px] max-w-[18rem] pointer-coarse:max-h-[calc(100dvh-1rem)] pointer-coarse:overflow-y-auto pointer-coarse:overscroll-contain"
            style={{
              left: `${doorMenuPos ? doorMenuPos.x : doorContextMenu.x}px`,
              top: `${doorMenuPos ? doorMenuPos.y : doorContextMenu.y}px`,
              visibility: doorMenuPos ? 'visible' : 'hidden',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <MapMenuRows
              items={doorMenuItems(doorContextMenu.door, { role: userRole, actions: { setType: setDoorType } })}
              onClose={leaveDoorMenu}
            />
          </div>
        </FloatingLayer>
      )}

      {/* Toast notifications (locked door, a square already occupied).

          Rendered bare, exactly as every other caller does. It used to sit in a
          positioning wrapper, which broke it three ways at once: the wrapper's
          `-translate-x-1/2` is a transform, and a transform makes it the
          containing block for `position: fixed` descendants — so the toast
          anchored to a zero-width div at the bottom of the map instead of the
          viewport, `max-w-md` measured against that sliver and wrapped the text
          into an unreadable column, and `pointer-events-none` stopped the close
          button working. Toast already positions itself; it needs no help. */}
      <Toast
        show={toast.show}
        message={toast.message}
        type={toast.type}
        onClose={hideToast}
      />
    </div>
  );
}