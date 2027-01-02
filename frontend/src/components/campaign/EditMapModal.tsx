// ============================================
// EditMapModal Component
// Modal for GMs to edit an existing campaign map
// ============================================

import { useState, useCallback, useId, useMemo, type ReactNode } from 'react';
import { MapPin, Loader2 } from 'lucide-react';
import { api } from '@/services/api';
import mapService from '@/services/map.service';
import type { Asset, CampaignMap, UpdateMapRequest } from '@/types';
import { AssetType } from '@/types';
import { gridTypeOf, mapScale, type GridType, type MapScale } from '@/utils/rules/mapGrid';
import AssetPicker from '@/components/assets/AssetPicker';
import SignedOutNotice from '@/components/common/SignedOutNotice';
import { useUnsavedWorkGuard } from '@/hooks/useUnsavedWorkGuard';
import { MAP_LIMITS } from '@/constants/mapLimits';
import ErrorLine from '@/components/common/ErrorLine';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import { Button, Modal } from '@/components/ui';
import { extractAssetId } from '@/utils/assetUrl';
import { apiErrorMessage } from '@/utils/errors';
import { saidByNotice } from '@/utils/signedOut';
import type { GridDetectionResult } from '@/utils/detectMapGrid';
import { isDrawnPicture, usePictureIsDrawn } from './map/paint/mapPicture';
import { movedASquare, movedByGridType, placementFields, placementOf } from './map/picturePlacement';
import MapPreviewPanel from './MapPreviewPanel';
import MapLineUpField from './MapLineUpField';
import { useGridDetection } from './useGridDetection';
import { useLineUp, type SavedLie } from './useLineUp';
import { useMapPicture } from './useMapPicture';
import MapDimensionField from './MapDimensionField';
import MapGridTypeField from './MapGridTypeField';
import MapScaleField from './MapScaleField';
import MapDiagonalRuleField from './MapDiagonalRuleField';
import { CHANGED_ELSEWHERE, gridSizeHint, hexLinesLine, mapFormWords, mapSizeNotice, mapSizeQuestion, newPictureNotice, pictureMovesNotice, pictureMovesQuestion, sameSquares, tokensOnNewGrid } from './mapFormWords';
import { scaleChoice, type ScaleChoice } from './mapScaleChoice';

interface EditMapModalProps {
  isOpen: boolean;
  map: CampaignMap;
  campaignId: string;
  onClose: () => void;
  onUpdated: (map: CampaignMap) => void;
}

// ============================================
// EditMapModal
// ============================================

/** The fields the form edits, and how the map's picture lies under its grid. */
interface MapValues {
  name: string;
  imageUrl: string | null;
  width: number;
  height: number;
  gridSize: number;
  imageCellSize: number | null;
  imageOffsetX: number;
  imageOffsetY: number;
  /** One choice, stored in more than one field, which only mapScale reads. */
  scale: MapScale;
  diagonalRule: 'flat' | 'alternating';
  gridType: GridType;
  lightingEnabled: boolean;
  fogEnabled: boolean;
  globalIllumination: boolean;
  explorationEnabled: boolean;
}

/** How the picture lies under the grid, and how many squares the map has: each is worked out from the others. */
const PLACEMENT = ['imageCellSize', 'imageOffsetX', 'imageOffsetY'] as const satisfies readonly (keyof MapValues)[];
const LAID_TOGETHER = ['width', 'height', ...PLACEMENT] as const satisfies readonly (keyof MapValues)[];

/** What the GM changed in the form's own boxes. How the picture lies is useLineUp's. */
type Edits = Partial<Omit<MapValues, (typeof PLACEMENT)[number]>>;

/** What a map is saved with, and a default for what it was sent without. */
function savedValues(map: CampaignMap): MapValues {
  return {
    name: map.name,
    imageUrl: extractAssetId(map.imageUrl),
    width: map.width,
    height: map.height,
    gridSize: map.gridSize,
    ...placementFields(placementOf(map)),
    scale: mapScale(map),
    diagonalRule: (map.diagonalRule as 'flat' | 'alternating') ?? 'flat',
    gridType: gridTypeOf(map.gridType),
    lightingEnabled: map.lightingEnabled ?? false,
    fogEnabled: map.fogEnabled ?? true,
    globalIllumination: map.globalIllumination ?? true,
    explorationEnabled: map.explorationEnabled ?? true,
  };
}

