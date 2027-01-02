import { useState, useRef, useCallback, useEffect, useId } from 'react';
import { motion } from 'framer-motion';
import { X, Upload, FileImage, FileAudio, User, MapPin, Loader, Tag as TagIcon, Globe, Users } from 'lucide-react';
import { api } from '../../services/api';
import { Asset, AssetType, AssetScope, PlatformRole, ListedCampaign } from '../../types';
import { useAuth } from '../../contexts/AuthContext';
import campaignService from '../../services/campaign.service';
import { Button, Modal } from '@/components/ui';
import KeptWhileSignedOut from '@/components/common/KeptWhileSignedOut';
import { useServerConfigQuery } from '@/hooks/queries';
import { getUploadLimit, formatUploadLimit } from '@/utils/uploadLimits';
import { apiErrorMessage, errorSummary } from '@/utils/errors';
import { saidByNotice } from '@/utils/signedOut';
import { campaignsToPlaceAssetIn } from '@/utils/campaignRoles';
import { ASSET_LIMITS, DRAWN_MAP_TAG, DRAWN_MAP_TAG_REFUSAL } from '@/constants/assetLimits';
import { assetNameFrom } from '@/utils/assetName';
import { UPLOAD_EXTENSIONS } from '@/constants/uploadTypes';
import ErrorLine from '@/components/common/ErrorLine';
import { CHOICE, CHOICE_ON } from '@/components/common/choice';
import LoadFailed from '@/components/common/LoadFailed';

/** A file name's extension, lower case and with its dot, or '' for none. */
function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(dot).toLowerCase() : '';
}

interface AssetUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (asset: Asset) => void;
  /** When set, locks the asset type and hides the type selector */
  defaultType?: AssetType;
  /** When set, locks the scope and hides the scope selector */
  defaultScope?: AssetScope;
  /** When set, pre-selects and locks the campaign, hides the campaign dropdown */
  defaultCampaignId?: string;
  /**
   * When set, the only choice is Personal, selected at first, or this
   * campaign's library, each with a line saying what it means: for a
   * picture the GM may be preparing in secret, as Create Map's is.
   */
  campaignOption?: string;
}

/** What each choice means, under it, when the dialog offers `campaignOption`. */
const CAMPAIGN_OPTION_CHOICES = [
  { scope: AssetScope.USER, icon: User, label: 'Personal', hint: 'Players see it once its map is on screen, while you are in the campaign.' },
  { scope: AssetScope.CAMPAIGN, icon: Users, label: 'Campaign', hint: 'Players see it once its map is on screen, and it stays if you leave.' },
] as const;

/**
 * AssetUploadModal Component
 * Upload modal scope selector refactored for three-scope model
 */
