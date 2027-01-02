import { useCallback, useState, useEffect, useId } from 'react';
import { campaignsToPlaceAssetIn } from '@/utils/campaignRoles';
import ErrorLine from '@/components/common/ErrorLine';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import LoadFailed from '@/components/common/LoadFailed';
import {
  Download,
  Trash2,
  Calendar,
  HardDrive,
  FileType,
  User,
  Globe,
  Users,
  Tag as TagIcon,
  MapPin,
  FileAudio,
  Image as ImageIcon,
  ArrowRightLeft,
  Check,
  Loader,
} from 'lucide-react';
import { Asset, AssetType, AssetScope, PlatformRole, ListedCampaign } from '../../types';
import { useAuth } from '../../contexts/AuthContext';
import { api } from '../../services/api';
import campaignService from '../../services/campaign.service';
import Button from '@/components/ui/Button';
import SlideOver, { SlideOverClose, SlideOverTitle } from '@/components/ui/SlideOver';
import { apiErrorMessage, errorSummary } from '@/utils/errors';
import { assetScopeLabel } from '@/utils/assetUrl';
import { formatFileSize } from '@/utils/format';
import { CHOICE, CHOICE_FILLED } from '@/components/common/choice';

interface AssetDetailPanelProps {
  asset: Asset;
  onClose: () => void;
  /** The page closes this panel once the asset is gone; see useAssetDelete. */
  onDelete: (asset: Asset) => void | Promise<void>;
  onUpdate?: (asset: Asset) => void;
}

/**
 * AssetDetailPanel Component
 * Slide-out panel showing asset details, preview, and actions
 * Added "Move to…" scope reassignment section
 */