/** Whether two sets of the form's values hold the same in one field. */
const sameIn = (key: keyof MapValues, a: Partial<MapValues>, b: Partial<MapValues>): boolean =>
  key === 'scale' ? a.scale?.perCell === b.scale?.perCell && a.scale?.unit === b.scale?.unit : a[key] === b[key];

/** The edits the map is not saved with. One that says what the map is saved with is no change, and its field follows the map again. */
const unsavedEdits = (edits: Edits, saved: MapValues): Edits => {
  const left = { ...edits };
  for (const key of Object.keys(edits) as (keyof Edits)[]) {
    if (sameIn(key, edits, saved)) delete left[key];
  }
  return left;
};

/**
 * The fields whose value differs from what the map is saved with. The unit
 * and the scale go together when either is changed. One alone would be stored
 * beside the other as the server has it, which another tab may have saved a
 * moment ago: 10 ft picked here on a map now in metres would be 10 m.
 */
function changedFields(saved: MapValues, current: MapValues): UpdateMapRequest {
  const { scale, ...fields } = current;
  const changed: UpdateMapRequest = {};
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    if (!sameIn(key, saved, current)) Object.assign(changed, { [key]: fields[key] });
  }
  return sameIn('scale', saved, current) ? changed : { ...changed, distanceUnit: scale.unit, distancePerCell: scale.perCell };
}

/** What a save does, before it is made. The place for it stays in the page, so that a screen reader reads what comes into it. */
function Notice({ children }: { children: ReactNode }) {
  return (
    <div role="status">
      {children && <div className="mt-3 p-2.5 space-y-2 bg-warning/10 border border-warning/30 rounded-lg text-xs text-warning-ink">{children}</div>}
    </div>
  );
}

/** Edit Map, for as long as it is open on one map. */
export default function EditMapModal({ isOpen, ...form }: EditMapModalProps) {
  return isOpen ? <EditMapForm key={form.map.id} {...form} /> : null;
}

/**
 * The form holds only what the GM changed in it. Everything else it shows,
 * and all it compares a save with, is the map as it now is, which another of
 * the GM's screens or a script may change while it is open: a value sent from
 * an older copy would undo what they saved.
 */
