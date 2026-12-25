// ============================================
// EditMapModal Component
// Modal for GMs to edit an existing campaign map
// ============================================

import { useState, useEffect, useCallback, useId, useRef } from 'react';
import { MapPin, Loader2 } from 'lucide-react';
import { api } from '@/services/api';
import mapService from '@/services/map.service';
import type { Asset, CampaignMap, UpdateMapRequest } from '@/types';
import { AssetType } from '@/types';
import { gridTypeOf, mapScale, type DistanceUnit, type GridType } from '@/utils/rules/mapGrid';
import AssetPicker from '@/components/assets/AssetPicker';
import { MAP_LIMITS } from '@/constants/mapLimits';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import { Button, Modal } from '@/components/ui';
import { extractAssetId } from '@/utils/assetUrl';
import { hasGridLines } from './map/coords';
import { isDrawnPicture, usePictureIsDrawn } from './map/paint/mapPicture';
import { placementFields, placementOf } from './map/picturePlacement';
import MapPreviewPanel from './MapPreviewPanel';
import MapLineUpField from './MapLineUpField';
import { useGridDetection } from './useGridDetection';
import { useLineUp } from './useLineUp';
import { useMapPicture } from './useMapPicture';
import MapDimensionField from './MapDimensionField';
import MapGridTypeField from './MapGridTypeField';
import MapScaleField from './MapScaleField';
import MapDiagonalRuleField from './MapDiagonalRuleField';
import { GRID_SIZE_HINT, mapFormWords, newPictureNotice, pictureMovesNotice, pictureMovesQuestion } from './mapFormWords';
import { STARTING_CHOICE, scaleChoice } from './mapScaleChoice';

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

/** The fields the form edits, as it shows them. */
interface OpenedValues {
  name: string;
  imageUrl: string | null;
  width: number;
  height: number;
  gridSize: number;
  imageCellSize: number | null;
  imageOffsetX: number;
  imageOffsetY: number;
  distanceUnit: DistanceUnit;
  distancePerCell: number;
  diagonalRule: 'flat' | 'alternating';
  gridType: GridType;
  lightingEnabled: boolean;
  fogEnabled: boolean;
  globalIllumination: boolean;
  explorationEnabled: boolean;
}

/** The form's values for a map, with the same defaults the form fills in. */
function openedValues(map: CampaignMap): OpenedValues {
  const { perCell, unit } = mapScale(map);
  return {
    name: map.name.trim(),
    imageUrl: extractAssetId(map.imageUrl),
    width: map.width,
    height: map.height,
    gridSize: map.gridSize,
    ...placementFields(placementOf(map)),
    distanceUnit: unit,
    distancePerCell: perCell,
    diagonalRule: (map.diagonalRule as 'flat' | 'alternating') ?? 'flat',
    gridType: gridTypeOf(map.gridType),
    lightingEnabled: map.lightingEnabled ?? false,
    fogEnabled: map.fogEnabled ?? true,
    globalIllumination: map.globalIllumination ?? true,
    explorationEnabled: map.explorationEnabled ?? true,
  };
}

/** The fields whose value differs from what the form opened with; all of them if that is unknown. */
function changedFields(opened: OpenedValues | null, current: OpenedValues): UpdateMapRequest {
  const changed: UpdateMapRequest = {};
  for (const key of Object.keys(current) as (keyof OpenedValues)[]) {
    if (!opened || opened[key] !== current[key]) Object.assign(changed, { [key]: current[key] });
  }
  return changed;
}

/** How the picture lies under the grid, and how many squares the map has: each is worked out from the others. */
const LAID_TOGETHER = ['width', 'height', 'imageCellSize', 'imageOffsetX', 'imageOffsetY'] as const satisfies readonly (keyof OpenedValues)[];
const PLACEMENT = ['imageCellSize', 'imageOffsetX', 'imageOffsetY'] as const satisfies readonly (keyof OpenedValues)[];

