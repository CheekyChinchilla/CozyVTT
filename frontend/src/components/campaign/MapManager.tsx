// ============================================
// MapManager Component
// Slide-over panel for GMs to manage campaign maps
// ============================================

import { memo, useState, useEffect, useCallback, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useMotionExit } from '@/utils/motion';
import {
  Plus,
  MapPin,
  Loader2,
  Pencil,
  Trash2,
  CheckCircle,
  AlertTriangle,
  Upload,
  Download,
  Eye,
  X,
} from 'lucide-react';
import { useStableHandler } from '@/hooks/useStableHandler';
import { useCampaign } from '@/contexts/CampaignContext';
import { useTableSwitch } from '@/hooks/useTableSwitch';
import { api } from '@/services/api';
import mapService from '@/services/map.service';
import type { Asset, CampaignMap } from '@/types';
import CreateMapModal from './CreateMapModal';
import { mapSizeLine } from './mapFormWords';
import TokenTransferConfirmation from './TokenTransferConfirmation';
import EditMapModal from './EditMapModal';
import ErrorLine from '@/components/common/ErrorLine';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import Button from '@/components/ui/Button';
import SlideOver, { SlideOverClose, SlideOverTitle } from '@/components/ui/SlideOver';
import { assetAddressVersion, extractAssetId } from '@/utils/assetUrl';
import { newerMap } from '@/utils/newerMap';
import { pictureIsDrawn, rememberPictureAsset } from './map/paint/mapPicture';
import { usePaintStore } from '@/stores/paintStore';
import { dropDrafts, paintDraftStore } from './map/paint/paintDrafts';
import { downloadFailure } from '@/utils/downloadFailure';
import { apiErrorCode, apiErrorMessage } from '@/utils/errors';
import { saidByNotice } from '@/utils/signedOut';
import {
  uvttImportDecision,
  uvttImportMessage,
  uvttImportTitle,
  hasOutOfBounds,
} from '@/utils/uvttImport';
import type { UvttImportDecision } from '@/utils/uvttImport';
import { namesApart } from '@/utils/namesApart';
import LoadFailed from '@/components/common/LoadFailed';
import { unlessBusy } from '@/utils/unlessBusy';

interface MapManagerProps {
  isOpen: boolean;
  onClose: () => void;
  /** Open Create Map over the Library as it opens: the empty table's Create Map button asks for it. */
  createOnOpen?: boolean;
}

// ============================================
// Map Card
// ============================================

interface MapCardProps {
  map: CampaignMap;
  /** Its name for its controls, told apart from another of the same name. */
  called: string;
  isActive: boolean;
  /** The map the GM has open to prepare on this page. */
  isPrepared: boolean;
  onSetActive: (map: CampaignMap) => void;
  onOpenToPrepare: (map: CampaignMap) => void;
  onEdit: (map: CampaignMap) => void;
  onDelete: (map: CampaignMap) => void;
  onExport: (map: CampaignMap) => void;
  /** The table is being sent to it. */
  isSwitchingToThis: boolean;
  /** It is being opened to prepare. */
  isOpeningThis: boolean;
}