export default function AssetUploadModal({
  isOpen, onClose, onSuccess, defaultType, defaultScope, defaultCampaignId, campaignOption,
}: AssetUploadModalProps) {
  const { user } = useAuth();
  const { data: serverConfig } = useServerConfigQuery();
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Each label names its box, or its group of choices, by an id made from this.
  const fieldId = useId();
  const [isDragging, setIsDragging] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const isAdmin = user?.platformRole === PlatformRole.ADMIN;
  const canUploadGlobal = isAdmin || user?.globalAssetManager === true;

  // Compute the effective default scope:
  // - If a defaultScope prop was given, use it (falling back to USER if no permission for GLOBAL)
  // - If defaultCampaignId is set, default to CAMPAIGN
  // - Otherwise, default to USER (Personal)
  const computeDefaultScope = (): AssetScope => {
    if (defaultScope) {
      if (defaultScope === AssetScope.GLOBAL && !canUploadGlobal) return AssetScope.USER;
      return defaultScope;
    }
    if (defaultCampaignId) return AssetScope.CAMPAIGN;
    return AssetScope.USER;
  };

  // Form fields
  const [assetType, setAssetType] = useState<AssetType>(defaultType ?? AssetType.MAP);
  const [assetScope, setAssetScope] = useState<AssetScope>(computeDefaultScope);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState('');
  /** The last tag refused for being Paint's own. */
  const [tagKept, setTagKept] = useState(false);

  // Campaign selection state
  const [allCampaigns, setAllCampaigns] = useState<ListedCampaign[] | null>(null);
  // With campaignOption, the campaign Campaign uploads to; it is sent only
  // once Campaign is chosen.
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>(defaultCampaignId ?? campaignOption ?? '');

  // When type is AVATAR, always force USER scope
  useEffect(() => {
    if (assetType === AssetType.AVATAR) {
      setAssetScope(AssetScope.USER);
    }
  }, [assetType]);

  const [campaignsFailed, setCampaignsFailed] = useState(false);

  // Fetch all campaigns the user belongs to (used for scope availability + dropdown)
  const loadCampaigns = useCallback(async () => {
    try {
      const data = await campaignService.getCampaigns();
      setAllCampaigns(data);
      setCampaignsFailed(false);
      // Auto-select first campaign if only one and scope is CAMPAIGN
      if (data.length === 1) {
        setSelectedCampaignId(data[0].id);
      }
    } catch (err) {
      console.error('Failed to load the campaigns to upload to:', errorSummary(err));
      setCampaignsFailed(true);
    }
  }, []);
  useEffect(() => {
    if (isOpen && !defaultCampaignId && !campaignOption) void loadCampaigns();
  }, [isOpen, defaultCampaignId, campaignOption, loadCampaigns]);

  // Campaigns shown in dropdown: those the server lets this user put this
  // kind of asset into (the GM's for anything, a player's for token art).
  const dropdownCampaigns = campaignsToPlaceAssetIn(allCampaigns ?? [], assetType === AssetType.TOKEN, user?.id);

  // Whether the Campaign scope option should be available
  const hasCampaignAccess = dropdownCampaigns.length > 0;

  // Switching to a kind of asset the chosen campaign does not take (a
  // player's map, say) takes the choice back, once the list has arrived, so
  // an upload the server would refuse is never sent. Nothing is picked in
  // its place: the one campaign left may be one the user never meant to
  // share the file with. A campaign the dialog was opened for is left as it is.
  const offeredIds = dropdownCampaigns.map((c) => c.id).join(',');
  useEffect(() => {
    if (defaultCampaignId || allCampaigns === null || assetScope !== AssetScope.CAMPAIGN) return;
    const offered = offeredIds === '' ? [] : offeredIds.split(',');
    if (offered.includes(selectedCampaignId)) return;
    if (offered.length === 0) {
      setAssetScope(AssetScope.USER);
      setSelectedCampaignId('');
    } else {
      setSelectedCampaignId('');
    }
  }, [defaultCampaignId, allCampaigns, assetScope, offeredIds, selectedCampaignId]);

  // Reset form — returns to default values (honouring any locked defaults)
  const resetForm = () => {
    setSelectedFile(null);
    setAssetType(defaultType ?? AssetType.MAP);
    setAssetScope(computeDefaultScope());
    setName('');
    setDescription('');
    setTags([]);
    setTagInput('');
    setSelectedCampaignId(defaultCampaignId ?? campaignOption ?? '');
    setError(null);
    setUploadProgress(0);
  };

  // Handle drag events
  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  }, []);

  // Validate file based on asset type
  const validateFile = (file: File, type: AssetType): string | null => {
    // Server-configured limit (MAX_<TYPE>_SIZE_MB), with a local fallback
    const maxSize = getUploadLimit(serverConfig, type);

    if (file.size > maxSize) {
      return `File size exceeds maximum of ${formatUploadLimit(maxSize)}`;
    }

    // The server's own list, by extension: the type a browser reports for a
    // file differs between browsers, and the server reads the file itself.
    const allowed: readonly string[] = UPLOAD_EXTENSIONS[type];
    if (allowed.length > 0 && !allowed.includes(extensionOf(file.name))) {
      return `Invalid file type. Allowed types: ${allowed.join(', ')}`;
    }

    return null;
  };

  const handleFileSelection = (file: File) => {
    const validationError = validateFile(file, assetType);
    if (validationError) {
      setError(validationError);
      return;
    }

    setSelectedFile(file);
    setError(null);

    if (!name) {
      setName(assetNameFrom(file.name.replace(/\.[^/.]+$/, '')));
    }
  };

  // Not memoized: it must see the current asset type and limits, otherwise
  // dropped files are validated against whatever type was selected on mount.
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      handleFileSelection(files[0]);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      handleFileSelection(files[0]);
    }
  };

  const atTagLimit = tags.length >= ASSET_LIMITS.maxTags;

  const handleAddTag = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && tagInput.trim()) {
      e.preventDefault();
      // The server splits tags at their commas, so each piece is a tag of its
      // own, and is one here. Paint's tag marks a picture it may change and a
      // save may delete; a picture uploaded here never carries it, in any case.
      const pieces = tagInput.split(',').map((piece) => piece.trim()).filter((piece) => piece.length > 0);
      const kept = pieces.some((piece) => piece.toLowerCase() === DRAWN_MAP_TAG);
      const next = [...tags];
      for (const piece of pieces) {
        if (piece.toLowerCase() === DRAWN_MAP_TAG || next.includes(piece) || next.length >= ASSET_LIMITS.maxTags) continue;
        next.push(piece);
      }
      // The notice stays until a tag is added after it.
      if (kept) setTagKept(true);
      else if (next.length > tags.length) setTagKept(false);
      setTags(next);
      setTagInput('');
    }
  };

  const handleRemoveTag = (tagToRemove: string) => {
    setTags(tags.filter((tag) => tag !== tagToRemove));
  };

  const handleUpload = async () => {
    if (!selectedFile) {
      setError('Please select a file');
      return;
    }

    if (!name.trim()) {
      setError('Please enter a name for the asset');
      return;
    }

    if (assetScope === AssetScope.CAMPAIGN && !selectedCampaignId) {
      setError('Please select a campaign');
      return;
    }

    setUploading(true);
    setError(null);
    setUploadProgress(0);

    try {
      // Metadata first, file last: multer parses parts in order, so the server
      // knows the asset type even when it aborts an oversize file mid-stream
      // and can name the type and its limit in the error.
      const formData = new FormData();
      formData.append('type', assetType);
      formData.append('scope', assetScope);
      formData.append('name', name.trim());
      if (description.trim()) {
        formData.append('description', description.trim());
      }
      if (tags.length > 0) {
        formData.append('tags', tags.join(','));
      }
      if (assetScope === AssetScope.CAMPAIGN && selectedCampaignId) {
        formData.append('campaignId', selectedCampaignId);
      }
      formData.append('file', selectedFile);

      // How much has been sent, held under 100 until the server has answered:
      // it still checks and stores the file once the last byte arrives.
      const response = await api.uploadAsset(formData, (percent) => setUploadProgress(Math.min(percent, 99)));
      setUploadProgress(100);

      setTimeout(() => {
        onSuccess(response.asset);
        resetForm();
        onClose();
      }, 500);
    } catch (err) {
      if (saidByNotice(err)) return;
      setError(apiErrorMessage(err) || 'Failed to upload asset. Try again.');
      setUploadProgress(0);
    } finally {
      setUploading(false);
    }
  };

  const handleClose = () => {
    if (!uploading) {
      resetForm();
      onClose();
    }
  };

  if (!isOpen) return null;

  // Scope descriptions shown below the selector
  const scopeDescriptions: Record<AssetScope, string> = {
    // Not "only you" any more: access follows use. Once a map or token in one
    // of your campaigns points at this asset, that campaign's members can see
    // it — otherwise players got a blank battlemap and placeholder token art.
    [AssetScope.USER]: 'Yours, and usable in all your campaigns. Anyone in a campaign can see it once you use it there.',
    // A map picture is kept from players until the table is on a map using
    // it, wherever it is filed.
    [AssetScope.CAMPAIGN]: assetType === AssetType.MAP
      ? 'Shared with the selected campaign. Players see it once a map using it is on screen.'
      : 'Shared with all members of the selected campaign.',
    [AssetScope.GLOBAL]: 'Available to all users across all campaigns on this platform.',
  };

  // The scope in words, for the locked context banner
  const scopeWords: Record<AssetScope, string> = {
    [AssetScope.USER]: 'personal',
    [AssetScope.CAMPAIGN]: 'campaign',
    [AssetScope.GLOBAL]: 'global',
  };

  // Locked context banner label
  const lockedLabel = defaultType && defaultScope
    ? `Uploading as a ${scopeWords[defaultScope]} ${defaultType.toLowerCase()} asset`
    : defaultScope
    ? `Scope locked to ${scopeWords[defaultScope]}`
    : defaultCampaignId
    ? 'Campaign locked for this upload'
    : null;

  // Whether AVATAR type is active (scope is always USER, selector hidden)
  const isAvatarType = assetType === AssetType.AVATAR;

  return (
    <Modal open={isOpen} onClose={handleClose} title="Upload Asset" icon={Upload} size="lg" closeDisabled={uploading}>
          {/* Content */}
          <div className="space-y-6">
            <KeptWhileSignedOut typed={selectedFile !== null || [name, description, tagInput, ...tags].some((text) => text !== '')} then="then come back and press Upload." />
            {/* Locked context banner */}
            {lockedLabel && (
              <div className="flex items-center gap-2 px-3 py-2 bg-moss-green/10 border border-moss-green/20 rounded-lg text-sm text-brand-ink">
                <MapPin className="w-4 h-4 shrink-0" />
                <span>{lockedLabel}</span>
              </div>
            )}

            {/* Asset Type Selection — hidden when type is pre-locked */}
            {!defaultType && (
              <div>
                <span id={`${fieldId}-type`} className="block text-sm font-medium text-brand-ink mb-2">
                  Asset Type
                </span>
                <div role="group" aria-labelledby={`${fieldId}-type`} className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[
                    { type: AssetType.MAP, icon: MapPin, label: 'Map' },
                    { type: AssetType.TOKEN, icon: User, label: 'Token' },
                    { type: AssetType.AUDIO, icon: FileAudio, label: 'Audio' },
                    { type: AssetType.AVATAR, icon: User, label: 'Avatar' },
                  ].map(({ type, icon: Icon, label }) => (
                    <button
                      key={type}
                      onClick={() => setAssetType(type)}
                      aria-pressed={assetType === type}
                      disabled={uploading}
                      className={`p-4 rounded-lg border-2 transition-all ${
                        assetType === type
                          ? CHOICE_ON
                          : CHOICE
                      } disabled:opacity-50`}
                    >
                      <Icon className="w-6 h-6 mx-auto mb-2" />
                      <span className="text-sm font-medium">{label}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Personal or the one campaign, each saying what it means */}
            {campaignOption && !defaultScope && !isAvatarType && (
              <div>
                <span id={`${fieldId}-save-to`} className="block text-sm font-medium text-brand-ink mb-2">
                  Save to
                </span>
                <div role="group" aria-labelledby={`${fieldId}-save-to`} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {CAMPAIGN_OPTION_CHOICES.map(({ scope, icon: Icon, label, hint }) => (
                    <button
                      key={scope}
                      type="button"
                      onClick={() => setAssetScope(scope)}
                      disabled={uploading}
                      aria-pressed={assetScope === scope}
                      className={`p-4 rounded-lg border-2 transition-all flex flex-col items-center gap-1 text-center ${
                        assetScope === scope
                          ? CHOICE_ON
                          : CHOICE
                      } disabled:opacity-50`}
                    >
                      <Icon className="w-5 h-5" />
                      <span className="text-sm font-medium">{label}</span>
                      <span className="text-xs text-stone-gray">{hint}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Scope Selection — hidden when scope is pre-locked OR when type is AVATAR */}
            {!campaignOption && !defaultScope && !isAvatarType && (
              <div>
                <span id={`${fieldId}-scope`} className="block text-sm font-medium text-brand-ink mb-2">
                  Scope
                </span>
                <div role="group" aria-labelledby={`${fieldId}-scope`} className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {/* Personal — always visible */}
                  <button
                    onClick={() => setAssetScope(AssetScope.USER)}
                    aria-pressed={assetScope === AssetScope.USER}
                    disabled={uploading}
                    className={`p-4 rounded-lg border-2 transition-all flex flex-col items-center gap-1 ${
                      assetScope === AssetScope.USER
                        ? CHOICE_ON
                        : CHOICE
                    } disabled:opacity-50`}
                  >
                    <User className="w-5 h-5" />
                    <span className="text-sm font-medium">Personal</span>
                  </button>

                  {/* Campaign — only shown if user has campaigns */}
                  {hasCampaignAccess && (
                    <button
                      onClick={() => setAssetScope(AssetScope.CAMPAIGN)}
                      aria-pressed={assetScope === AssetScope.CAMPAIGN}
                      disabled={uploading}
                      className={`p-4 rounded-lg border-2 transition-all flex flex-col items-center gap-1 ${
                        assetScope === AssetScope.CAMPAIGN
                          ? CHOICE_ON
                          : CHOICE
                      } disabled:opacity-50`}
                    >
                      <Users className="w-5 h-5" />
                      <span className="text-sm font-medium">Campaign</span>
                    </button>
                  )}

                  {/* Global — only for admin or globalAssetManager */}
                  {canUploadGlobal && (
                    <button
                      onClick={() => setAssetScope(AssetScope.GLOBAL)}
                      aria-pressed={assetScope === AssetScope.GLOBAL}
                      disabled={uploading}
                      className={`p-4 rounded-lg border-2 transition-all flex flex-col items-center gap-1 ${
                        assetScope === AssetScope.GLOBAL
                          ? CHOICE_ON
                          : CHOICE
                      } disabled:opacity-50`}
                    >
                      <Globe className="w-5 h-5" />
                      <span className="text-sm font-medium">Global</span>
                    </button>
                  )}
                </div>
                <p className="mt-2 text-xs text-stone-gray">
                  {scopeDescriptions[assetScope]}
                </p>
                {campaignsFailed && (
                  <LoadFailed onRetry={loadCampaigns} className="mt-2">
                    Your campaigns could not be loaded, so none is offered to upload to.
                  </LoadFailed>
                )}
              </div>
            )}

            {/* AVATAR auto-scope notice */}
            {isAvatarType && !defaultScope && (
              <div className="flex items-center gap-2 px-3 py-2 bg-parchment/50 border border-moss-green/20 rounded-lg text-sm text-stone-gray">
                <User className="w-4 h-4 shrink-0 text-brand-ink" />
                <span>Avatars are always saved to your Personal library.</span>
              </div>
            )}

            {/* Campaign Selection — shown only when scope is CAMPAIGN and campaign not pre-locked */}
            {!defaultCampaignId && !campaignOption && assetScope === AssetScope.CAMPAIGN && (
              <div>
                <label htmlFor={`${fieldId}-campaign`} className="block text-sm font-medium text-brand-ink mb-2">
                  Select Campaign
                </label>
                <select
                  id={`${fieldId}-campaign`}
                  value={selectedCampaignId}
                  onChange={(e) => setSelectedCampaignId(e.target.value)}
                  disabled={uploading}
                  className="w-full px-4 py-2 bg-paper-white field-edge rounded-lg text-ink disabled:opacity-50"
                >
                  <option value="">-- Select a campaign --</option>
                  {dropdownCampaigns.map((campaign) => (
                    <option key={campaign.id} value={campaign.id}>
                      {campaign.name}
                    </option>
                  ))}
                </select>
                {dropdownCampaigns.length === 0 && (
                  <p className="mt-2 text-sm text-stone-gray">
                    {assetType === AssetType.TOKEN
                      ? 'You need to play in or run a campaign to upload tokens to it.'
                      : 'You need to be a GM of a campaign to upload campaign assets.'}
                  </p>
                )}
              </div>
            )}

            {/* File Upload Area */}
            <div>
              <span id={`${fieldId}-file`} className="block text-sm font-medium text-brand-ink mb-2">
                File
                <span className="ml-2 font-normal text-xs text-stone-gray">
                  max {formatUploadLimit(getUploadLimit(serverConfig, assetType))}
                </span>
              </span>
              <div
                role="group"
                aria-labelledby={`${fieldId}-file`}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                onClick={() => !uploading && fileInputRef.current?.click()}
                className={`relative border-2 border-dashed rounded-lg p-8 text-center cursor-pointer transition-all ${
                  isDragging
                    ? 'border-moss-green bg-moss-green/10'
                    : selectedFile
                    ? 'border-moss-green bg-moss-green/10'
                    : 'border-moss-green/30 hover:border-moss-green/50'
                } ${uploading ? 'opacity-50 cursor-not-allowed' : ''}`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  onChange={handleFileInputChange}
                  disabled={uploading}
                  className="hidden"
                  accept={UPLOAD_EXTENSIONS[assetType].length > 0 ? UPLOAD_EXTENSIONS[assetType].join(',') : undefined}
                />

                {/* The keyboard's way to the picker: a press is a click, which the
                    area above answers. Pointers go straight through it. */}
                <button
                  type="button"
                  disabled={uploading}
                  aria-describedby={selectedFile ? `${fieldId}-chosen` : undefined}
                  className="pointer-events-none absolute inset-0 rounded-lg focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-ink"
                >
                  <span className="sr-only">Choose a file</span>
                </button>

                {selectedFile ? (
                  <>
                    <FileImage className="w-12 h-12 mx-auto mb-3 text-brand-ink" />
                    <p id={`${fieldId}-chosen`} className="text-brand-ink font-medium">{selectedFile.name}</p>
                    <p className="text-sm text-stone-gray mt-1">
                      {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB
                    </p>
                  </>
                ) : (
                  <>
                    <Upload className="w-12 h-12 mx-auto mb-3 text-stone-gray/40" />
                    <p className="text-stone-gray font-medium mb-1">Drag and drop your file here</p>
                    <p className="text-sm text-stone-gray">or click to browse</p>
                  </>
                )}
              </div>
            </div>

            {/* Name */}
            <div>
              <label htmlFor={`${fieldId}-name`} className="block text-sm font-medium text-brand-ink mb-2">Name</label>
              <input
                id={`${fieldId}-name`}
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={uploading}
                maxLength={ASSET_LIMITS.maxNameLength}
                placeholder="Enter asset name..."
                className="w-full px-4 py-2 bg-paper-white field-edge rounded-lg text-ink disabled:opacity-50"
              />
            </div>

            {/* Description */}
            <div>
              <label htmlFor={`${fieldId}-description`} className="block text-sm font-medium text-brand-ink mb-2">
                Description (Optional)
              </label>
              <textarea
                id={`${fieldId}-description`}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                disabled={uploading}
                maxLength={ASSET_LIMITS.maxDescriptionLength}
                placeholder="Enter asset description..."
                rows={3}
                className="w-full px-4 py-2 bg-paper-white field-edge rounded-lg text-ink resize-none disabled:opacity-50"
              />
            </div>

            {/* Tags */}
            <div>
              <label htmlFor={`${fieldId}-tags`} className="block text-sm font-medium text-brand-ink mb-2">
                Tags (Optional)
              </label>
              <input
                id={`${fieldId}-tags`}
                type="text"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={handleAddTag}
                disabled={uploading}
                maxLength={ASSET_LIMITS.maxTagLength}
                placeholder="Type a tag and press Enter..."
                className="w-full px-4 py-2 bg-paper-white field-edge rounded-lg text-ink disabled:opacity-50"
              />
              {tagKept && (
                <p className="text-xs text-warm-gray mt-1">
                  {DRAWN_MAP_TAG_REFUSAL}
                </p>
              )}
              {atTagLimit && (
                <p className="text-xs text-warm-gray mt-1">
                  An asset can have at most {ASSET_LIMITS.maxTags} tags.
                </p>
              )}
              {tags.length > 0 && (
                <div className="flex items-center gap-2 flex-wrap mt-3">
                  {tags.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 px-3 py-1 bg-warm-amber/15 text-accent-ink rounded-full text-sm"
                    >
                      <TagIcon className="w-3 h-3" />
                      {tag}
                      <button
                        onClick={() => handleRemoveTag(tag)}
                        aria-label={`Remove tag ${tag}`}
                        disabled={uploading}
                        className="ml-1 hover:text-danger-ink transition-colors disabled:opacity-50"
                      >
                        <X className="w-3 h-3" aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Upload Progress */}
            {uploading && (
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm text-brand-ink">Uploading...</span>
                  <span className="text-sm text-stone-gray">{uploadProgress}%</span>
                </div>
                <div className="w-full h-2 bg-moss-green/20 rounded-full overflow-hidden">
                  <motion.div
                    initial={{ width: 0 }}
                    animate={{ width: `${uploadProgress}%` }}
                    className="h-full bg-moss-green"
                  />
                </div>
              </div>
            )}

            {/* Error Message */}
            {error && (
              <ErrorLine className="p-4 bg-danger/10 border border-danger/20 rounded-lg text-danger-ink text-sm">
                {error}
              </ErrorLine>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-3 p-6 border-t border-moss-green/20">
            <Button
              onClick={handleClose}
              disabled={uploading}
              variant="secondary" className="disabled:opacity-50"
            >
              Cancel
            </Button>
            <Button
              onClick={handleUpload}
              busy={uploading}
              disabled={!selectedFile || !name.trim()}
              className="flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {uploading ? (
                <>
                  <Loader className="w-5 h-5 animate-spin" />
                  Uploading...
                </>
              ) : (
                <>
                  <Upload className="w-5 h-5" />
                  Upload
                </>
              )}
            </Button>
          </div>
    </Modal>
  );
}