export default function EditMapModal({
  isOpen,
  map,
  campaignId,
  onClose,
  onUpdated,
}: EditMapModalProps) {
  const [mapAssetId, setMapAssetId] = useState<string | null>(null);
  // The picture picked in this window, which says itself whether it was drawn in CozyVTT.
  const [picked, setPicked] = useState<Asset | null>(null);
  const [picks, setPicks] = useState(0);
  // Line the grid up was ticked here, which starts the search for a grid.
  const [ticked, setTicked] = useState(false);
  const [asking, setAsking] = useState(false);
  const [spiritAssetId, setSpiritAssetId] = useState<string | null>(null);
  const nameId = useId();
  const [name, setName] = useState('');
  const [width, setWidth] = useState(20);
  const [height, setHeight] = useState(20);
  const [gridSize, setGridSize] = useState(50);
  const [scale, setScale] = useState(STARTING_CHOICE);
  const [diagonalRule, setDiagonalRule] = useState<'flat' | 'alternating'>('flat');
  const [gridType, setGridType] = useState<GridType>('square');
  const [lightingEnabled, setLightingEnabled] = useState(false);
  const [fogEnabled, setFogEnabled] = useState(true);
  const [globalIllumination, setGlobalIllumination] = useState(true);
  const [explorationEnabled, setExplorationEnabled] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const words = mapFormWords(gridType, scale);

  // What the form opened with, so a save sends only what the GM changed: a
  // field sent unchanged from a list entry that lacks it, or from an older
  // copy of the map, would overwrite the stored value.
  const [opened, setOpened] = useState<OpenedValues | null>(null);
  // The spirit layer picture is sent only once the GM has touched its picker.
  const spiritTouched = useRef(false);

  // The picture under the grid. One drawn in CozyVTT is on its own squares
  // already, so lining it up is not offered; the picture the map is saved
  // with is asked about, and until that is known only a map that is lined up
  // shows the choice.
  const picture = useMapPicture(isOpen && mapAssetId ? api.getAssetUrl(mapAssetId, 'maps') : null, picks);
  const savedDrawn = usePictureIsDrawn(isOpen ? map.imageUrl : null, campaignId);
  const newPicture = opened !== null && mapAssetId !== null && mapAssetId !== opened.imageUrl;
  const drawn = newPicture ? isDrawnPicture(picked, campaignId) : savedDrawn;
  const lineUp = useLineUp({ picture, pictureId: mapAssetId, squaresAcross: width, drawn: drawn === true });
  const { reset: resetLineUp } = lineUp;
  const offersLineUp = mapAssetId !== null && (drawn === null ? lineUp.on : !drawn);
  const liningUp = offersLineUp && lineUp.on;
  const detection = useGridDetection(picture, offersLineUp && (newPicture || ticked));

  // The size of the map, which a lined-up picture says. A map whose picture
  // is left as it was saved keeps the size it was saved with.
  const laid = placementFields(lineUp.placement);
  const moved = opened !== null && PLACEMENT.some((key) => laid[key] !== opened[key]);
  const asSaved = opened !== null && lineUp.placement !== null && !newPicture && !moved;
  const size = !liningUp ? { width, height }
    : asSaved ? { width: opened.width, height: opened.height }
      : lineUp.squares ?? { width, height };
  const tooLarge = lineUp.tooLarge && !asSaved;
  const laidOut = !liningUp || asSaved || (lineUp.squares !== null && !tooLarge && !lineUp.reading);

  // Pre-fill fields from map prop whenever the modal opens
  useEffect(() => {
    if (isOpen && map) {
      setOpened(openedValues(map));
      setPicked(null);
      setTicked(false);
      setAsking(false);
      resetLineUp(placementOf(map), extractAssetId(map.imageUrl), { width: map.width, height: map.height });
      spiritTouched.current = false;
      setName(map.name);
      setWidth(map.width);
      setHeight(map.height);
      setGridSize(map.gridSize);
      setMapAssetId(extractAssetId(map.imageUrl));
      setSpiritAssetId(extractAssetId(map.spiritLayerUrl));
      setScale(scaleChoice(mapScale(map)));
      setDiagonalRule((map.diagonalRule as 'flat' | 'alternating') ?? 'flat');
      setGridType(gridTypeOf(map.gridType));
      setLightingEnabled(map.lightingEnabled ?? false);
      setFogEnabled(map.fogEnabled ?? true);
      setGlobalIllumination(map.globalIllumination ?? true);
      setExplorationEnabled(map.explorationEnabled ?? true);
      setError(null);
    }
  }, [isOpen, map, resetLineUp]);

  const handleMapAssetSelect = (asset: Asset | null) => {
    setMapAssetId(asset?.id ?? null);
    setPicked(asset);
    if (picture.state === 'failed') setPicks((n) => n + 1); // the same picture again: ask for it again
  };

  const handleTick = () => {
    const found = hasGridLines(gridType) && !detection.settled ? detection.grid : null;
    lineUp.tick(found?.cellSize ?? null);
    setTicked(true);
  };

  const applyDetectedGrid = (cellSize: number) => {
    lineUp.apply(cellSize);
    detection.settle();
  };

  const handleSpiritAssetSelect = (asset: Asset | null) => {
    spiritTouched.current = true;
    setSpiritAssetId(asset?.id ?? null);
  };

  const canSubmit = !!mapAssetId && name.trim().length > 0 && !isSubmitting && laidOut;

  // What the save does to the map. The same picture lying otherwise takes
  // everything on the map with it, and that is asked about first.
  const wasLinedUp = opened !== null && opened.imageCellSize !== null;
  const moves = opened && { gridType, scale, from: { width: opened.width, height: opened.height }, to: size };
  const movesContent = moved && !newPicture;
  const notices = !moves || !mapAssetId || !laidOut ? []
    : movesContent ? pictureMovesNotice(moves)
      : newPicture && (wasLinedUp || laid.imageCellSize !== null) ? newPictureNotice(moves, wasLinedUp) : [];
  const question = moves && pictureMovesQuestion(moves);

  const handleClose = useCallback(() => onClose(), [onClose]);

  const handleSubmit = () => {
    if (!canSubmit) return;
    if (movesContent) setAsking(true);
    else void save();
  };

  const save = async () => {
    if (!canSubmit || !mapAssetId) return;
    setAsking(false);
    setIsSubmitting(true);
    setError(null);

    try {
      const current: OpenedValues = {
        name: name.trim(),
        imageUrl: mapAssetId,
        ...size,
        gridSize,
        ...laid,
        distanceUnit: scale.unit,
        distancePerCell: scale.perCell,
        diagonalRule,
        gridType,
        lightingEnabled,
        fogEnabled,
        globalIllumination,
        explorationEnabled,
      };
      const data: UpdateMapRequest = changedFields(opened, current);
      // The unit and the scale go together when either is changed. One alone
      // would be stored beside the other as the server has it, which another
      // tab may have saved since this form was opened: 10 ft picked here on a
      // map now in metres would be 10 m.
      if ('distanceUnit' in data || 'distancePerCell' in data) {
        data.distanceUnit = scale.unit;
        data.distancePerCell = scale.perCell;
      }
      // So do the map's size and how its picture lies under its grid, for the
      // same reason; and with a new picture on a map lined up before or now,
      // which the server then changes in one go.
      if (LAID_TOGETHER.some((key) => key in data) || ('imageUrl' in data && (wasLinedUp || laid.imageCellSize !== null))) {
        Object.assign(data, size, laid);
      }
      if (spiritTouched.current) data.spiritLayerUrl = spiritAssetId ?? null;
      const updatedMap = await mapService.updateMap(campaignId, map.id, data);
      onUpdated(updatedMap);
      onClose();
    } catch (err: unknown) {
      setError(
        (err as { response?: { data?: { message?: string } } }).response?.data?.message ||
          'Failed to update map. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!isOpen) return null;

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
        disabled={!canSubmit}
        className="flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
        Save Changes
      </Button>
    </>
  );

  return (
    <>
    <Modal open={isOpen} onClose={handleClose} title="Edit Map" icon={MapPin} size="xl" closeDisabled={isSubmitting} fitViewport footer={footer}>
            {/* Body: it scrolls, between the header and the Modal's footer */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-6">
              <p className="text-xs text-ink-muted -mt-4 truncate">{map.name}</p>
              {error && (
                <div role="alert" className="p-3 bg-danger/10 border border-danger/20 rounded-lg text-danger-ink text-sm">
                  {error}
                </div>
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
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Map name..."
                  className="input-cozy"
                  maxLength={100}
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
                            onChange={setWidth}
                            min={MAP_LIMITS.minSide}
                            max={MAP_LIMITS.maxSide}
                          />
                          <MapDimensionField
                            label={words.height}
                            value={height}
                            onChange={setHeight}
                            min={MAP_LIMITS.minSide}
                            max={MAP_LIMITS.maxSide}
                          />
                        </>
                      )}
                      <MapDimensionField
                        label={words.cellSize}
                        value={gridSize}
                        onChange={setGridSize}
                        min={MAP_LIMITS.minGridSize}
                        max={MAP_LIMITS.maxGridSize}
                      />
                    </div>
                    {liningUp && hasGridLines(gridType) && <p className="text-xs text-stone-gray/50 mt-1">{GRID_SIZE_HINT}</p>}
                    {laidOut && (
                      <p className="text-xs text-stone-gray/50 mt-2">
                        Canvas will be {size.width * gridSize}×{size.height * gridSize}px
                      </p>
                    )}
                    {/* The server moves what is on the map as it is saved. */}
                    {notices.length > 0 && (
                      <div role="status" className="mt-3 p-2.5 space-y-2 bg-warning/10 border border-warning/30 rounded-lg text-xs text-warning-ink">
                        {notices.map((notice) => <p key={notice}>{notice}</p>)}
                      </div>
                    )}
                  </div>

                  {/* Grid Settings */}
                  <div className="border border-moss-green/20 rounded-lg p-4 space-y-4 bg-moss-green/5">
                    <h3 className="text-sm font-medium text-brand-ink">Grid Settings</h3>

                    <MapGridTypeField value={gridType} onChange={setGridType} />

                    {/* The server moves the tokens as the map is saved. */}
                    {gridType === 'square' && gridTypeOf(map.gridType) !== 'square' && (
                      <p role="status" className="p-2.5 bg-warning/10 border border-warning/30 rounded-lg text-xs text-warning-ink">
                        Saving moves every token on this map to the nearest whole square. Two tokens that are close together may land on the same square.
                      </p>
                    )}

                    <MapScaleField value={scale} onChange={setScale} saved={mapScale(map)} hint={words.scaleHint} />

                    {gridType === 'square' && <MapDiagonalRuleField value={diagonalRule} onChange={setDiagonalRule} scale={scale} />}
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
                      <label className="flex items-center gap-3 cursor-pointer group">
                        <input
                          type="checkbox"
                          checked={lightingEnabled}
                          onChange={(e) => setLightingEnabled(e.target.checked)}
                          className="w-4 h-4 accent-moss-green"
                          aria-label="Enable dynamic lighting"
                        />
                        <div>
                          <span className="text-sm text-stone-gray group-hover:text-brand-ink transition-colors">
                            Enable Dynamic Lighting
                          </span>
                          <p className="text-xs text-stone-gray/50">Raycasting visibility - players only see what their tokens can see through walls</p>
                        </div>
                      </label>
                    </div>
                    {/* Global Illumination */}
                    <div className="py-2">
                      <label className={`flex items-center gap-3 group ${lightingEnabled ? 'cursor-pointer' : 'opacity-50'}`}>
                        <input
                          type="checkbox"
                          checked={globalIllumination}
                          disabled={!lightingEnabled}
                          onChange={(e) => setGlobalIllumination(e.target.checked)}
                          className="w-4 h-4 accent-moss-green"
                          aria-label="Global Illumination"
                        />
                        <div>
                          <span className="text-sm text-stone-gray group-hover:text-brand-ink transition-colors">
                            Global Illumination
                          </span>
                          <p className="text-xs text-stone-gray/50">Everything in line of sight is lit. Untick to make lights and darkvision matter</p>
                        </div>
                      </label>
                    </div>
                    {/* Explored memory */}
                    <div className="py-2">
                      <label className={`flex items-center gap-3 group ${lightingEnabled ? 'cursor-pointer' : 'opacity-50'}`}>
                        <input
                          type="checkbox"
                          checked={explorationEnabled}
                          disabled={!lightingEnabled}
                          onChange={(e) => setExplorationEnabled(e.target.checked)}
                          className="w-4 h-4 accent-moss-green"
                          aria-label="Remember explored areas"
                        />
                        <div>
                          <span className="text-sm text-stone-gray group-hover:text-brand-ink transition-colors">
                            Remember Explored Areas
                          </span>
                          <p className="text-xs text-stone-gray/50">Places a player has seen stay on their map, greyed, until they see them again</p>
                        </div>
                      </label>
                    </div>
                  </div>
                  <div>
                    {/* Fog of War */}
                    <div className="py-2">
                      <label className="flex items-center gap-3 cursor-pointer group">
                        <input
                          type="checkbox"
                          checked={fogEnabled}
                          onChange={(e) => setFogEnabled(e.target.checked)}
                          className="w-4 h-4 accent-moss-green"
                          aria-label="Fog of war on this map"
                        />
                        <div>
                          <span className="text-sm text-stone-gray group-hover:text-brand-ink transition-colors">
                            Fog of War
                          </span>
                          <p className="text-xs text-stone-gray/50">Cover the map and reveal it by hand from the Fog panel. Off, players see the whole map (dynamic lighting still applies)</p>
                        </div>
                      </label>
                    </div>
                  </div>
                </div>
              </div>
            </div>

    </Modal>
    {question && (
      <ConfirmDialog
        isOpen={asking}
        title={question.title}
        message={question.message}
        confirmLabel={question.confirm}
        variant="warning"
        onConfirm={() => void save()}
        onCancel={() => setAsking(false)}
      />
    )}
    </>
  );
}