/** Drawn again only when something of its own changes. */
const MapCard = memo(function MapCard({
  map,
  called,
  isActive,
  isPrepared,
  onSetActive,
  onOpenToPrepare,
  onEdit,
  onDelete,
  onExport,
  isSwitchingToThis,
  isOpeningThis,
}: MapCardProps) {
  const thumbnailId = extractAssetId(map.imageUrl);
  const cardExit = useMotionExit({ opacity: 0, scale: 0.95 });

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={cardExit}
      className={`bg-parchment/50 border rounded-xl overflow-hidden shadow-xs transition-shadow hover:shadow-md ${
        isActive ? 'border-moss-green/60' : isPrepared ? 'border-info/60' : 'border-moss-green/20'
      }`}
    >
      {/* Thumbnail */}
      <div className="relative h-36 bg-moss-green/10 overflow-hidden">
        {thumbnailId ? (
          <img
            src={api.getAssetThumbnailUrl(thumbnailId, 'maps') + assetAddressVersion(map.imageUrl)}
            alt={map.name}
            className="w-full h-full object-cover"
            onError={(e) => {
              const t = e.target as HTMLImageElement;
              t.onerror = null;
              t.style.display = 'none';
            }}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <MapPin className="w-10 h-10 text-stone-gray/30" />
          </div>
        )}

        {/* Active badge */}
        {isActive && (
          <div className="absolute top-2 left-2 flex items-center gap-1 px-2 py-0.5 bg-moss-green text-brand-text text-xs font-semibold rounded-full shadow-sm">
            <CheckCircle className="w-3 h-3" />
            Active
          </div>
        )}
        {/* The map open on this page to prepare, which the players are not on */}
        {isPrepared && (
          <div className="absolute top-2 left-2 flex items-center gap-1 px-2 py-0.5 bg-paper-white text-info-ink border border-info/50 text-xs font-semibold rounded-full shadow-sm">
            <Eye className="w-3 h-3" />
            Preparing
          </div>
        )}
      </div>

      {/* Info */}
      <div className="p-3">
        <h3 className="font-semibold text-brand-ink truncate text-sm mb-0.5">{map.name}</h3>
        <p className="text-xs text-stone-gray">
          {mapSizeLine(map)}
        </p>

        {/* Actions: the two that change what is on screen on a row of
            their own, as a card two to a row is too narrow for five. */}
        <div className="flex items-center gap-1.5 mt-3">
          <button
            type="button"
            onClick={unlessBusy(isSwitchingToThis, () => onSetActive(map))}
            aria-disabled={isSwitchingToThis}
            disabled={isActive}
            title={isActive ? 'Already active' : 'Set as active map'}
            aria-label={`${isActive ? 'Active' : 'Set Active'}: ${called}`}
            className={`touch-target flex-1 text-xs py-1.5 px-2 rounded-lg transition-colors flex items-center justify-center gap-1 ${
              isActive
                ? 'bg-moss-green/10 text-brand-ink/50 cursor-not-allowed'
                : 'bg-moss-green/10 hover:bg-moss-green/15 text-brand-ink'
            }`}
          >
            {isSwitchingToThis ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <CheckCircle className="w-3 h-3" />
            )}
            {isActive ? 'Active' : 'Set Active'}
          </button>

          {/* Open it on this page only; the players stay where they are. */}
          {!isActive && (
            <button
              type="button"
              onClick={unlessBusy(isOpeningThis, () => onOpenToPrepare(map))}
              aria-disabled={isOpeningThis}
              disabled={isPrepared}
              title={isPrepared ? 'On your screen now, while the players stay on the active map' : 'Open on your screen only, while the players stay on the active map'}
              aria-label={`${isPrepared ? 'Preparing' : 'Open to prepare'}: ${called}`}
              className={`touch-target flex-1 text-xs py-1.5 px-2 rounded-lg transition-colors flex items-center justify-center gap-1 ${
                isPrepared
                  ? 'bg-info/10 text-info-ink/60 cursor-not-allowed'
                  : 'bg-info/10 hover:bg-info/15 text-info-ink'
              }`}
            >
              {isOpeningThis ? <Loader2 className="w-3 h-3 animate-spin" /> : <Eye className="w-3 h-3" />}
              {isPrepared ? 'Preparing' : 'Open to prepare'}
            </button>
          )}
        </div>

        <div className="flex items-center justify-end gap-1.5 mt-1.5">
          <button
            type="button"
            onClick={() => onEdit(map)}
            title="Edit map"
            aria-label={`Edit map ${called}`}
            className="touch-target inline-flex items-center justify-center p-1.5 rounded-lg bg-warm-amber/10 hover:bg-warm-amber/15 text-accent-ink transition-colors"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onExport(map)}
            title="Export as .uvtt file"
            aria-label={`Export ${called} as .uvtt file`}
            className="touch-target inline-flex items-center justify-center p-1.5 rounded-lg bg-moss-green/10 hover:bg-moss-green/15 text-brand-ink transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => onDelete(map)}
            disabled={isActive}
            title={isActive ? 'Cannot delete the active map' : 'Delete map'}
            aria-label={isActive ? `Cannot delete ${called}, the active map` : `Delete map ${called}`}
            className={`touch-target inline-flex items-center justify-center p-1.5 rounded-lg transition-colors ${
              isActive
                ? 'bg-danger/5 text-danger-ink/40 cursor-not-allowed'
                : 'bg-danger/10 hover:bg-danger/15 text-danger-ink'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </motion.div>
  );
});

/** As the server lists a campaign's maps. */
const newestFirst = (maps: readonly CampaignMap[]): CampaignMap[] =>
  [...maps].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

// ============================================
// Notice
// ============================================

interface LibraryNotice {
  text: string;
  /** Something to look at, shown as a caution. */
  caution: boolean;
  /** The map it is about, while it is only true of that map as it was. */
  mapId?: string;
}

/** What an action left to say. The place for it stays in the page, so that a screen reader reads what comes into it. */
function Notice({ notice, onDismiss }: { notice: LibraryNotice | null; onDismiss: () => void }) {
  const Icon = notice?.caution ? AlertTriangle : CheckCircle;
  return (
    <div role="status">
      {notice && (
        <div className={`mb-4 p-3 border rounded-lg text-sm flex items-start gap-2 ${
          notice.caution ? 'bg-warning/10 border-warning/30 text-warning-ink' : 'bg-moss-green/10 border-moss-green/30 text-brand-ink'
        }`}>
          <Icon className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="flex-1 min-w-0 wrap-anywhere">{notice.text}</p>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss"
            className="notice-target shrink-0 -mr-3 rounded-sm hover:bg-stone-gray/10 transition-colors"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

// ============================================
// MapManager (main component)
// ============================================

export default function MapManager({ isOpen, onClose, createOnOpen = false }: MapManagerProps) {
  const { campaign, currentMap, viewedMap, isPreparing, updateMap, upsertCampaignMap, removeCampaignMap, openToPrepare, mayChangeViewedMap } = useCampaign();
  const tableSwitch = useTableSwitch();

  const [maps, setMaps] = useState<CampaignMap[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Modal state
  const [createModalOpen, setCreateModalOpen] = useState(false);
  // Create Map opens once for each time the Library is opened asking for it.
  const [createAsked, setCreateAsked] = useState(false);
  const askedNow = isOpen && createOnOpen;
  if (askedNow !== createAsked) {
    setCreateAsked(askedNow);
    if (askedNow) setCreateModalOpen(true);
  }
  const [editingMap, setEditingMap] = useState<CampaignMap | null>(null);
  // Edit Map follows the list, and keeps a map deleted elsewhere as it last was.
  const editedNow = editingMap && maps.find((m) => m.id === editingMap.id);
  if (editedNow && editedNow !== editingMap) setEditingMap(editedNow);

  // The map being opened to prepare, while it loads.
  const [openingId, setOpeningId] = useState<string | null>(null);

  // The active map comes straight from the campaign: setCurrentMap keeps
  // campaign.currentMapId in step with every switch, so there is no separate
  // copy here to fall out of date.
  const activeMapId = campaign?.currentMapId ?? null;

  const preparedMapId = isPreparing ? viewedMap?.id ?? null : null;

  // Confirm delete
  const [mapToDelete, setMapToDelete] = useState<CampaignMap | null>(null);
  /**
   * For a drawn map: its picture can go with it, if the GM ticks the box
   * (null while it is not a drawn map, or not yet known to be one).
   */
  const [deletePicture, setDeletePicture] = useState<boolean | null>(null);
  /** What a delete left to say, a picture kept because it is in use, or an import: why its picture is stretched. */
  const [notice, setNotice] = useState<LibraryNotice | null>(null);
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    // One that comes while the Library is closed waits for it to open.
    if (!isOpen) setNotice(null);
  }
  // Gone with its map, wherever that was deleted.
  const shownNotice = notice?.mapId && !maps.some((m) => m.id === notice.mapId) ? null : notice;
  /** The map the question about its picture was asked for: a late answer about another map is dropped. */
  const askedAboutRef = useRef<string | null>(null);

  // UVTT import
  const uvttInputRef = useRef<HTMLInputElement>(null);
  const [isImportingUVTT, setIsImportingUVTT] = useState(false);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  /**
   * A UVTT the server would not import without being asked: its walls reach
   * outside its picture, or it carries walls for its furniture, or both. Held
   * here so the same file can be sent again with the answer.
   */
  const [uvttToConfirm, setUvttToConfirm] = useState<{
    file: File;
    decision: UvttImportDecision;
  } | null>(null);
  const [includeObjectWalls, setIncludeObjectWalls] = useState(false);

  // The campaign's list follows what is done to its maps on the GM's other
  // pages and by scripts (CampaignContext), and the open Library follows it.
  const campaignMaps = campaign?.maps;
  const campaignMapsRef = useRef(campaignMaps);
  useEffect(() => {
    if (campaignMapsRef.current === campaignMaps) return;
    campaignMapsRef.current = campaignMaps;
    if (campaignMaps) setMaps(newestFirst(campaignMaps));
  }, [campaignMaps]);

  // Fetch maps when the panel opens, again when the campaign's list changed
  // meanwhile: the answer is older than the change.
  const [notLoaded, setNotLoaded] = useState(false);
  const fetchMaps = useCallback(async () => {
    if (!campaign?.id) return;
    setIsLoading(true);
    try {
      let followed: typeof campaignMapsRef.current;
      let fetched: CampaignMap[];
      do {
        followed = campaignMapsRef.current;
        fetched = await mapService.getMaps(campaign.id);
      } while (followed !== campaignMapsRef.current);
      setMaps(fetched);
      setNotLoaded(false);
    } catch {
      setNotLoaded(true);
    } finally {
      setIsLoading(false);
    }
  }, [campaign?.id]);

  useEffect(() => {
    if (isOpen) {
      fetchMaps();
    }
  }, [isOpen, fetchMaps]);

  // ---- CRUD handlers ----

  const handleCreated = (map: CampaignMap, drawnPicture?: Asset) => {
    // The server may have told this page of it already.
    setMaps((prev) => [map, ...prev.filter((m) => m.id !== map.id)]);
    upsertCampaignMap(map);
    // A drawn map opens on this screen with Paint on, the players staying
    // where they are; its picture is known to be drawn without asking.
    if (drawnPicture) {
      rememberPictureAsset(drawnPicture);
      usePaintStore.getState().openWhenShown(map.id);
      // Not opened (Not now kept paint on the map on screen, or it failed):
      // Paint does not turn on by itself when the map is shown later.
      void handleOpenToPrepare(map).then((opened) => {
        if (!opened && usePaintStore.getState().openOnMapId === map.id) usePaintStore.getState().openWhenShown(null);
      });
    }
  };

  const handleUpdated = (updated: CampaignMap) => {
    setMaps((prev) => prev.map((m) => (m.id === updated.id ? newerMap(m, updated) : m)));
    setNotice((now) => (now?.mapId === updated.id ? null : now));
    upsertCampaignMap(updated);
    // The table's map or the one being prepared, whichever this is, shown at
    // once. The server tells the GM's other pages: map.changed for the
    // table's map, map:settings:updated for one being prepared.
    updateMap(updated.id, updated);
  };

  const handleExport = async (map: CampaignMap) => {
    if (!campaign?.id) return;
    setError(null);
    try {
      await api.downloadUVTTExport(campaign.id, map.id, `${map.name}.uvtt`);
    } catch (err: unknown) {
      if (saidByNotice(err)) return;
      setError(downloadFailure(err, 'export the map'));
    }
  };

  const handleDeleteClick = (map: CampaignMap) => {
    setMapToDelete(map);
    setDeletePicture(null);
    // What an import said of a map still holds if the question is cancelled.
    setNotice((now) => (now?.mapId ? now : null));
    askedAboutRef.current = map.id;
    // Only a picture Paint made is offered; the box starts unticked. The
    // answer counts only while the question is still about this map.
    void pictureIsDrawn(map.imageUrl, campaign?.id).then((drawn) => {
      if (drawn && askedAboutRef.current === map.id) setDeletePicture((now) => now ?? false);
    });
  };

  const handleConfirmDelete = async () => {
    if (!campaign?.id || !mapToDelete) return;
    const map = mapToDelete;
    const alsoPicture = deletePicture === true;
    setMapToDelete(null);
    setDeletePicture(null);
    askedAboutRef.current = null;
    // The map on screen, being prepared: whatever holds it is asked first.
    // Deleting it ends preparing (removeCampaignMap).
    if (map.id === preparedMapId && !(await mayChangeViewedMap({ kind: 'delete', toMapId: activeMapId }))) return;
    setError(null);
    try {
      await mapService.deleteMap(campaign.id, map.id);
      setMaps((prev) => prev.filter((m) => m.id !== map.id));
      removeCampaignMap(map.id);
      // A draft of painting on it, kept in this browser, has no map to go back to.
      const campaignId = campaign.id;
      void dropDrafts(paintDraftStore(), (draft) => draft.campaignId === campaignId && draft.mapId === map.id);
    } catch (err: unknown) {
      setError(apiErrorMessage(err) || 'Failed to delete map. Try again.');
      return;
    }
    // Without force: a picture something else still uses stays.
    const pictureId = alsoPicture ? extractAssetId(map.imageUrl) : null;
    if (!pictureId) return;
    try {
      await api.deleteAsset(pictureId);
    } catch (err: unknown) {
      setNotice(apiErrorCode(err) === 'ASSET_IN_USE'
        ? { text: `${map.name} is deleted. Its picture is used elsewhere, so it stays in the Asset Library.`, caution: false }
        : { text: `${map.name} is deleted. Its picture could not be deleted; delete it in the Asset Library.`, caution: true });
    }
  };

  // ---- UVTT import ----

  const runUVTTImport = async (
    file: File,
    opts: { confirm?: boolean; includeObjectWalls?: boolean } = {}
  ) => {
    if (!campaign?.id) return;
    setIsImportingUVTT(true);
    setError(null);
    setNotice(null);
    setImportSuccess(null);
    try {
      const result = await mapService.importUVTT(campaign.id, file, undefined, undefined, opts);
      setMaps((prev) => [result.map, ...prev.filter((m) => m.id !== result.map.id)]);
      upsertCampaignMap(result.map);
      const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
      const parts = [count(result.totalSegments, 'wall segment')];
      if (result.portalCount > 0) parts.push(count(result.portalCount, 'door'));
      if (result.lightCount > 0) parts.push(count(result.lightCount, 'light'));
      setImportSuccess(`Imported "${result.map.name}" with ${parts.join(', ')}`);
      if (result.warnings.length > 0) {
        setNotice({ text: `${result.map.name}: ${result.warnings.join(' ')}`, caution: true, mapId: result.map.id });
      }
      // Auto-clear success message after 5 seconds
      setTimeout(() => setImportSuccess(null), 5000);
    } catch (err: unknown) {
      // The file needs an answer before it can become a map. Nothing has been
      // created; ask, then send the same file again with the decision.
      if (apiErrorCode(err) === 'UVTT_IMPORT_NEEDS_CONFIRMATION') {
        const decision = uvttImportDecision(err);
        if (decision) {
          setIncludeObjectWalls(false);
          setUvttToConfirm({ file, decision });
          return;
        }
      }
      setError(apiErrorMessage(err) || 'Failed to import UVTT file. Try again.');
    } finally {
      setIsImportingUVTT(false);
    }
  };

  const handleUVTTImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !campaign?.id) return;
    // Reset input so the same file can be re-selected
    e.target.value = '';
    await runUVTTImport(file);
  };

  const handleConfirmUVTTImport = async () => {
    const pending = uvttToConfirm;
    setUvttToConfirm(null);
    if (pending) await runUVTTImport(pending.file, { confirm: true, includeObjectWalls });
  };

  // ---- Map switching ----

  /** Open the map to prepare, answering whether it opened. */
  const handleOpenToPrepare = async (map: CampaignMap): Promise<boolean> => {
    setError(null);
    setOpeningId(map.id);
    try {
      // On this page only, so the Map Library gets out of the way of it.
      const opened = await openToPrepare(map.id);
      if (opened) onClose();
      return opened;
    } catch (err: unknown) {
      setError(apiErrorMessage(err) || 'Could not open that map. Try again.');
      return false;
    } finally {
      // Only this card's: a second card opened meanwhile keeps its spinner.
      setOpeningId((opening) => (opening === map.id ? null : opening));
    }
  };

  // The same functions at each draw, so a card is drawn again only for its own map.
  const setActive = useStableHandler((target: CampaignMap) => { setError(null); void tableSwitch.requestSwitch(target); });
  const prepare = useStableHandler((target: CampaignMap) => { void handleOpenToPrepare(target); });
  const askToDelete = useStableHandler(handleDeleteClick);
  const exportMap = useStableHandler(handleExport);

  if (!campaign) return null;

  const called = namesApart(maps.map((map) => map.name));

  return (
    <>
      <SlideOver
        open={isOpen}
        onClose={onClose}
        className="max-w-xl bg-paper-white shadow-2xl overflow-y-auto"
      >
        {/* Header */}
        <div className="sticky top-0 z-10 bg-moss-green/10 backdrop-blur-xs border-b border-moss-green/20 px-6 py-4">
          {/* On a phone the title and Close have the first row, and the
              two buttons a row under them: all four are wider than one. */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-3">
            <div className="flex flex-1 min-w-0 items-center gap-3">
              <MapPin className="w-6 h-6 shrink-0 text-brand-ink" />
              <div className="min-w-0">
                <SlideOverTitle className="text-xl font-bold text-brand-ink">Map Library</SlideOverTitle>
                <p className="text-xs text-stone-gray wrap-anywhere">{campaign.name}</p>
              </div>
            </div>
            <div className="order-last flex w-full items-center gap-2 sm:order-none sm:w-auto">
              <Button
                type="button"
                onClick={() => uvttInputRef.current?.click()}
                busy={isImportingUVTT}
                variant="secondary" className="flex flex-auto items-center justify-center gap-2 text-sm max-sm:px-3!"
                title="Import a .uvtt or .dd2vtt file (Dungeondraft, DunGen, Dungeon Alchemist, etc.)"
              >
                {isImportingUVTT ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Upload className="w-4 h-4" />
                )}
                Import UVTT
              </Button>
              <input
                ref={uvttInputRef}
                type="file"
                accept=".uvtt,.dd2vtt,.df2vtt"
                onChange={handleUVTTImport}
                className="hidden"
              />
              <Button
                type="button"
                onClick={() => setCreateModalOpen(true)}
                className="flex flex-auto items-center justify-center gap-2 text-sm max-sm:px-3!"
              >
                <Plus className="w-4 h-4" />
                Create Map
              </Button>
            </div>
            <SlideOverClose
              className="p-2 hover:bg-moss-green/10 rounded-lg transition-colors"
              iconClassName="w-5 h-5 text-stone-gray"
            />
          </div>
        </div>

        {/* Content */}
        <div data-panel-end="" className="p-6">
          {(error ?? tableSwitch.error) && (
            <ErrorLine className="mb-4 p-3 bg-danger/10 border border-danger/20 rounded-lg text-danger-ink text-sm flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              {error ?? tableSwitch.error}
            </ErrorLine>
          )}

          {notLoaded && <LoadFailed onRetry={fetchMaps} className="mb-4">The maps could not be loaded.</LoadFailed>}

          <Notice notice={shownNotice} onDismiss={() => setNotice(null)} />

          <div aria-live="polite" aria-atomic="true">{importSuccess && (
            <div className="mb-4 p-3 bg-moss-green/10 border border-moss-green/30 rounded-lg text-brand-ink text-sm flex items-start gap-2">
              <CheckCircle className="w-4 h-4 shrink-0 mt-0.5" />
              {importSuccess}
            </div>
          )}</div>

          {isLoading ? (
            <div className="flex items-center justify-center py-20">
              <Loader2 className="w-10 h-10 text-brand-ink animate-spin" />
            </div>
          ) : maps.length === 0 ? !notLoaded && (
            <div className="text-center py-16 space-y-3">
              <MapPin className="w-14 h-14 mx-auto text-stone-gray/25" />
              <p className="text-stone-gray font-medium">No maps yet</p>
              <p className="text-sm text-stone-gray">
                Create your first map to start your adventure.
              </p>
              <Button
                type="button"
                onClick={() => setCreateModalOpen(true)}
                className="inline-flex items-center gap-2"
              >
                <Plus className="w-4 h-4" />
                Create Map
              </Button>
            </div>
          ) : (
            // One card to a row on a phone: two to a row left each about
            // 150 px, too narrow for Set Active, Edit, Export and Delete.
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <AnimatePresence>
                {maps.map((map, index) => (
                  <div key={map.id}>
                    <MapCard
                      map={map}
                      called={called[index]}
                      isActive={map.id === activeMapId}
                      isPrepared={map.id === preparedMapId}
                      onSetActive={setActive}
                      onOpenToPrepare={prepare}
                      onEdit={setEditingMap}
                      onDelete={askToDelete}
                      onExport={exportMap}
                      isSwitchingToThis={tableSwitch.switching && tableSwitch.pending?.id === map.id}
                      isOpeningThis={openingId === map.id}
                    />
                    {/* Token transfer confirmation (shown under the target card) */}
                    {tableSwitch.pending?.id === map.id && (
                      <TokenTransferConfirmation
                        tokens={tableSwitch.tableTokens}
                        fromMap={currentMap}
                        targetMap={map}
                        onConfirm={(ids) => { void tableSwitch.confirm(ids); }}
                        onCancel={tableSwitch.cancel}
                        isSwitching={tableSwitch.switching}
                      />
                    )}
                  </div>
                ))}
              </AnimatePresence>
            </div>
          )}
        </div>
      </SlideOver>

      {/* Create Map Modal */}
      <CreateMapModal
        isOpen={createModalOpen}
        campaignId={campaign.id}
        gameSystem={campaign.gameSystem}
        onClose={() => setCreateModalOpen(false)}
        onCreated={handleCreated}
      />

      {/* Edit Map Modal */}
      {editingMap && (
        <EditMapModal
          isOpen={!!editingMap}
          map={editingMap}
          campaignId={campaign.id}
          onClose={() => setEditingMap(null)}
          onUpdated={handleUpdated}
        />
      )}
      <ConfirmDialog
        isOpen={!!uvttToConfirm}
        title={uvttImportTitle(uvttToConfirm?.decision)}
        message={uvttImportMessage(uvttToConfirm?.decision)}
        confirmLabel={
          uvttToConfirm && !hasOutOfBounds(uvttToConfirm.decision.outOfBounds)
            ? 'Import'
            : 'Import anyway'
        }
        variant="warning"
        onConfirm={handleConfirmUVTTImport}
        onCancel={() => setUvttToConfirm(null)}
      >
        {uvttToConfirm && uvttToConfirm.decision.objectWalls > 0 && (
          <label className="flex items-start gap-2 text-sm text-ink-secondary cursor-pointer">
            <input
              type="checkbox"
              checked={includeObjectWalls}
              onChange={(e) => setIncludeObjectWalls(e.target.checked)}
              className="mt-0.5"
            />
            <span>Let furniture block sight too</span>
          </label>
        )}
      </ConfirmDialog>
      <ConfirmDialog
        isOpen={!!mapToDelete}
        title="Delete Map"
        message={`Delete "${mapToDelete?.name}"? This cannot be undone.`}
        confirmLabel="Delete"
        variant="danger"
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          setMapToDelete(null);
          setDeletePicture(null);
          askedAboutRef.current = null;
        }}
      >
        {deletePicture !== null && (
          <label className="flex items-start gap-2 text-sm text-ink-secondary cursor-pointer">
            <input
              type="checkbox"
              checked={deletePicture}
              onChange={(e) => setDeletePicture(e.target.checked)}
              className="mt-0.5"
            />
            <span>Also delete its picture from the Asset Library</span>
          </label>
        )}
      </ConfirmDialog>
    </>
  );
}
