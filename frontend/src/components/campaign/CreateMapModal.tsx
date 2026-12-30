// ============================================
// CreateMapModal Component
// Modal for GMs to create a new campaign map: from a picture, or drawn in
// CozyVTT (Draw a map), which starts as a blank picture of the size and
// colour chosen (map/paint/drawnMapSize.ts)
// ============================================

import { useState, useEffect, useCallback, useId } from 'react';
import { MapPin, Loader2 } from 'lucide-react';
import { api } from '@/services/api';
import mapService from '@/services/map.service';
import type { Asset, CampaignMap, CreateMapRequest } from '@/types';
import { AssetType } from '@/types';
import { newMapSettings } from '@/constants/game-systems';
import type { GridType } from '@/utils/rules/mapGrid';
import AssetPicker from '@/components/assets/AssetPicker';
import SignedOutNotice from '@/components/common/SignedOutNotice';
import { useUnsavedWorkGuard } from '@/hooks/useUnsavedWorkGuard';
import { MAP_LIMITS } from '@/constants/mapLimits';
import type { GridDetectionResult } from '@/utils/detectMapGrid';
import { gridSizeNearest } from '@/utils/mapSize';
import { Button, Modal } from '@/components/ui';
import { apiErrorMessage, errorSummary } from '@/utils/errors';
import { saidByNotice } from '@/utils/signedOut';
import { DRAWN_MAP_BACKGROUND, DRAWN_MAP_GRID_SIZE, drawnPictureSize, drawnSizeNote } from './map/paint/drawnMapSize';
import { blankPicture, pictureToPng, releaseCanvas } from './map/paint/blankPicture';
import { PAINT_COLOURS, pickedColour } from './map/paint/paintColours';
import { DrawnPictureRefused, uploadDrawnPicture } from '@/services/drawnPicture';
import { isDrawnPicture } from './map/paint/mapPicture';
import { STRETCHED, placementFields } from './map/picturePlacement';
import MapPreviewPanel from './MapPreviewPanel';
import MapLineUpField from './MapLineUpField';
import { useGridDetection } from './useGridDetection';
import { useLineUp } from './useLineUp';
import { useMapPicture } from './useMapPicture';
import MapDimensionField from './MapDimensionField';
import MapGridTypeField from './MapGridTypeField';
import MapScaleField from './MapScaleField';
import MapDiagonalRuleField from './MapDiagonalRuleField';
import { gridSizeHint, hexLinesLine, mapFormWords } from './mapFormWords';
import { STARTING_CHOICE } from './mapScaleChoice';
import ErrorLine from '@/components/common/ErrorLine';
import { PICKER, PICKER_CHOSEN, SWATCH, SWATCH_CHOSEN } from '@/components/common/swatch';
import { CHOICE, CHOICE_FILLED } from '@/components/common/choice';

interface CreateMapModalProps {
  isOpen: boolean;
  campaignId: string;
  /** The campaign's game system, which decides what the map starts with (newMapSettings). */
  gameSystem: string | null;
  onClose: () => void;
  /** The map made, and for a drawn map the picture uploaded for it. */
  onCreated: (map: CampaignMap, drawnPicture?: Asset) => void;
}

/** What a browser that made no PNG of the blank picture is told. */
const NO_PICTURE_MADE = "This browser could not make the map's picture. Choose fewer squares and try again.";

const count = (n: number) => n.toLocaleString('en-US');

// ============================================
// CreateMapModal
// ============================================