export default function AssetDetailPanel({ asset, onClose, onDelete, onUpdate }: AssetDetailPanelProps) {
  const { user } = useAuth();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const campaignListId = useId();
  const moveHeadingId = useId();

  // Local asset state so scope changes reflect immediately
  const [currentAsset, setCurrentAsset] = useState<Asset>(asset);

  // Move-to section state
  const [moveScope, setMoveScope] = useState<AssetScope | null>(null);
  const [moveCampaignId, setMoveCampaignId] = useState<string>('');
  const [moving, setMoving] = useState(false);
  const [moveError, setMoveError] = useState<string | null>(null);
  const [moveSuccess, setMoveSuccess] = useState(false);
  const [previewFailed, setPreviewFailed] = useState(false);

  // Campaigns the user belongs to
  const [userCampaigns, setUserCampaigns] = useState<ListedCampaign[]>([]);

  useEffect(() => {
    setCurrentAsset(asset);
  }, [asset]);

  const [campaignsFailed, setCampaignsFailed] = useState(false);
  const loadCampaigns = useCallback(async () => {
    try {
      setUserCampaigns(await campaignService.getCampaigns());
      setCampaignsFailed(false);
    } catch (err) {
      console.error('Failed to load the campaigns to move to:', errorSummary(err));
      setCampaignsFailed(true);
    }
  }, []);
  useEffect(() => {
    void loadCampaigns();
  }, [loadCampaigns]);

  // Reset move state whenever the panel opens on a new asset
  useEffect(() => {
    setMoveScope(null);
    setMoveCampaignId('');
    setMoveError(null);
    setMoveSuccess(false);
    setPreviewFailed(false);
  }, [asset.id]);

  // ---------- Permission helpers ----------
  const isAdmin = user?.platformRole === PlatformRole.ADMIN;
  const canUploadGlobal = isAdmin || !!user?.globalAssetManager;

  // What the server will allow (canChange, from the asset list and the move's
  // reply): the uploader, the GM of a campaign asset's campaign, or an admin,
  // by the rule the delete and move routes share.
  const canDelete = currentAsset.canChange === true;

  // Scope is fixed for avatars
  const isScopeFixed = currentAsset.type === AssetType.AVATAR;

  const canMove = !isScopeFixed && currentAsset.canChange === true;

  // The campaigns that would take this asset: the ones the user runs, and for
  // token art the ones they play in too. The server refuses the rest, so the
  // picker offers only these. Running a campaign is not owning it: after a
  // handover the owner is an ordinary player there.
  const campaignTargets = campaignsToPlaceAssetIn(userCampaigns, currentAsset.type === AssetType.TOKEN, user?.id);

  // Available scopes to move to (exclude current). Personal is the
  // uploader's library, so only they (or an admin) may move an asset there,
  // and not at all when its uploader's account is gone, as the server says.
  const isUploader = user?.id === currentAsset.uploadedById;
  const availableMoveScopes: AssetScope[] = [];
  if (currentAsset.scope !== AssetScope.USER && currentAsset.uploadedById && (isUploader || isAdmin)) availableMoveScopes.push(AssetScope.USER);
  if (currentAsset.scope !== AssetScope.CAMPAIGN && campaignTargets.length > 0)
    availableMoveScopes.push(AssetScope.CAMPAIGN);
  if (currentAsset.scope !== AssetScope.GLOBAL && canUploadGlobal)
    availableMoveScopes.push(AssetScope.GLOBAL);

  // ---------- Helpers ----------
  const formatDate = (dateString: string): string => {
    const date = new Date(dateString);
    return date.toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const getAssetUrl = (): string => {
    if (currentAsset.type === AssetType.MAP) return api.getAssetUrl(currentAsset.id, 'maps');
    if (currentAsset.type === AssetType.TOKEN) return api.getAssetUrl(currentAsset.id, 'tokens');
    if (currentAsset.type === AssetType.AVATAR) return currentAsset.uploadedById ? api.getAssetUrl(currentAsset.uploadedById, 'avatars') : '';
    if (currentAsset.type === AssetType.AUDIO) return api.getAssetUrl(currentAsset.id, 'audio');
    return '';
  };

  const getTypeIcon = () => {
    switch (currentAsset.type) {
      case AssetType.MAP:
        return <MapPin className="w-5 h-5 text-accent-ink" />;
      case AssetType.TOKEN:
        return <User className="w-5 h-5 text-brand-ink" />;
      case AssetType.AUDIO:
        return <FileAudio className="w-5 h-5 text-spirit-ink" />;
      case AssetType.AVATAR:
        return <User className="w-5 h-5 text-accent-ink" />;
      default:
        return <ImageIcon className="w-5 h-5 text-stone-gray" />;
    }
  };

  const scopeIcon = (scope: AssetScope) => {
    if (scope === AssetScope.GLOBAL) return <Globe className="w-4 h-4" />;
    if (scope === AssetScope.USER) return <User className="w-4 h-4" />;
    return <Users className="w-4 h-4" />;
  };

  // ---------- Handlers ----------
  const handleDownload = () => {
    // Tells no failure: the browser opens it in a tab of its own, which shows the answer.
    window.open(api.getAssetDownloadUrl(currentAsset.id), '_blank', 'noopener,noreferrer');
  };

  const handleDelete = () => setConfirmOpen(true);

  const handleConfirmDelete = () => {
    setConfirmOpen(false);
    onDelete(currentAsset);
  };

  const handleMove = async () => {
    if (!moveScope) return;
    if (moveScope === AssetScope.CAMPAIGN && !moveCampaignId) {
      setMoveError('Please select a campaign.');
      return;
    }

    setMoving(true);
    setMoveError(null);
    setMoveSuccess(false);

    try {
      const result = await api.patchAssetScope(
        currentAsset.id,
        moveScope,
        moveScope === AssetScope.CAMPAIGN ? moveCampaignId : undefined,
      );
      const updated = result.asset;
      setCurrentAsset(updated);
      setMoveSuccess(true);
      setMoveScope(null);
      setMoveCampaignId('');
      onUpdate?.(updated);
    } catch (err) {
      // The reply's message says why; its error field is only the status label.
      setMoveError(apiErrorMessage(err) ?? 'Failed to move asset. Please try again.');
    } finally {
      setMoving(false);
    }
  };

  return (
    <>
      <ConfirmDialog
        isOpen={confirmOpen}
        title="Delete Asset"
        message={`Are you sure you want to delete "${currentAsset.name}"? This action cannot be undone.`}
        confirmLabel="Delete"
        variant="danger"
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmOpen(false)}
      />
      {/* The page mounts this inside AnimatePresence, which plays the exits. */}
      <SlideOver
        open
        onClose={onClose}
        className="max-w-2xl bg-paper-white shadow-2xl overflow-y-auto"
      >
        {/* Header */}
        <div className="sticky top-0 z-10 bg-moss-green/10 backdrop-blur-xs border-b border-moss-green/20 p-6">
          <div className="flex items-start justify-between">
            <div className="flex-1 min-w-0">
              <SlideOverTitle className="text-2xl font-bold text-brand-ink mb-1 truncate">
                {currentAsset.name}
              </SlideOverTitle>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="flex items-center gap-1 px-2 py-1 bg-parchment/50 border border-moss-green/20 rounded-md text-sm text-stone-gray">
                  {getTypeIcon()}
                  {currentAsset.type}
                </span>
                <span className="flex items-center gap-1 px-2 py-1 bg-parchment/50 border border-moss-green/20 rounded-md text-sm text-stone-gray">
                  {scopeIcon(currentAsset.scope)}
                  {assetScopeLabel(currentAsset.scope)}
                </span>
              </div>
            </div>
            <SlideOverClose
              className="p-2 hover:bg-moss-green/10 rounded-lg transition-colors"
              iconClassName="w-6 h-6 text-stone-gray"
            />
          </div>

          {/* Action Buttons */}
          <div className="flex items-center gap-3 mt-4">
            <Button
              onClick={handleDownload}
              className="flex-1 flex items-center justify-center gap-2"
            >
              <Download className="w-5 h-5" />
              Download
            </Button>
            {canDelete && (
              <Button
                onClick={handleDelete}
                variant="danger" className="flex items-center justify-center gap-2"
              >
                <Trash2 className="w-5 h-5" />
                Delete
              </Button>
            )}
          </div>
        </div>

        {/* Content */}
        <div data-panel-end="" className="p-6 space-y-6">
          {/* Preview */}
          <div>
            <h3 className="text-lg font-semibold text-brand-ink mb-3">Preview</h3>
            <div className="relative w-full rounded-lg overflow-hidden bg-moss-green/10">
              {currentAsset.type === AssetType.AUDIO ? (
                <div className="flex items-center justify-center h-64">
                  <div className="text-center">
                    <FileAudio className="w-20 h-20 mx-auto mb-4 text-spirit-ink" />
                    <audio src={getAssetUrl()} controls className="mx-auto" />
                  </div>
                </div>
              ) : previewFailed ? (
                // In state, as React renders it: the fallback used to
                // replace React's own nodes here with innerHTML.
                <div className="flex items-center justify-center h-64">
                  <div className="text-stone-gray">Preview not available</div>
                </div>
              ) : (
                <img
                  src={getAssetUrl()}
                  alt={currentAsset.name}
                  className="w-full h-auto"
                  onError={() => setPreviewFailed(true)}
                />
              )}
            </div>
          </div>

          {/* Description */}
          {currentAsset.description && (
            <div>
              <h3 className="text-lg font-semibold text-brand-ink mb-3">Description</h3>
              <p className="text-stone-gray whitespace-pre-wrap">{currentAsset.description}</p>
            </div>
          )}

          {/* Tags */}
          {currentAsset.tags.length > 0 && (
            <div>
              <h3 className="text-lg font-semibold text-brand-ink mb-3">Tags</h3>
              <div className="flex items-center gap-2 flex-wrap">
                {currentAsset.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 px-3 py-1 bg-warm-amber/15 text-accent-ink rounded-full text-sm"
                  >
                    <TagIcon className="w-3 h-3" />
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Move to… */}
          {canMove && availableMoveScopes.length > 0 && (
            <div>
              <h3 id={moveHeadingId} className="text-lg font-semibold text-brand-ink mb-3 flex items-center gap-2">
                <ArrowRightLeft className="w-5 h-5" />
                Move to…
              </h3>
              <div className="p-4 bg-parchment/50 border border-moss-green/20 rounded-lg space-y-4">
                {/* Scope selector buttons */}
                <div role="group" aria-labelledby={moveHeadingId} className="flex flex-wrap gap-2">
                  {availableMoveScopes.map((scope) => (
                    <button
                      key={scope}
                      aria-pressed={moveScope === scope}
                      onClick={() => {
                        setMoveScope(scope);
                        setMoveCampaignId('');
                        setMoveError(null);
                        setMoveSuccess(false);
                      }}
                      className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-sm font-medium transition-colors ${
                        moveScope === scope
                          ? CHOICE_FILLED
                          : `${CHOICE} bg-paper-white hover:bg-moss-green/5`
                      }`}
                    >
                      {scopeIcon(scope)}
                      {assetScopeLabel(scope)}
                    </button>
                  ))}
                </div>

                {/* Campaign picker */}
                {moveScope === AssetScope.CAMPAIGN && (
                  <div>
                    <label htmlFor={campaignListId} className="block text-sm text-stone-gray mb-1">
                      Select campaign
                    </label>
                    <select
                      id={campaignListId}
                      value={moveCampaignId}
                      onChange={(e) => setMoveCampaignId(e.target.value)}
                      className="w-full px-3 py-2 bg-paper-white field-edge rounded-lg text-stone-gray text-sm"
                    >
                      <option value="">- choose a campaign -</option>
                      {campaignTargets.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Error */}
                {moveError && (
                  <ErrorLine className="text-sm text-danger-ink">{moveError}</ErrorLine>
                )}

                {/* Confirm button */}
                {moveScope && !moveSuccess && (
                  <Button
                    onClick={handleMove}
                    busy={moving}
                    disabled={moveScope === AssetScope.CAMPAIGN && !moveCampaignId}
                    className="flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {moving ? (
                      <Loader className="w-4 h-4 animate-spin" />
                    ) : (
                      <ArrowRightLeft className="w-4 h-4" />
                    )}
                    {moving ? 'Moving…' : `Move to ${assetScopeLabel(moveScope)}`}
                  </Button>
                )}
              </div>
            </div>
          )}

          {canMove && campaignsFailed && currentAsset.scope !== AssetScope.CAMPAIGN && (
            <LoadFailed onRetry={loadCampaigns}>
              Your campaigns could not be loaded, so none is offered to move this file to.
            </LoadFailed>
          )}

          {/* It stays in the page, so that a screen reader reads what comes into
              it, and outside Move to, which goes when nothing is left to move to. */}
          <p role="status" className={moveSuccess ? 'flex items-center gap-1 text-sm text-brand-ink' : 'empty:no-room'}>
            {moveSuccess ? (
              <>
                <Check className="w-4 h-4" />
                Asset moved successfully.
              </>
            ) : null}
          </p>

          {/* Scope is fixed notice for avatars */}
          {isScopeFixed && (
            <div className="p-3 bg-warm-amber/10 border border-warm-amber/30 rounded-lg text-sm text-stone-gray">
              Avatar assets are always stored in your personal library and cannot be moved.
            </div>
          )}

          {/* Metadata */}
          <div>
            <h3 className="text-lg font-semibold text-brand-ink mb-3">Metadata</h3>
            <div className="space-y-3">
              <div className="flex items-center gap-3 p-3 bg-parchment/50 border border-moss-green/20 rounded-lg">
                <HardDrive className="w-5 h-5 text-stone-gray" />
                <div>
                  <p className="text-sm text-stone-gray">File Size</p>
                  <p className="text-stone-gray font-medium">{formatFileSize(currentAsset.fileSize, { decimals: 2, largest: 'MB' })}</p>
                </div>
              </div>

              <div className="flex items-center gap-3 p-3 bg-parchment/50 border border-moss-green/20 rounded-lg">
                <FileType className="w-5 h-5 text-stone-gray" />
                <div>
                  <p className="text-sm text-stone-gray">MIME Type</p>
                  <p className="text-stone-gray font-medium">{currentAsset.mimeType}</p>
                </div>
              </div>

              <div className="flex items-center gap-3 p-3 bg-parchment/50 border border-moss-green/20 rounded-lg">
                <FileType className="w-5 h-5 text-stone-gray" />
                <div>
                  <p className="text-sm text-stone-gray">Original Filename</p>
                  <p className="text-stone-gray font-medium break-all">{currentAsset.originalName}</p>
                </div>
              </div>

              <div className="flex items-center gap-3 p-3 bg-parchment/50 border border-moss-green/20 rounded-lg">
                <User className="w-5 h-5 text-stone-gray" />
                <div>
                  <p className="text-sm text-stone-gray">Uploaded By</p>
                  <p className="text-stone-gray font-medium">
                    {user?.id === currentAsset.uploadedById ? 'You' : 'Another user'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3 p-3 bg-parchment/50 border border-moss-green/20 rounded-lg">
                <Calendar className="w-5 h-5 text-stone-gray" />
                <div>
                  <p className="text-sm text-stone-gray">Uploaded On</p>
                  <p className="text-stone-gray font-medium">{formatDate(currentAsset.createdAt)}</p>
                </div>
              </div>
            </div>
          </div>

          {/* Technical Details */}
          <div>
            <h3 className="text-lg font-semibold text-brand-ink mb-3">Technical Details</h3>
            <div className="p-4 bg-parchment/50 border border-moss-green/20 rounded-lg">
              <div className="space-y-2 font-mono text-sm">
                <div className="flex justify-between">
                  <span className="text-stone-gray">Asset ID:</span>
                  <span className="text-stone-gray">{currentAsset.id}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-stone-gray">Filename:</span>
                  <span className="text-stone-gray truncate ml-4">{currentAsset.filename}</span>
                </div>
                {currentAsset.campaignId && (
                  <div className="flex justify-between">
                    <span className="text-stone-gray">Campaign ID:</span>
                    <span className="text-stone-gray truncate ml-4">{currentAsset.campaignId}</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </SlideOver>
    </>
  );
}
