// ============================================
// EditMapModal Component
// Modal for GMs to edit an existing campaign map
// ============================================

import { useState, useEffect, useCallback, useId, useRef } from 'react';
import { MapPin, Loader2, ZoomIn, ZoomOut, Sparkles } from 'lucide-react';
import { api } from '@/services/api';
import mapService from '@/services/map.service';
import type { Asset, CampaignMap, UpdateMapRequest } from '@/types';
import { AssetType } from '@/types';
import { diagonalRuleNote } from '@/constants/game-systems';
import type { GridType } from '@/utils/rules/mapGrid';
import AssetPicker from '@/components/assets/AssetPicker';
import { detectMapGrid, type GridDetectionResult } from '@/utils/detectMapGrid';
import { MAP_LIMITS } from '@/constants/mapLimits';
import { withinMapLimits, feetPerSquareWithinLimits } from '@/utils/mapSize';
import { diagonalStepCosts } from '@/utils/geometry';
import { Button, Modal } from '@/components/ui';
import { extractAssetId } from '@/utils/assetUrl';
import MapGridPreview from './MapGridPreview';
import MapDimensionField from './MapDimensionField';
import MapGridTypeField from './MapGridTypeField';
import { mapFormWords } from './mapFormWords';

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
  feetPerSquare: number;
  diagonalRule: 'flat' | 'alternating';
  gridType: GridType;
  lightingEnabled: boolean;
  fogEnabled: boolean;
  globalIllumination: boolean;
  explorationEnabled: boolean;
}

/** The line under each diagonal rule: the game systems whose default it is. */
const FLAT_RULE_NOTE = diagonalRuleNote('flat');
const ALTERNATING_RULE_NOTE = diagonalRuleNote('alternating');