export default function CreateMapModal({
  isOpen,
  campaignId,
  gameSystem,
  onClose,
  onCreated,
}: CreateMapModalProps) {
  const { gridType: startingGridType, diagonalRule: startingDiagonalRule } = newMapSettings(gameSystem);
  // From a picture, or drawn in CozyVTT.
  const [making, setMaking] = useState<'picture' | 'drawing'>('picture');
  const drawing = making === 'drawing';
  // A drawn map's pixels per square and colour.
  const [detail, setDetail] = useState(DRAWN_MAP_GRID_SIZE);
  const [background, setBackground] = useState(DRAWN_MAP_BACKGROUND);

  // Asset selection
  const [mapAsset, setMapAsset] = useState<Asset | null>(null);
  const mapAssetId = mapAsset?.id ?? null;
  const [picks, setPicks] = useState(0);
  const [spiritAssetId, setSpiritAssetId] = useState<string | null>(null);

  // Map metadata
  const nameId = useId();
  const [name, setName] = useState('');
  const [width, setWidth] = useState(20);
  const [height, setHeight] = useState(20);
  const [gridSize, setGridSize] = useState(50);
  const [scale, setScale] = useState(STARTING_CHOICE);
  const [diagonalRule, setDiagonalRule] = useState<'flat' | 'alternating'>(startingDiagonalRule);
  const [gridType, setGridType] = useState<GridType>(startingGridType);

  const words = mapFormWords(gridType, scale);

  // Submit state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The picture under the grid. One drawn in CozyVTT is on its own squares already.
  const picture = useMapPicture(mapAssetId ? api.getAssetUrl(mapAssetId, 'maps') : null, picks);
  const drawnPicture = isDrawnPicture(mapAsset, campaignId);
  const offersLineUp = !drawing && mapAssetId !== null && !drawnPicture;
  const lineUp = useLineUp({ picture, pictureId: mapAssetId, squaresAcross: width, gridType, drawn: drawnPicture });
  const detection = useGridDetection(picture, offersLineUp, offersLineUp && gridType === 'square' ? lineUp.placement : null, lineUp.hasLines);
  const { reset: resetLineUp } = lineUp;
  const { reset: resetDetection } = detection;
  const liningUp = offersLineUp && lineUp.on;
  const placement = liningUp ? lineUp.placement : STRETCHED;
  // A lined-up picture says how many squares its map has.
  const size = (liningUp && lineUp.squares) || { width, height };
  const linedUp = placement !== null && lineUp.squares !== null && !lineUp.tooLarge && !lineUp.reading;
  const gridHint = gridSizeHint(gridType);
  const hexes = hexLinesLine(gridType, size);

  // Reset all state when the modal closes
  useEffect(() => {
    if (!isOpen) {
      setMaking('picture');
      setDetail(DRAWN_MAP_GRID_SIZE);
      setBackground(DRAWN_MAP_BACKGROUND);
      setMapAsset(null);
      resetLineUp(null);
      resetDetection();
      setSpiritAssetId(null);
      setName('');
      setWidth(20);
      setHeight(20);
      setGridSize(50);
      setScale(STARTING_CHOICE);
      setDiagonalRule(startingDiagonalRule);
      setGridType(startingGridType);
      setError(null);
    }
  }, [isOpen, startingDiagonalRule, startingGridType, resetLineUp, resetDetection]);

  const handleMapAssetSelect = (asset: Asset | null) => {
    setMapAsset(asset);
    if (picture.state === 'failed') setPicks((n) => n + 1); // the same picture again: ask for it again
  };

  const handleTick = () => {
    lineUp.tick(gridType === 'square' && !detection.settled ? detection.grid : null);
  };

  const applyDetectedGrid = (found: GridDetectionResult) => {
    lineUp.apply(found);
    setGridSize(gridSizeNearest(found.cellSize));
    detection.settle();
  };

  const handleSpiritAssetSelect = (asset: Asset | null) => {
    setSpiritAssetId(asset?.id ?? null);
  };

  // The picture a drawn map is made with, and what the window says of it.
  const drawnSize = drawnPictureSize(width, height, detail);
  const drawnNote = drawnSizeNote(drawnSize);

  const canSubmit = (drawing ? drawnSize.fits : !!mapAssetId && (!liningUp || linedUp)) && name.trim().length > 0 && !isSubmitting;

  const signedOut = useUnsavedWorkGuard(isOpen && (name.trim() !== '' || mapAsset !== null), { ofCampaign: true });

  const handleClose = useCallback(() => onClose(), [onClose]);

  /**
   * Draw a map: make the blank picture, upload it into the campaign's
   * library tagged DRAWN_MAP_TAG, then create the map at the pixels per square
   * it is painted at. The picture is one pixel a square, which the map
   * stretches over its grid: one the painted size would be made, sent and
   * decoded for nothing until something is painted, and Paint makes its
   * own at the map's size. A map the server refuses takes its picture with
   * it.
   */
  const handleDraw = async () => {
    if (!canSubmit || !drawnSize.fits) return;
    setIsSubmitting(true);
    setError(null);
    let uploaded: Asset | null = null;
    try {
      const canvas = blankPicture(width, height, background);
      const png = canvas ? await pictureToPng(canvas) : null;
      if (canvas) releaseCanvas(canvas);
      if (!png) {
        setError(NO_PICTURE_MADE);
        return;
      }
      uploaded = await uploadDrawnPicture(png, campaignId);
      const map = await mapService.createMap(campaignId, {
        name: name.trim(),
        imageUrl: uploaded.id,
        width,
        height,
        gridSize: drawnSize.pixelsPerSquare,
        distanceUnit: scale.unit,
        distancePerCell: scale.perCell,
        diagonalRule,
        gridType,
        drawnBackground: background,
      });
      onCreated(map, uploaded);
      onClose();
    } catch (err: unknown) {
      if (uploaded) {
        const left = uploaded.id;
        // Without force: a picture something else has come to use stays.
        void api.deleteAsset(left).catch((cleanup: unknown) => {
          console.warn('[CreateMapModal] Could not delete the picture of a map not made:', errorSummary(cleanup));
        });
      }
      if (saidByNotice(err)) return;
      setError(err instanceof DrawnPictureRefused ? err.message : apiErrorMessage(err) || 'Failed to create map. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async () => {
    if (drawing) {
      await handleDraw();
      return;
    }
    if (!canSubmit || !mapAssetId) return;
    setIsSubmitting(true);
    setError(null);

    try {
      const data: CreateMapRequest = {
        name: name.trim(),
        imageUrl: mapAssetId,
        ...size,
        gridSize,
        ...(placement ? placementFields(placement) : {}),
        distanceUnit: scale.unit,
        distancePerCell: scale.perCell,
        diagonalRule,
        gridType,
        ...(spiritAssetId ? { spiritLayerUrl: spiritAssetId } : {}),
      };
      const map = await mapService.createMap(campaignId, data);
      onCreated(map);
      onClose();
    } catch (err: unknown) {
      if (saidByNotice(err)) return;
      setError(
        apiErrorMessage(err) ||
          'Failed to create map. Please try again.'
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
        busy={isSubmitting}
        disabled={!canSubmit && !isSubmitting}
        className="flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
      >
        {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
        Create Map
      </Button>
    </>
  );

  return (
    <Modal open={isOpen} onClose={handleClose} title="Create Map" icon={MapPin} size="xl" closeDisabled={isSubmitting} fitViewport footer={footer}>
            {/* Body: it scrolls, between the header and the Modal's footer */}
            <div className="flex-1 min-h-0 -m-1 p-1 overflow-y-auto overscroll-contain space-y-6">
              {signedOut && <SignedOutNotice className="mb-0" kept="What you chose is still here, but the map can't be made until you sign in again." then="then come back and press Create Map." />}

              {/* Error */}
              {error && (
                <ErrorLine className="p-3 bg-danger/10 border border-danger/20 rounded-lg text-danger-ink text-sm">
                  {error}
                </ErrorLine>
              )}

              {/* A picture, or a map drawn here. */}
              <div role="group" aria-label="How to make the map" className="flex gap-2 flex-wrap">
                {([['picture', 'Use a picture'], ['drawing', 'Draw a map']] as const).map(([way, label]) => (
                  <button
                    key={way}
                    type="button"
                    aria-pressed={making === way}
                    onClick={() => setMaking(way)}
                    className={`touch-target px-3 py-1.5 rounded-lg text-sm transition-colors border ${
                      making === way
                        ? CHOICE_FILLED
                        : `${CHOICE} bg-paper-white`
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Map Image. Upload New offers the GM's personal library,
                  selected at first, or the campaign's. Either way players
                  see the picture only once a map using it is on screen; a
                  campaign picture stays with the table if the GM leaves. */}
              {!drawing && (<>
              <AssetPicker
                label="Map Image"
                required
                type={AssetType.MAP}
                searchPlaceholder="Search maps..."
                emptyMessage="No map assets found. Upload a map image to get started."
                selectedAssetId={mapAssetId}
                onSelect={handleMapAssetSelect}
                campaignOption={campaignId}
              />

              {/* Spirit Layer, uploaded the same way */}
              <AssetPicker
                label="Spirit Layer Image (optional)"
                type={AssetType.MAP}
                searchPlaceholder="Search maps..."
                emptyMessage="No map assets found. Upload a map image to get started."
                selectedAssetId={spiritAssetId}
                onSelect={handleSpiritAssetSelect}
                campaignOption={campaignId}
              />
              </>)}

              {/* Map Name */}
              <div>
                <label htmlFor={nameId} className="block text-sm font-medium text-stone-gray mb-1">
                  Map Name <span className="text-danger-ink">*</span>
                </label>
                <input
                  id={nameId}
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Tavern Interior, World Map..."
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
                          tooLarge={lineUp.tooLarge}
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
                      {drawing ? (
                        <MapDimensionField
                          label="Detail (pixels per square)"
                          value={detail}
                          onChange={setDetail}
                          min={MAP_LIMITS.minGridSize}
                          max={MAP_LIMITS.maxGridSize}
                        />
                      ) : (
                        <MapDimensionField
                          label={words.cellSize}
                          value={gridSize}
                          onChange={setGridSize}
                          min={MAP_LIMITS.minGridSize}
                          max={MAP_LIMITS.maxGridSize}
                        />
                      )}
                    </div>
                    {hexes && (drawing || !liningUp || linedUp) && <p className="text-xs text-stone-gray mt-2">{hexes}</p>}
                    {drawing ? (
                      <>
                        {drawnSize.fits && (
                          <p className="text-xs text-stone-gray mt-2">
                            It is painted at {count(drawnSize.width)} × {count(drawnSize.height)} px.
                          </p>
                        )}
                        {/* It stays in the page, so that a screen reader reads what comes into it. */}
                        <div role="status" className="empty:no-room">
                          {drawnNote && (
                            <p className={`text-xs mt-1 ${drawnSize.fits ? 'text-info-ink' : 'text-danger-ink'}`}>{drawnNote}</p>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        {liningUp && gridHint && <p className="text-xs text-stone-gray mt-1">{gridHint}</p>}
                        {(!liningUp || linedUp) && (
                          <p className="text-xs text-stone-gray mt-2">
                            Canvas will be {size.width * gridSize}×{size.height * gridSize}px
                          </p>
                        )}
                      </>
                    )}
                  </div>

                  {/* A drawn map's colour, which the eraser paints too. */}
                  {drawing && (
                    <div>
                      <span className="block text-sm font-medium text-stone-gray mb-2">Background colour</span>
                      <div className="flex flex-wrap gap-1.5">
                        {PAINT_COLOURS.map((colour) => (
                          <button
                            key={colour.value}
                            type="button"
                            aria-label={colour.name}
                            aria-pressed={background === colour.value}
                            title={colour.name}
                            onClick={() => setBackground(colour.value)}
                            className="touch-target inline-flex items-center justify-center w-8 h-8"
                          >
                            <span
                              className={`block w-6 h-6 rounded-full border-2 ${background === colour.value ? SWATCH_CHOSEN : SWATCH}`}
                              style={{ backgroundColor: colour.value }}
                            />
                          </button>
                        ))}
                        <label
                          className="touch-target inline-flex items-center justify-center w-8 h-8"
                          title="Another colour"
                        >
                          <input
                            type="color"
                            aria-label="Another colour"
                            value={background}
                            onChange={(e) => {
                              const colour = pickedColour(e.target.value);
                              if (colour) setBackground(colour);
                            }}
                            className={`w-6 h-6 cursor-pointer rounded-sm bg-transparent p-0 ${PAINT_COLOURS.some((c) => c.value === background) ? PICKER : PICKER_CHOSEN}`}
                          />
                        </label>
                      </div>
                    </div>
                  )}

                  {/* Grid Settings */}
                  <div className="border border-moss-green/20 rounded-lg p-4 space-y-4 bg-moss-green/5">
                    <h3 className="text-sm font-medium text-brand-ink">Grid Settings</h3>

                    <MapGridTypeField value={gridType} onChange={setGridType} />

                    <MapScaleField value={scale} onChange={setScale} hint={words.scaleHint} />

                    {gridType === 'square' && <MapDiagonalRuleField value={diagonalRule} onChange={setDiagonalRule} scale={scale} />}
                  </div>
                </div>

                {/* ── Right: Grid Preview + Zoom, or the drawn map's shape and colour ── */}
                {drawing ? (
                  <div className="space-y-3">
                    <span className="block text-sm font-medium text-stone-gray">Preview</span>
                    <div
                      aria-hidden="true"
                      className="w-full max-h-72 rounded-sm border border-moss-green/30 mx-auto"
                      style={{ aspectRatio: `${width} / ${height}`, backgroundColor: background, maxWidth: `calc(18rem * ${width / height})` }}
                    />
                    <p className="text-xs text-stone-gray text-center leading-relaxed">
                      The map opens on your screen only, with Mapmaker on, while your players stay where they are.
                    </p>
                  </div>
                ) : (
                <MapPreviewPanel
                  key={mapAssetId}
                  title={words.preview}
                  picture={picture}
                  {...size}
                  gridType={gridType}
                  placement={placement}
                  liningUp={liningUp}
                  detection={detection}
                  onApply={applyDetectedGrid}
                />
                )}
              </div>
            </div>

    </Modal>
  );
}