function EditMapForm({ map, campaignId, onClose, onUpdated }: Omit<EditMapModalProps, 'isOpen'>) {
  const saved = useMemo(() => savedValues(map), [map]);
  const [edits, setEdits] = useState<Edits>({});
  const edit = (changed: Edits) => setEdits((before) => unsavedEdits({ ...before, ...changed }, saved));
  const {
    name, imageUrl: mapAssetId, width, height, gridSize, scale: chosenScale, diagonalRule, gridType,
    lightingEnabled, fogEnabled, globalIllumination, explorationEnabled,
  } = { ...saved, ...edits };

  // The Custom box was asked for, which shows it for a usual scale too.
  const [customScale, setCustomScale] = useState(false);
  const usual = scaleChoice(chosenScale);
  const scale: ScaleChoice = { ...usual, custom: customScale || usual.custom };
  const changeScale = ({ perCell, unit, custom }: ScaleChoice) => {
    setCustomScale(custom);
    edit({ scale: { perCell, unit } });
  };

  // The spirit layer picture the GM picked, sent only once its picker was
  // used: a map listed without one may have it all the same.
  const [spiritPicked, setSpiritPicked] = useState<{ id: string | null } | null>(null);
  const savedSpirit = extractAssetId(map.spiritLayerUrl);
  const spiritAssetId = spiritPicked ? spiritPicked.id : savedSpirit;

  // The picture picked in this window, which says itself whether it was drawn in CozyVTT.
  const [picked, setPicked] = useState<Asset | null>(null);
  const [picks, setPicks] = useState(0);
  // Line the grid up was ticked here, which starts the search for a grid.
  const [ticked, setTicked] = useState(false);
  const [asking, setAsking] = useState(false);
  const nameId = useId();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const words = mapFormWords(gridType, scale);

  // The picture under the grid. One drawn in CozyVTT is on its own squares
  // already, so lining it up is not offered; the picture the map is saved
  // with is asked about, and until that is known only a map that is lined up
  // shows the choice.
  const picture = useMapPicture(mapAssetId ? api.getAssetUrl(mapAssetId, 'maps') : null, picks);
  const savedDrawn = usePictureIsDrawn(map.imageUrl, campaignId);
  const newPicture = mapAssetId !== null && mapAssetId !== saved.imageUrl;
  const drawn = newPicture ? isDrawnPicture(picked, campaignId) : savedDrawn;
  const savedLie: SavedLie = useMemo(() => ({
    placement: placementOf(map), gridType: saved.gridType, pictureId: saved.imageUrl, mapSize: { width: saved.width, height: saved.height },
  }), [map, saved]);
  const lineUp = useLineUp({ picture, pictureId: mapAssetId, squaresAcross: width, gridType, drawn: drawn === true, saved: savedLie });
  const offersLineUp = mapAssetId !== null && (drawn === null ? lineUp.on : !drawn);
  const liningUp = offersLineUp && lineUp.on;
  const detection = useGridDetection(picture, offersLineUp && (newPicture || ticked), offersLineUp && gridType === 'square' ? lineUp.placement : null, lineUp.hasLines);

  /** The GM changed the picture, or how it lies, from what a map saved like this has. */
  const lieChanged = (from: MapValues, lie: SavedLie) =>
    (edits.imageUrl !== undefined && edits.imageUrl !== from.imageUrl)
    || lineUp.differsFrom(lie)
    || (!liningUp && (['width', 'height'] as const).some((key) => edits[key] !== undefined && edits[key] !== from[key]));

  // The map was changed elsewhere. What was saved there as the GM has it here
  // is theirs no longer: sent, it would undo a later change to the same field.
  // Where the picture, the size or the placement is another, or the kind of
  // grid a picture is lined up with, what the GM changed of them here stays
  // and they are told; else the form follows.
  const [followed, setFollowed] = useState({ map, saved, savedLie });
  const [elsewhere, setElsewhere] = useState<keyof typeof CHANGED_ELSEWHERE | null>(null);
  if (map !== followed.map) {
    setFollowed({ map, saved, savedLie });
    setEdits(unsavedEdits(edits, saved));
    if (spiritPicked?.id && spiritPicked.id === savedSpirit) setSpiritPicked(null);
    const regridded = savedLie.placement !== null && saved.gridType !== followed.saved.gridType;
    if (regridded || (['imageUrl', ...LAID_TOGETHER] as const).some((key) => !Object.is(saved[key], followed.saved[key]))) {
      setAsking(false);
      if (!lieChanged(followed.saved, followed.savedLie)) lineUp.reset(savedLie);
      else if (lieChanged(saved, savedLie)) {
        setElsewhere(saved.imageUrl !== followed.saved.imageUrl && edits.imageUrl === undefined ? 'picture' : 'lie');
      }
    }
  }
  const told = elsewhere === 'picture' ? !newPicture : elsewhere === 'lie' && lieChanged(saved, savedLie);

  // The size of the map, which a lined-up picture says. A map whose picture
  // is left as it was saved keeps the size it was saved with.
  const laid = placementFields(lineUp.placement);
  // The same numbers may put it elsewhere under another kind of grid.
  const moved = PLACEMENT.some((key) => laid[key] !== saved[key]) || movedByGridType(lineUp.placement, saved.gridType, gridType);
  const asSaved = lineUp.placement !== null && !newPicture && !moved;
  const size = !liningUp ? { width, height }
    : asSaved ? { width: saved.width, height: saved.height }
      : lineUp.squares ?? { width, height };
  const tooLarge = lineUp.tooLarge && !asSaved;
  const gridHint = gridSizeHint(gridType);
  const hexes = hexLinesLine(gridType, size);
  const laidOut = !liningUp || asSaved || (lineUp.squares !== null && !tooLarge && !lineUp.reading);

  const handleMapAssetSelect = (asset: Asset | null) => {
    edit({ imageUrl: asset?.id ?? null });
    setPicked(asset);
    if (picture.state === 'failed') setPicks((n) => n + 1); // the same picture again: ask for it again
  };

  const handleTick = () => {
    lineUp.tick(gridType === 'square' && !detection.settled ? detection.grid : null);
    setTicked(true);
  };

  const applyDetectedGrid = (found: GridDetectionResult) => {
    lineUp.apply(found);
    detection.settle();
  };

  const handleSpiritAssetSelect = (asset: Asset | null) => {
    setSpiritPicked(asset && asset.id === savedSpirit ? null : { id: asset?.id ?? null });
  };

  const canSubmit = !!mapAssetId && name.trim().length > 0 && !isSubmitting && laidOut;

  // What the save does to the map. The same picture lying otherwise takes
  // everything on the map with it, and another size covers the map with fog
  // again and forgets what was explored. Both are asked about first, the size
  // on every map: the form is not told what was revealed or explored.
  const wasLinedUp = saved.imageCellSize !== null;
  const from = { width: saved.width, height: saved.height };
  const bySquare = movedASquare(
    { ...from, gridType: saved.gridType, placement: savedLie.placement }, { ...size, gridType, placement: lineUp.placement }, picture.state === 'ready' ? picture : null,
  );
  const moves = { gridType, scale, from, to: size, bySquare };
  const movesContent = moved && !newPicture;
  const resized = !sameSquares(moves);
  const notices = !mapAssetId || !laidOut ? []
    : movesContent ? pictureMovesNotice(moves)
      : newPicture && (wasLinedUp || laid.imageCellSize !== null) ? newPictureNotice(moves, wasLinedUp)
        : resized ? [mapSizeNotice(moves)] : [];
  const question = movesContent ? pictureMovesQuestion(moves) : mapSizeQuestion(moves);

  const signedOut = useUnsavedWorkGuard(Object.keys(edits).length > 0 || spiritPicked !== null || lieChanged(saved, savedLie), { ofCampaign: true });

  const handleClose = useCallback(() => onClose(), [onClose]);

  const handleSubmit = () => {
    if (!canSubmit) return;
    if (movesContent || resized) setAsking(true);
    else void save();
  };

  const save = async () => {
    if (!canSubmit || !mapAssetId) return;
    setAsking(false);
    setIsSubmitting(true);
    setError(null);

    try {
      const current: MapValues = {
        name: name.trim(),
        imageUrl: mapAssetId,
        ...size,
        gridSize,
        ...laid,
        scale: chosenScale,
        diagonalRule,
        gridType,
        lightingEnabled,
        fogEnabled,
        globalIllumination,
        explorationEnabled,
      };
      const data: UpdateMapRequest = changedFields({ ...saved, name: saved.name.trim() }, current);
      // The map's size and how its picture lies under its grid go together,
      // as the unit and the scale do and for the same reason; and with a new
      // picture, or another kind of grid, on a map lined up before or now,
      // which the server then changes in one go.
      if (LAID_TOGETHER.some((key) => key in data) || (('imageUrl' in data || 'gridType' in data) && (wasLinedUp || laid.imageCellSize !== null))) {
        Object.assign(data, size, laid);
      }
      if (spiritPicked) data.spiritLayerUrl = spiritPicked.id;
      const updatedMap = await mapService.updateMap(campaignId, map.id, data);
      onUpdated(updatedMap);
      onClose();
    } catch (err: unknown) {
      if (saidByNotice(err)) return;
      setError(apiErrorMessage(err) || 'Failed to update map. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Cancel and the submit button, in the Modal's footer under the scrolling body.
  const footer = (
    <>
      <Button
        type="button"
        onClick={onClose}
        variant="secondary"
        disabled={isSubmitting}
      >
        Cancel
      </Button>
      <Button
        type="button"
        onClick={handleSubmit}
        busy={isSubmitting}
        disabled={!canSubmit && !isSubmitting}
        className="flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
        Save Changes
      </Button>
    </>
  );

  return (
    <>
    <Modal open onClose={handleClose} title="Edit Map" icon={MapPin} size="xl" closeDisabled={isSubmitting} fitViewport footer={footer}>
            {/* Body: it scrolls, between the header and the Modal's footer */}
            <div className="flex-1 min-h-0 -m-1 p-1 overflow-y-auto overscroll-contain space-y-6">
              <p className="text-xs text-ink-muted -mt-4 truncate">{map.name}</p>
              {signedOut && <SignedOutNotice className="mb-0" then="then come back and press Save Changes." />}
              {error && (
                <ErrorLine className="p-3 bg-danger/10 border border-danger/20 rounded-lg text-danger-ink text-sm">
                  {error}
                </ErrorLine>
              )}

              <AssetPicker
                label="Map Image"
                required
                type={AssetType.MAP}
                allowUpload={false}
                searchPlaceholder="Search maps..."
                emptyMessage="No map assets found. Upload a map image in the Asset Library first."
                selectedAssetId={mapAssetId}
                onSelect={handleMapAssetSelect}
              />

              <AssetPicker
                label="Spirit Layer Image (optional)"
                type={AssetType.MAP}
                allowUpload={false}
                searchPlaceholder="Search maps..."
                emptyMessage="No map assets found. Upload a map image in the Asset Library first."
                selectedAssetId={spiritAssetId}
                onSelect={handleSpiritAssetSelect}
              />

              <div>
                <label htmlFor={nameId} className="block text-sm font-medium text-stone-gray mb-1">
                  Map Name <span className="text-danger-ink">*</span>
                </label>
                <input
                  id={nameId}
                  type="text"
                  value={name}
                  onChange={(e) => edit({ name: e.target.value })}
                  placeholder="Map name..."
                  className="input-cozy"
                  maxLength={MAP_LIMITS.maxNameLength}
                />
              </div>

              {/* Two-column section: controls (left) + grid preview (right) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 items-start">

                {/* ── Left: Dimensions + Grid Settings ── */}
                <div className="space-y-6">

                  {/* Map Dimensions */}
                  <div>
                    <label className="block text-sm font-medium text-stone-gray mb-3">
                      Map Dimensions
                    </label>
                    <div className="space-y-3">
                      {offersLineUp && (
                        <MapLineUpField
                          lineUp={lineUp}
                          picture={picture}
                          map={size}
                          gridType={gridType}
                          scale={scale}
                          tooLarge={tooLarge}
                          onTick={handleTick}
                        />
                      )}
                      {!liningUp && (
                        <>
                          <MapDimensionField
                            label={words.width}
                            value={width}
                            onChange={(typed) => edit({ width: typed })}
                            min={MAP_LIMITS.minSide}
                            max={MAP_LIMITS.maxSide}
                          />
                          <MapDimensionField
                            label={words.height}
                            value={height}
                            onChange={(typed) => edit({ height: typed })}
                            min={MAP_LIMITS.minSide}
                            max={MAP_LIMITS.maxSide}
                          />
                        </>
                      )}
                      <MapDimensionField
                        label={words.cellSize}
                        value={gridSize}
                        onChange={(typed) => edit({ gridSize: typed })}
                        min={MAP_LIMITS.minGridSize}
                        max={MAP_LIMITS.maxGridSize}
                      />
                    </div>
                    {liningUp && gridHint && <p className="text-xs text-stone-gray mt-1">{gridHint}</p>}
                    {laidOut && hexes && <p className="text-xs text-stone-gray mt-2">{hexes}</p>}
                    {laidOut && (
                      <p className="text-xs text-stone-gray mt-2">
                        Canvas will be {size.width * gridSize}×{size.height * gridSize}px
                      </p>
                    )}
                    <Notice>{elsewhere && told && CHANGED_ELSEWHERE[elsewhere]}</Notice>
                    {/* The server moves what is on the map as it is saved. */}
                    <Notice>{notices.length > 0 && notices.map((notice) => <p key={notice}>{notice}</p>)}</Notice>
                  </div>

                  {/* Grid Settings */}
                  <div className="border border-moss-green/20 rounded-lg p-4 space-y-4 bg-moss-green/5">
                    <h3 className="text-sm font-medium text-brand-ink">Grid Settings</h3>

                    <div>
                      <MapGridTypeField value={gridType} onChange={(chosen) => edit({ gridType: chosen })} />
                      {/* The server moves the tokens as the map is saved. */}
                      <Notice>{tokensOnNewGrid(saved.gridType, gridType, movesContent)}</Notice>
                    </div>

                    <MapScaleField value={scale} onChange={changeScale} saved={saved.scale} hint={words.scaleHint} />

                    {gridType === 'square' && <MapDiagonalRuleField value={diagonalRule} onChange={(chosen) => edit({ diagonalRule: chosen })} scale={scale} />}
                  </div>
                </div>

                {/* ── Right: Grid Preview + Zoom ── */}
                <MapPreviewPanel
                  key={mapAssetId}
                  title={words.preview}
                  picture={picture}
                  {...size}
                  gridType={gridType}
                  placement={lineUp.placement}
                  liningUp={liningUp}
                  detection={detection}
                  onApply={applyDetectedGrid}
                />
              </div>

              {/* Lighting and fog: their own section under the grid and its
                  preview, so the preview stays beside the grid's settings. */}
              <div role="group" aria-labelledby="edit-map-lighting-fog" className="border-t border-stone-gray/20 pt-4 space-y-1">
                <h3 id="edit-map-lighting-fog" className="text-sm font-medium text-brand-ink">Lighting and Fog</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6">
                  <div>
                    {/* Dynamic Lighting */}
                    <div className="py-2">
                      <label className="touch-target flex items-center gap-3 cursor-pointer group">
                        <input
                          type="checkbox"
                          checked={lightingEnabled}
                          onChange={(e) => edit({ lightingEnabled: e.target.checked })}
                          className="w-4 h-4"
                          aria-label="Enable dynamic lighting"
                        />
                        <div>
                          <span className="text-sm text-stone-gray group-hover:text-brand-ink transition-colors">
                            Enable Dynamic Lighting
                          </span>
                          <p className="text-xs text-stone-gray">Raycasting visibility - players only see what their tokens can see through walls</p>
                        </div>
                      </label>
                    </div>
                    {/* Global Illumination */}
                    <div className="py-2">
                      <label className={`touch-target flex items-center gap-3 group ${lightingEnabled ? 'cursor-pointer' : 'opacity-50'}`}>
                        <input
                          type="checkbox"
                          checked={globalIllumination}
                          disabled={!lightingEnabled}
                          onChange={(e) => edit({ globalIllumination: e.target.checked })}
                          className="w-4 h-4"
                          aria-label="Global Illumination"
                        />
                        <div>
                          <span className="text-sm text-stone-gray group-hover:text-brand-ink transition-colors">
                            Global Illumination
                          </span>
                          <p className="text-xs text-stone-gray">Everything in line of sight is lit. Untick to make lights and darkvision matter</p>
                        </div>
                      </label>
                    </div>
                    {/* Explored memory */}
                    <div className="py-2">
                      <label className={`touch-target flex items-center gap-3 group ${lightingEnabled ? 'cursor-pointer' : 'opacity-50'}`}>
                        <input
                          type="checkbox"
                          checked={explorationEnabled}
                          disabled={!lightingEnabled}
                          onChange={(e) => edit({ explorationEnabled: e.target.checked })}
                          className="w-4 h-4"
                          aria-label="Remember explored areas"
                        />
                        <div>
                          <span className="text-sm text-stone-gray group-hover:text-brand-ink transition-colors">
                            Remember Explored Areas
                          </span>
                          <p className="text-xs text-stone-gray">Places a player has seen stay on their map, greyed, until they see them again</p>
                        </div>
                      </label>
                    </div>
                  </div>
                  <div>
                    {/* Fog of War */}
                    <div className="py-2">
                      <label className="touch-target flex items-center gap-3 cursor-pointer group">
                        <input
                          type="checkbox"
                          checked={fogEnabled}
                          onChange={(e) => edit({ fogEnabled: e.target.checked })}
                          className="w-4 h-4"
                          aria-label="Fog of war on this map"
                        />
                        <div>
                          <span className="text-sm text-stone-gray group-hover:text-brand-ink transition-colors">
                            Fog of War
                          </span>
                          <p className="text-xs text-stone-gray">Cover the map and reveal it by hand from the Fog panel. Off, players see the whole map (dynamic lighting still applies)</p>
                        </div>
                      </label>
                    </div>
                  </div>
                </div>
              </div>
            </div>

    </Modal>
    <ConfirmDialog
      isOpen={asking}
      title={question.title}
      message={question.message}
      confirmLabel={question.confirm}
      variant="warning"
      onConfirm={() => void save()}
      onCancel={() => setAsking(false)}
    />
    </>
  );
}