/** The form's values for a map, with the same defaults the form fills in. */
function openedValues(map: CampaignMap): OpenedValues {
  return {
    name: map.name.trim(),
    imageUrl: extractAssetId(map.imageUrl),
    width: map.width,
    height: map.height,
    gridSize: map.gridSize,
    feetPerSquare: map.feetPerSquare ?? 5,
    diagonalRule: (map.diagonalRule as 'flat' | 'alternating') ?? 'flat',
    gridType: map.gridType ?? 'square',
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

export default function EditMapModal({
  isOpen,
  map,
  campaignId,
  onClose,
  onUpdated,
}: EditMapModalProps) {
  const [mapAssetId, setMapAssetId] = useState<string | null>(null);
  const [spiritAssetId, setSpiritAssetId] = useState<string | null>(null);
  const nameId = useId();
  const [name, setName] = useState('');
  const [width, setWidth] = useState(20);
  const [height, setHeight] = useState(20);
  const [gridSize, setGridSize] = useState(50);
  const [feetPreset, setFeetPreset] = useState<'5' | '10' | 'custom'>('5');
  const [feetCustom, setFeetCustom] = useState(5);
  const [diagonalRule, setDiagonalRule] = useState<'flat' | 'alternating'>('flat');
  const [gridType, setGridType] = useState<GridType>('square');
  const [lightingEnabled, setLightingEnabled] = useState(false);
  const [fogEnabled, setFogEnabled] = useState(true);
  const [globalIllumination, setGlobalIllumination] = useState(true);
  const [explorationEnabled, setExplorationEnabled] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Preview zoom (1 = fit-to-preview, higher zooms in)
  const [previewZoom, setPreviewZoom] = useState(1);

  // Auto-detected grid suggestion (only offered when the GM switches to a different image)
  const [detectedGrid, setDetectedGrid] = useState<GridDetectionResult | null>(null);
  const [isDetecting, setIsDetecting] = useState(false);

  const feetPerSquare = feetPreset === 'custom' ? feetCustom : parseInt(feetPreset);
  const words = mapFormWords(gridType, feetPerSquare);

  // What the form opened with, so a save sends only what the GM changed: a
  // field sent unchanged from a list entry that lacks it, or from an older
  // copy of the map, would overwrite the stored value.
  const opened = useRef<OpenedValues | null>(null);
  // The spirit layer picture is sent only once the GM has touched its picker.
  const spiritTouched = useRef(false);

  // Pre-fill fields from map prop whenever the modal opens
  useEffect(() => {
    if (isOpen && map) {
      opened.current = openedValues(map);
      spiritTouched.current = false;
      setName(map.name);
      setWidth(map.width);
      setHeight(map.height);
      setGridSize(map.gridSize);
      setMapAssetId(extractAssetId(map.imageUrl));
      setSpiritAssetId(extractAssetId(map.spiritLayerUrl));
      const fps = map.feetPerSquare ?? 5;
      if (fps === 5) setFeetPreset('5');
      else if (fps === 10) setFeetPreset('10');
      else { setFeetPreset('custom'); setFeetCustom(fps); }
      setDiagonalRule((map.diagonalRule as 'flat' | 'alternating') ?? 'flat');
      setGridType(map.gridType ?? 'square');
      setLightingEnabled(map.lightingEnabled ?? false);
      setFogEnabled(map.fogEnabled ?? true);
      setGlobalIllumination(map.globalIllumination ?? true);
      setExplorationEnabled(map.explorationEnabled ?? true);
      setPreviewZoom(1);
      setDetectedGrid(null);
      setIsDetecting(false);
      setError(null);
    }
  }, [isOpen, map]);

  // When the map image is swapped to a different one, attempt auto-detection
  // (Don't run on initial open — the existing settings are already correct)
  const initialAssetId = useRef<string | null>(null);
  useEffect(() => {
    if (!isOpen) { initialAssetId.current = null; return; }
    if (initialAssetId.current === null) {
      initialAssetId.current = mapAssetId; // record the pre-filled ID
      return;
    }
    if (!mapAssetId || mapAssetId === initialAssetId.current) {
      setDetectedGrid(null);
      return;
    }
    let cancelled = false;
    setIsDetecting(true);
    setDetectedGrid(null);
    detectMapGrid(api.getAssetUrl(mapAssetId, 'maps'))
      .then((result) => { if (!cancelled) setDetectedGrid(result); })
      .catch(() => { /* non-fatal */ })
      .finally(() => { if (!cancelled) setIsDetecting(false); });
    return () => { cancelled = true; };
  }, [mapAssetId, isOpen]);

  const handleMapAssetSelect = (asset: Asset | null) => {
    setMapAssetId(asset?.id ?? null);
    setPreviewZoom(1); // reset zoom when switching images
  };

  const applyDetectedGrid = () => {
    if (!detectedGrid) return;
    const fitted = withinMapLimits(detectedGrid);
    setWidth(fitted.width);
    setHeight(fitted.height);
    setGridSize(fitted.gridSize);
    setDetectedGrid(null);
  };

  const handleSpiritAssetSelect = (asset: Asset | null) => {
    spiritTouched.current = true;
    setSpiritAssetId(asset?.id ?? null);
  };

  const canSubmit = !!mapAssetId && name.trim().length > 0 && !isSubmitting;

  const handleClose = useCallback(() => onClose(), [onClose]);

  const handleSubmit = async () => {
    if (!canSubmit || !mapAssetId) return;
    setIsSubmitting(true);
    setError(null);

    try {
      const current: OpenedValues = {
        name: name.trim(),
        imageUrl: mapAssetId,
        width,
        height,
        gridSize,
        feetPerSquare,
        diagonalRule,
        gridType,
        lightingEnabled,
        fogEnabled,
        globalIllumination,
        explorationEnabled,
      };
      const data: UpdateMapRequest = changedFields(opened.current, current);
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

  // URL for the preview canvas — derived from the selected asset ID
  const previewImageUrl = mapAssetId ? api.getAssetUrl(mapAssetId, 'maps') : null;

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
                      <MapDimensionField
                        label={words.cellSize}
                        value={gridSize}
                        onChange={setGridSize}
                        min={MAP_LIMITS.minGridSize}
                        max={MAP_LIMITS.maxGridSize}
                      />
                    </div>
                    <p className="text-xs text-stone-gray/50 mt-2">
                      Canvas will be {width * gridSize}×{height * gridSize}px
                    </p>
                  </div>

                  {/* Grid Settings */}
                  <div className="border border-moss-green/20 rounded-lg p-4 space-y-4 bg-moss-green/5">
                    <h3 className="text-sm font-medium text-brand-ink">Grid Settings</h3>

                    <MapGridTypeField value={gridType} onChange={setGridType} />

                    {/* The server moves the tokens as the map is saved. */}
                    {gridType === 'square' && (map.gridType ?? 'square') !== 'square' && (
                      <p role="status" className="p-2.5 bg-warning/10 border border-warning/30 rounded-lg text-xs text-warning-ink">
                        Saving moves every token on this map to the nearest whole square. Two tokens that are close together may land on the same square.
                      </p>
                    )}

                    {/* Grid Scale */}
                    <div>
                      <label className="block text-xs font-medium text-stone-gray mb-2">Grid Scale</label>
                      <div className="flex gap-2 flex-wrap">
                        {(['5', '10'] as const).map((v) => (
                          <button
                            key={v}
                            type="button"
                            onClick={() => setFeetPreset(v)}
                            className={`px-3 py-1.5 rounded-lg text-sm transition-colors border ${
                              feetPreset === v
                                ? 'bg-moss-green text-brand-text border-moss-green'
                                : 'bg-paper-white text-stone-gray border-moss-green/30 hover:border-moss-green/60'
                            }`}
                          >
                            {v} ft
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setFeetPreset('custom')}
                          className={`px-3 py-1.5 rounded-lg text-sm transition-colors border ${
                            feetPreset === 'custom'
                              ? 'bg-moss-green text-brand-text border-moss-green'
                              : 'bg-paper-white text-stone-gray border-moss-green/30 hover:border-moss-green/60'
                          }`}
                        >
                          Custom
                        </button>
                        {feetPreset === 'custom' && (
                          <input
                            type="number"
                            value={feetCustom}
                            onChange={(e) => setFeetCustom(feetPerSquareWithinLimits(e.target.value))}
                            min={MAP_LIMITS.minFeetPerSquare}
                            max={MAP_LIMITS.maxFeetPerSquare}
                            className="input-cozy w-20"
                            placeholder="ft"
                          />
                        )}
                      </div>
                      <p className="text-xs text-stone-gray/50 mt-1">{words.scaleHint}</p>
                    </div>

                    {/* Diagonal Movement */}
                    <div>
                      <label className="block text-xs font-medium text-stone-gray mb-2">Diagonal Movement</label>
                      <div className="space-y-2">
                        <label className="flex items-start gap-3 cursor-pointer group">
                          <input
                            type="radio"
                            name="diagonalRule-edit"
                            value="flat"
                            checked={diagonalRule === 'flat'}
                            onChange={() => setDiagonalRule('flat')}
                            className="mt-0.5 accent-moss-green"
                          />
                          <div>
                            <span className="text-sm text-stone-gray group-hover:text-brand-ink transition-colors">
                              Flat - every square costs the same
                            </span>
                            {FLAT_RULE_NOTE && <p className="text-xs text-stone-gray/50">{FLAT_RULE_NOTE}</p>}
                          </div>
                        </label>
                        <label className="flex items-start gap-3 cursor-pointer group">
                          <input
                            type="radio"
                            name="diagonalRule-edit"
                            value="alternating"
                            checked={diagonalRule === 'alternating'}
                            onChange={() => setDiagonalRule('alternating')}
                            className="mt-0.5 accent-moss-green"
                          />
                          <div>
                            {/* At the Grid Scale chosen: 10/20/10/20 ft on 10 ft squares. */}
                            <span className="text-sm text-stone-gray group-hover:text-brand-ink transition-colors">
                              Alternating - {diagonalStepCosts(feetPerSquare, 'alternating').join('/')} ft diagonals
                            </span>
                            {ALTERNATING_RULE_NOTE && <p className="text-xs text-stone-gray/50">{ALTERNATING_RULE_NOTE}</p>}
                          </div>
                        </label>
                      </div>
                    </div>
                  </div>
                </div>

                {/* ── Right: Grid Preview + Zoom ── */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="block text-sm font-medium text-stone-gray">{words.preview}</label>
                    <div className="flex items-center gap-2">
                      {isDetecting && (
                        <span className="flex items-center gap-1 text-xs text-stone-gray/50">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          Analysing…
                        </span>
                      )}
                      <span className="text-xs text-stone-gray/50 tabular-nums">{previewZoom.toFixed(2)}×</span>
                    </div>
                  </div>

                  <MapGridPreview
                    imageUrl={previewImageUrl}
                    width={width}
                    height={height}
                    gridSize={gridSize}
                    gridType={gridType}
                    zoom={previewZoom}
                  />

                  {/* Zoom control */}
                  <div className="flex items-center gap-2">
                    <ZoomOut className="w-4 h-4 text-stone-gray/50 shrink-0" />
                    <input
                      type="range"
                      min="0.1"
                      max="4"
                      step="0.05"
                      value={previewZoom}
                      onChange={(e) => setPreviewZoom(parseFloat(e.target.value))}
                      className="flex-1 accent-moss-green cursor-pointer"
                      aria-label="Preview zoom level"
                    />
                    <ZoomIn className="w-4 h-4 text-stone-gray/50 shrink-0" />
                  </div>

                  {/* Auto-detect suggestion banner shown when the picture is changed, for a map of squares alone; kept for when Square is chosen again */}
                  {gridType === 'square' && detectedGrid && (
                    <div className="flex items-start gap-2 p-2.5 bg-warning/10 border border-warning/30 rounded-lg">
                      <Sparkles className="w-4 h-4 text-warning-ink shrink-0 mt-0.5" />
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-medium text-warning-ink">Grid detected</p>
                        <p className="text-xs text-warning-ink mt-0.5">
                          {detectedGrid.width}×{detectedGrid.height} squares · {detectedGrid.gridSize}px/sq
                          <span className="text-warning-ink ml-1">
                            ({Math.round(detectedGrid.confidence * 100)}% confidence)
                          </span>
                        </p>
                      </div>
                      <div className="flex gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={applyDetectedGrid}
                          className="text-xs px-2 py-1 bg-warning/15 border border-warning/30 text-warning-ink rounded-sm hover:bg-warning/25 transition-colors"
                        >
                          Apply
                        </button>
                        <button
                          type="button"
                          onClick={() => setDetectedGrid(null)}
                          className="text-xs px-2 py-1 text-warning-ink hover:text-warning-ink transition-colors"
                          aria-label="Dismiss suggestion"
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  )}

                  {gridType === 'square' && (
                    <p className="text-xs text-stone-gray/50 text-center leading-relaxed">
                      Zoom in to verify the grid aligns<br />with the lines on your map image.
                    </p>
                  )}
                </div>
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
  );
}
