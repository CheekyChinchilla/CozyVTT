// ============================================
// TokenManager
// GM slide-over panel for adding and managing tokens on the current map
// ============================================

import { DISPOSITION_PICKED } from '@/utils/tokenColours';
import { memo, useState, useEffect, useCallback, useId, useMemo, useRef } from 'react';
import {
  Swords,
  Loader2,
  Eye,
  EyeOff,
  HelpCircle,
  Ghost,
  Map as MapIcon,
  Trash2,
  ChevronRight,
  Plus,
  Upload,
  Edit2,
} from 'lucide-react';
import { useCampaign } from '@/contexts/CampaignContext';
import { useGameStore, useTokenListIgnoringMovement } from '@/stores/gameStore';
import api from '@/services/api';
import type { Asset, Campaign, CampaignMap, CreateTokenRequest, Token, TokenDisplayMode } from '@/types';
import { AssetType, AssetScope, TokenLayer, TokenType, TokenDisposition } from '@/types';
import { gmTokenControls } from '@/utils/gmTokenMenu';
import { apiErrorMessage } from '@/utils/errors';
import { saidByNotice } from '@/utils/signedOut';
import { TOKEN_LIMITS } from '@/constants/tokenLimits';
import SignedOutNotice from '@/components/common/SignedOutNotice';
import { useUnsavedWorkGuard } from '@/hooks/useUnsavedWorkGuard';
import Button from '@/components/ui/Button';
import SlideOver, { SlideOverClose, SlideOverTitle } from '@/components/ui/SlideOver';
import AssetGrid from '@/components/assets/AssetGrid';
import TokenDisplayModeField from './TokenDisplayModeField';
import TokenSizeField from './TokenSizeField';
import TokenVisionField from './TokenVisionField';
import { STARTING_SCALE } from '@/utils/distance';
import { mapScale } from '@/utils/rules/mapGrid';
import RemoveTokenDialog from './RemoveTokenDialog';
import { setTokenFlag } from '@/utils/tokenFlags';
import { tokenControllerStanding } from '@/utils/tokenCopy';
import { assetNameFrom } from '@/utils/assetName';
import { autoPlacement } from './map/viewCentre';
import { creatureHitPointWords, tokenHitPointWords } from '@/game-systems/hitPointWords';
import { useInstalledSystems } from '@/hooks/useInstalledSystems';
import { useStableHandler } from '@/hooks/useStableHandler';
import ErrorLine from '@/components/common/ErrorLine';
import { CHOICE, CHOICE_ON, PICTURE_CHOSEN } from '@/components/common/choice';
import { namesApart } from '@/utils/namesApart';
import { unlessBusy } from '@/utils/unlessBusy';

// ============================================
// Props
// ============================================

interface TokenManagerProps {
  isOpen: boolean;
  onClose: () => void;
  /** Opens the token editor on one of the map's tokens. */
  onEditToken?: (token: Token) => void;
}

// ============================================
// Token Row
// ============================================

interface TokenListRowProps {
  token: Token;
  /** Its name for its controls, told apart from another of the same name. */
  called: string;
  memberships: Campaign['memberships'];
  /** The maps it can be moved to. */
  otherMaps: CampaignMap[];
  isTogglingVis: boolean;
  isTogglingLyr: boolean;
  isDeleting: boolean;
  isShowingMapPicker: boolean;
  /** It is on its way to another map. */
  isMoving: boolean;
  onEditToken?: (token: Token) => void;
  onToggleObscured: (token: Token) => void;
  onToggleVisibility: (token: Token) => void;
  onToggleLayer: (token: Token) => void;
  /** Called with the token whose list of maps to show, or null for none. */
  onShowMapPicker: (tokenId: string | null) => void;
  onMoveToMap: (token: Token, mapId: string) => void;
  onRemove: (token: Token) => void;
}

/** One token on the map, drawn again only when something of its own changes. */
const TokenListRow = memo(function TokenListRow({
  token, called, memberships, otherMaps, isTogglingVis, isTogglingLyr, isDeleting, isShowingMapPicker, isMoving,
  onEditToken, onToggleObscured, onToggleVisibility, onToggleLayer, onShowMapPicker, onMoveToMap, onRemove,
}: TokenListRowProps) {
  const isSpirit = token.layer === TokenLayer.SPIRIT;
  const controller = tokenControllerStanding(token.controlledBy, memberships);
  const mapNames = namesApart(otherMaps.map((map) => map.name));
  return (
    <div className="glass-panel p-3">
      <div className="flex items-center gap-2">
        {/* Token avatar */}
        {token.imageUrl ? (
          <img
            src={token.imageUrl}
            alt={token.name}
            className="w-9 h-9 rounded-full object-cover shrink-0 border border-moss-green/20"
          />
        ) : (
          <div className="w-9 h-9 rounded-full bg-stone-gray/10 flex items-center justify-center shrink-0">
            <Swords className="w-4 h-4 text-stone-gray/30" />
          </div>
        )}

        {/* Name + badges */}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-charcoal truncate">
            {token.name}
          </p>
          <div className="flex items-center gap-1 mt-0.5 flex-wrap">
            <span
              className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                isSpirit
                  ? 'bg-spirit-purple/15 text-spirit-ink'
                  : 'bg-moss-green/10 text-brand-ink'
              }`}
            >
              {isSpirit ? 'Spirit' : 'Material'}
            </span>
            {!token.visible && (
              <span className="text-[10px] px-1.5 py-0.5 rounded-sm font-medium bg-stone-gray/10 text-stone-gray">
                Hidden
              </span>
            )}
            {controller.kind === 'player' && (
              <span className="text-[10px] px-1.5 py-0.5 rounded-sm font-medium bg-warm-amber/10 text-accent-ink">
                {controller.name}
              </span>
            )}
            {controller.kind === 'not a player' && (
              <span
                className="text-[10px] px-1.5 py-0.5 rounded-sm font-medium bg-stone-gray/10 text-stone-gray"
                title="No longer a player in this campaign, so they cannot move this token. Choose who controls it in Edit Token."
              >
                {controller.name ?? 'Former member'}, not a player
              </span>
            )}
          </div>
        </div>

        {/* Action buttons */}
        <div className="flex items-center gap-0.5 shrink-0">
          {onEditToken && (
            <button
              onClick={() => onEditToken(token)}
              className="p-1.5 rounded-sm hover:bg-moss-green/10 text-brand-ink transition-colors"
              title="Edit token"
              aria-label={`Edit ${called}`}
            >
              <Edit2 className="w-3.5 h-3.5" />
            </button>
          )}

          {/* Obscure / reveal identity */}
          <button
            onClick={unlessBusy(isTogglingVis, () => onToggleObscured(token))}
            aria-disabled={isTogglingVis}
            className="p-1.5 rounded-sm hover:bg-moss-green/10 transition-colors"
            title={token.obscured ? 'Reveal identity' : 'Obscure identity'}
            aria-label={token.obscured ? `Reveal identity of ${called}` : `Obscure identity of ${called}`}
          >
            <HelpCircle className={`w-3.5 h-3.5 ${token.obscured ? 'text-brand-ink' : 'text-stone-gray'}`} />
          </button>

          {/* Visibility toggle */}
          <button
            onClick={unlessBusy(isTogglingVis, () => onToggleVisibility(token))}
            aria-disabled={isTogglingVis}
            className="p-1.5 rounded-sm hover:bg-moss-green/10 transition-colors"
            title={token.visible ? 'Hide from players' : 'Show to players'}
            aria-label={token.visible ? `Hide ${called} from players` : `Show ${called} to players`}
          >
            {isTogglingVis ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-stone-gray" />
            ) : token.visible ? (
              <Eye className="w-3.5 h-3.5 text-brand-ink" />
            ) : (
              <EyeOff className="w-3.5 h-3.5 text-stone-gray" />
            )}
          </button>

          {/* Spirit layer toggle. An object keeps to the material
             plane, as on the map's right-click menu; one already
             on the spirit layer is offered only the way back. */}
          {(gmTokenControls(token.type).crossPlanes || isSpirit) && (
            <button
              onClick={unlessBusy(isTogglingLyr, () => onToggleLayer(token))}
              aria-disabled={isTogglingLyr}
              className="p-1.5 rounded-sm hover:bg-spirit-purple/10 transition-colors"
              title={isSpirit ? 'Return to Material Plane' : 'Send to Spirit Realm'}
              aria-label={isSpirit ? `Return ${called} to Material Plane` : `Send ${called} to Spirit Realm`}
            >
              {isTogglingLyr ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-stone-gray" />
              ) : (
                <Ghost
                  className={`w-3.5 h-3.5 ${
                    isSpirit ? 'text-spirit-ink' : 'text-stone-gray'
                  }`}
                />
              )}
            </button>
          )}

          {/* Move to another map */}
          {otherMaps.length > 0 && (
            <button
              onClick={() => onShowMapPicker(isShowingMapPicker ? null : token.id)}
              className={`p-1.5 rounded transition-colors ${
                isShowingMapPicker
                  ? 'bg-warm-amber/15 text-accent-ink'
                  : 'hover:bg-warm-amber/10 text-stone-gray hover:text-accent-ink'
              }`}
              title="Move to another map"
              aria-expanded={isShowingMapPicker}
              aria-label={`Move ${called} to another map`}
            >
              <MapIcon className="w-3.5 h-3.5" />
            </button>
          )}

          {/* Delete */}
          <button
            onClick={unlessBusy(isDeleting, () => onRemove(token))}
            aria-disabled={isDeleting}
            className="p-1.5 rounded-sm hover:bg-danger/10 transition-colors"
            title="Remove from map"
            aria-label={`Remove ${called} from map`}
          >
            {isDeleting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-stone-gray" />
            ) : (
              <Trash2 className="w-3.5 h-3.5 text-danger-ink" />
            )}
          </button>
        </div>
      </div>

      {/* Inline map picker for Move to Map */}
      {isShowingMapPicker && (
        <div className="mt-2 pt-2 border-t border-moss-green/10">
          <p className="text-[11px] text-stone-gray mb-1.5">
            Move to which map?
          </p>
          {isMoving ? (
            <div className="flex items-center gap-2 text-stone-gray text-xs py-1">
              <Loader2 className="w-3 h-3 animate-spin" />
              Moving token…
            </div>
          ) : (
            <div className="space-y-0.5">
              {otherMaps.map((m, index) => (
                <button
                  key={m.id}
                  aria-label={mapNames[index]}
                  onClick={() => onMoveToMap(token, m.id)}
                  className="w-full text-left px-2 py-1.5 text-xs text-charcoal hover:bg-moss-green/10 rounded-sm flex items-center gap-1.5 transition-colors"
                >
                  <ChevronRight className="w-3 h-3 text-stone-gray" />
                  {m.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
});

// ============================================
// Component
// ============================================

export default function TokenManager({ isOpen, onClose, onEditToken }: TokenManagerProps) {
  const { campaign, viewedMap } = useCampaign();
  // A creature's hit points are called as the
  // campaign's package calls a creature's, once the page holds its definition.
  useInstalledSystems();
  const hpWords = creatureHitPointWords(campaign?.gameSystem);
  // Manager lists tokens by name/flags — no need to re-render on moves.
  const tokens = useTokenListIgnoringMovement();

  // ── Asset picker state ──
  // The picker grid fetches and searches the pictures itself; these are what
  // was typed into its search box, and pictures uploaded here, shown first.
  const [pictureSearch, setPictureSearch] = useState('');
  const [uploadedPictures, setUploadedPictures] = useState<Asset[]>([]);
  const [selectedAsset, setSelectedAsset] = useState<Asset | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ── Add-token form state ──
  const [tokenName, setTokenName] = useState('');
  const [tokenSize, setTokenSize] = useState({ width: 1, height: 1 });
  const sizeLabelId = useId();
  const [tokenLayer, setTokenLayer] = useState<TokenLayer>(TokenLayer.TOKEN);
  const [assignTo, setAssignTo] = useState<string>('none');
  // The character a Player token stands for; empty for none.
  const [characterId, setCharacterId] = useState('');
  const [isAdding, setIsAdding] = useState(false);

  // ── Token type fields ──
  const [tokenType, setTokenType] = useState<TokenType>(TokenType.NPC);
  const [displayMode, setDisplayMode] = useState<TokenDisplayMode>('pog');
  const displayModeLabelId = useId();
  const typeLabelId = useId();
  const dispositionLabelId = useId();
  const layerLabelId = useId();
  const nameBoxId = useId();
  const hpMaxBoxId = useId();
  const initiativeBoxId = useId();
  const notesBoxId = useId();
  const [disposition, setDisposition] = useState<TokenDisposition>(TokenDisposition.HOSTILE);
  const [hpMax, setHpMax] = useState<number>(0);
  const [tokenNotes, setTokenNotes] = useState('');
  const [showHpBar, setShowHpBar] = useState(true);
  const [initiative, setInitiative] = useState<string>('');
  const [sightRadius, setSightRadius] = useState(0);
  // Placing a token already hidden. Offered for the tokens that are secrets
  // (see utils/gmTokenMenu.ts). An object defaults to hidden, which is what
  // a secret door or a trapped chest wants; a creature defaults to visible, so
  // an ordinary monster is not placed invisible by accident. The form opens on
  // NPC, and the type buttons keep the two in step.
  const [placeHidden, setPlaceHidden] = useState(false);

  // ── Token list action state ──
  const [movingTokenId, setMovingTokenId] = useState<string | null>(null);
  const [isMovingTokenMap, setIsMovingTokenMap] = useState(false);
  const [togglingVisibilityId, setTogglingVisibilityId] = useState<string | null>(null);
  const [togglingLayerId, setTogglingLayerId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // The token whose Remove button was clicked, until it is confirmed or cancelled.
  const [tokenToRemove, setTokenToRemove] = useState<Token | null>(null);

  const [error, setError] = useState<string | null>(null);

  // Cleared each time the manager opens, as it was when it fetched itself.
  useEffect(() => {
    if (isOpen) setError(null);
  }, [isOpen]);

  // ── Derived values ──
  // Only a player can be given a token; the server refuses a spectator.
  const players = campaign?.memberships?.filter((m) => m.role === 'PLAYER') ?? [];
  const characters = [...(campaign?.characters ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const ownerName = (userId: string) =>
    campaign?.memberships?.find((m) => m.userId === userId)?.user?.displayName ?? 'unknown owner';
  const pickedCharacter = tokenType === TokenType.PLAYER ? characters.find((c) => c.id === characterId) : undefined;

  // Picking a character names the token after it, unless a name is typed or
  // it still has the last character's, and gives it to the character's owner
  // while they are a player; the GM can change either before placing it.
  const pickCharacter = (id: string) => {
    const previous = characters.find((c) => c.id === characterId);
    const next = characters.find((c) => c.id === id);
    setCharacterId(id);
    if (!next) return;
    if (!tokenName.trim() || tokenName === previous?.name) setTokenName(next.name);
    setAssignTo(players.some((m) => m.userId === next.userId) ? next.userId : 'none');
  };
  const maps = campaign?.maps;
  const viewedMapId = viewedMap?.id;
  const otherMaps = useMemo(() => (maps ?? []).filter((m) => m.id !== viewedMapId), [maps, viewedMapId]);
  const canAdd = !!tokenName.trim() && !!viewedMap;
  const signedOut = useUnsavedWorkGuard(isOpen && (tokenName.trim() !== '' || tokenNotes.trim() !== ''), { ofCampaign: true });

  // ============================================
  // Add Token
  // ============================================

  const handleSelectAsset = (asset: Asset) => {
    setSelectedAsset(asset);
    // Pre-fill name from asset name only if the field is still empty
    if (!tokenName) setTokenName(asset.name || asset.originalName || '');
  };

  const handleFileChange = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !campaign) return;
    // Reset file input so the same file can be re-uploaded if needed
    e.target.value = '';

    setIsUploading(true);
    setUploadError(null);

    const baseName = file.name.replace(/\.[^.]+$/, '');
    const formData = new FormData();
    formData.append('file', file);
    formData.append('type', AssetType.TOKEN);
    formData.append('scope', AssetScope.CAMPAIGN);
    formData.append('campaignId', campaign.id);
    formData.append('name', assetNameFrom(baseName));

    try {
      const { asset } = await api.uploadAsset(formData);
      setUploadedPictures((prev) => [asset, ...prev]);
      setSelectedAsset(asset);
      setTokenName((prev) => prev || asset.name || baseName);
    } catch (err) {
      setUploadError(apiErrorMessage(err) || 'Upload failed - check file type and size');
    } finally {
      setIsUploading(false);
    }
  }, [campaign]);

  const handleAddToken = useCallback(async () => {
    if (!campaign || !viewedMap || !tokenName.trim()) return;
    setIsAdding(true);
    setError(null);

    // Placed near the middle of what the GM is looking at, on a free square
    // or hex (the server settles it, and numbers a name the map already has).
    // An object keeps to the material plane.
    const layer = tokenType === TokenType.OBJECT ? TokenLayer.TOKEN : tokenLayer;
    try {
      // Build type-specific payload
      const basePayload = {
        name: tokenName.trim(),
        imageUrl: selectedAsset?.id || pickedCharacter?.tokenImageUrl || '',
        ...autoPlacement(viewedMap, { size: tokenSize, layer }),
        size: tokenSize,
        layer,
        type: tokenType,
        displayMode,
        conditions: [] as string[],
      };

      let tokenPayload: CreateTokenRequest;
      if (tokenType === TokenType.PLAYER) {
        tokenPayload = {
          ...basePayload,
          characterId: pickedCharacter?.id ?? null,
          visible: true,
          controlledBy: assignTo !== 'none' ? assignTo : null,
          disposition: null,
          hp: null,
          showHpBar: false,
          notes: '',
          initiative: null,
          sightRadius,
        };
      } else if (tokenType === TokenType.NPC) {
        const hpValue = hpMax > 0 ? { current: hpMax, max: hpMax, temp: 0 } : null;
        tokenPayload = {
          ...basePayload,
          visible: !placeHidden,
          controlledBy: assignTo !== 'none' ? assignTo : null,
          disposition,
          hp: hpValue,
          showHpBar: hpMax > 0 ? showHpBar : false,
          notes: tokenNotes.trim(),
          initiative: initiative !== '' ? parseInt(initiative, 10) : null,
          sightRadius,
        };
      } else {
        // Object
        tokenPayload = {
          ...basePayload,
          visible: !placeHidden,
          controlledBy: null,
          disposition: null,
          hp: null,
          showHpBar: false,
          notes: tokenNotes.trim(),
          initiative: null,
        };
      }

      const result = await api.addToken(campaign.id, viewedMap.id, tokenPayload);

      // Optimistic local update then broadcast so other clients get the new token
      useGameStore.getState().addToken(result.token, viewedMap.id);

      // Reset form (keep asset selected in case GM wants to place another)
      setTokenName('');
      setTokenSize({ width: 1, height: 1 });
      setTokenLayer(TokenLayer.TOKEN);
      setAssignTo('none');
      setCharacterId('');
      setDisplayMode('pog');
      setHpMax(0);
      setTokenNotes('');
      setShowHpBar(true);
      setInitiative('');
      setSightRadius(0);
      setPlaceHidden(tokenType === TokenType.OBJECT);
    } catch (err) {
      if (saidByNotice(err)) return;
      setError(apiErrorMessage(err) || 'Failed to add token to map. Try again.');
    } finally {
      setIsAdding(false);
    }
  }, [campaign, viewedMap, selectedAsset, pickedCharacter, tokenName, tokenSize, tokenLayer, assignTo, tokenType, displayMode, disposition, hpMax, tokenNotes, showHpBar, initiative, sightRadius, placeHidden]);

  // ============================================
  // Token List Actions
  // ============================================

  const handleToggleVisibility = async (token: Token) => {
    if (!campaign || !viewedMap) return;
    setTogglingVisibilityId(token.id);
    setError(null);
    try {
      await setTokenFlag(campaign.id, viewedMap.id, token, 'visible', !token.visible);
    } catch (err) {
      setError(apiErrorMessage(err) || 'Failed to toggle token visibility. Try again.');
    } finally {
      setTogglingVisibilityId(null);
    }
  };

  const handleToggleObscured = async (token: Token) => {
    if (!campaign || !viewedMap) return;
    setTogglingVisibilityId(token.id);
    setError(null);
    try {
      await setTokenFlag(campaign.id, viewedMap.id, token, 'obscured', !token.obscured);
    } catch (err) {
      setError(apiErrorMessage(err) || 'Failed to toggle token identity. Try again.');
    } finally {
      setTogglingVisibilityId(null);
    }
  };

  const handleToggleLayer = async (token: Token) => {
    if (!campaign || !viewedMap) return;
    setTogglingLayerId(token.id);
    setError(null);
    const newLayer = token.layer === TokenLayer.TOKEN ? TokenLayer.SPIRIT : TokenLayer.TOKEN;
    try {
      await api.updateToken(campaign.id, viewedMap.id, token.id, { layer: newLayer });
      useGameStore.getState().patchToken(token.id, { layer: newLayer }, viewedMap.id);
    } catch (err) {
      setError(apiErrorMessage(err) || 'Failed to move token between layers. Try again.');
    } finally {
      setTogglingLayerId(null);
    }
  };

  const handleMoveToMap = async (token: Token, targetMapId: string) => {
    if (!campaign || !viewedMap) return;
    setIsMovingTokenMap(true);
    setError(null);

    const targetMap = campaign.maps?.find((m) => m.id === targetMapId);
    if (!targetMap) return;

    try {
      // One request: the server moves the token as it is, clamped onto the
      // target map, and tells everyone on this map itself.
      await api.moveTokens(campaign.id, viewedMap.id, [token.id], targetMap.id);

      useGameStore.getState().removeToken(token.id, viewedMap.id);
      setMovingTokenId(null);
    } catch (err) {
      setError(apiErrorMessage(err) || 'Failed to move token to map. Try again.');
    } finally {
      setIsMovingTokenMap(false);
    }
  };

  const handleDelete = async (token: Token) => {
    if (!campaign || !viewedMap) return;
    setTokenToRemove(null);
    setDeletingId(token.id);
    setError(null);
    try {
      await api.deleteToken(campaign.id, viewedMap.id, token.id);
      useGameStore.getState().removeToken(token.id, viewedMap.id);
    } catch (err) {
      setError(apiErrorMessage(err) || 'Failed to remove token from map. Try again.');
    } finally {
      setDeletingId(null);
    }
  };

  // The same functions at each draw, so a row is drawn again only for its own
  // token: a map can hold a thousand, and every letter typed in the form above
  // draws the panel.
  const editRow = useStableHandler((token: Token) => onEditToken?.(token));
  const toggleRowObscured = useStableHandler(handleToggleObscured);
  const toggleRowVisibility = useStableHandler(handleToggleVisibility);
  const toggleRowLayer = useStableHandler(handleToggleLayer);
  const moveRowToMap = useStableHandler(handleMoveToMap);

  // ============================================
  // Render
  // ============================================

  const tokenNames = namesApart(tokens.map((token) => token.name));

  return (
    <>
    <SlideOver
      open={isOpen}
      onClose={onClose}
      className="max-w-sm bg-paper-white shadow-2xl overflow-y-auto flex flex-col"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-4 border-b border-moss-green/20 bg-parchment/60 sticky top-0 z-10">
        <div className="flex items-center gap-2">
          <Swords className="w-5 h-5 text-brand-ink" />
          <SlideOverTitle className="text-lg font-bold text-brand-ink">Token Manager</SlideOverTitle>
        </div>
        <SlideOverClose className="btn-secondary p-1.5" iconClassName="w-4 h-4" title="Close" />
      </div>

      {/* Body */}
      <div data-panel-end="" className="flex-1 overflow-y-auto p-5 space-y-6">
        {signedOut && <SignedOutNotice className="mb-0" kept="What you typed is still here, but the token can't be added until you sign in again." then="then come back and add it." />}

        {/* Error */}
        {error && (
          <ErrorLine className="px-4 py-3 bg-danger/10 border border-danger/20 text-danger-ink text-sm rounded-cozy">
            {error}
          </ErrorLine>
        )}

        {/* ── Section 1: Add Token ── */}
        <section>
          <h3 className="text-sm font-semibold text-stone-gray uppercase tracking-wide mb-3">
            Add Token
          </h3>

          {/* Token Type Selector */}
          <div className="mb-3">
            <span id={typeLabelId} className="text-xs text-stone-gray font-medium block mb-1">
              Token Type
            </span>
            <div role="group" aria-labelledby={typeLabelId} className="flex gap-2">
              {([
                { type: TokenType.PLAYER, label: 'Player' },
                { type: TokenType.NPC,    label: 'NPC / Creature' },
                { type: TokenType.OBJECT, label: 'Object' },
              ] as const).map(({ type, label }) => (
                <button
                  key={type}
                  aria-pressed={tokenType === type}
                  onClick={() => { setTokenType(type); setPlaceHidden(type === TokenType.OBJECT); }}
                  className={`flex-1 py-1.5 text-xs rounded-cozy border transition-all ${
                    tokenType === type
                      ? `${CHOICE_ON} font-semibold`
                      : CHOICE
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {tokenType === TokenType.PLAYER && (
              <p className="text-[10px] text-stone-gray mt-1">
                A player token stands for a character: the token opens its sheet and rolls with its numbers. For summoned creatures, use NPC type and assign a player as controller.
              </p>
            )}
          </div>

          {/* The character a Player token stands for */}
          {tokenType === TokenType.PLAYER && (
            <div className="mb-3">
              {characters.length > 0 ? (
                <>
                  <label htmlFor="token-manager-character" className="text-xs text-stone-gray font-medium block mb-1">
                    Character
                  </label>
                  <select
                    id="token-manager-character"
                    value={characterId}
                    onChange={(e) => pickCharacter(e.target.value)}
                    className="input-cozy w-full text-sm"
                  >
                    <option value="">No character</option>
                    {characters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({ownerName(c.userId)})
                      </option>
                    ))}
                  </select>
                </>
              ) : (
                <p className="text-[10px] text-stone-gray">
                  No characters are in this campaign yet. A player brings one from their Characters page.
                </p>
              )}
            </div>
          )}

          {/* Asset picker grid */}
          <div className="mb-3">
            {/* Hidden file input for inline upload */}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleFileChange}
            />

            <div className="flex items-center justify-between mb-2">
              <p className="text-xs text-stone-gray">Token image (optional - uses placeholder if empty):</p>
              <button
                onClick={unlessBusy(isUploading, () => fileInputRef.current?.click())}
                aria-disabled={isUploading}
                title="Upload a new token image"
                className="flex items-center gap-1 text-xs text-brand-ink hover:text-ink disabled:opacity-40 transition-colors"
              >
                {isUploading ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Upload className="w-3 h-3" />
                )}
                {isUploading ? 'Uploading…' : 'Upload'}
              </button>
            </div>
            {uploadError && (
              <p role="alert" className="text-[11px] text-danger-ink mb-1.5">{uploadError}</p>
            )}
            <input
              type="search"
              value={pictureSearch}
              onChange={(e) => setPictureSearch(e.target.value)}
              aria-label="Search token pictures"
              placeholder="Search by name or tag"
              className="input-cozy w-full text-sm mb-1.5"
            />
            <AssetGrid
              type={AssetType.TOKEN}
              search={pictureSearch}
              prepend={uploadedPictures}
              emptyMessage="No token pictures yet. Upload one above, or add some in the Asset Library."
              selectedId={selectedAsset?.id ?? null}
              onSelect={(asset) => (asset ? handleSelectAsset(asset) : setSelectedAsset(null))}
              columns={4}
              maxHeightClass="max-h-44"
              leadingItem={
                <button
                  type="button"
                  aria-pressed={!selectedAsset}
                  onClick={() => setSelectedAsset(null)}
                  title="Use colored-letter placeholder"
                  className={`relative rounded-cozy overflow-hidden border-2 aspect-square transition-all flex items-center justify-center ${
                    !selectedAsset
                      ? `${PICTURE_CHOSEN} bg-ink/10`
                      : 'border-field-edge hover:border-brand-ink bg-ink/5'
                  }`}
                >
                  <span className="text-lg font-bold text-ink-secondary">?</span>
                  <span className="absolute bottom-0.5 text-[8px] text-ink-muted">None</span>
                </button>
              }
            />
          </div>

          {/* Token Name */}
          <div className="mb-3">
            <label htmlFor={nameBoxId} className="text-xs text-stone-gray font-medium block mb-1">
              Token Name
            </label>
            <input
              id={nameBoxId}
              type="text"
              value={tokenName}
              maxLength={TOKEN_LIMITS.maxNameLength}
              onChange={(e) => setTokenName(e.target.value)}
              placeholder="e.g. Goblin, Party Wizard…"
              className="input-cozy w-full text-sm"
            />
          </div>

          {/* Display Mode Selector — all token types */}
          <div className="mb-3">
            <span id={displayModeLabelId} className="text-xs text-stone-gray font-medium block mb-1">
              Display Mode
            </span>
            <TokenDisplayModeField value={displayMode} onChange={setDisplayMode} labelledBy={displayModeLabelId} />
          </div>

          {/* NPC-specific fields */}
          {tokenType === TokenType.NPC && (
            <>
              {/* Disposition */}
              <div className="mb-3">
                <span id={dispositionLabelId} className="text-xs text-stone-gray font-medium block mb-1">
                  Disposition
                </span>
                <div role="group" aria-labelledby={dispositionLabelId} className="flex gap-2">
                  {([
                    { d: TokenDisposition.FRIENDLY, label: 'Friendly', color: 'teal' },
                    { d: TokenDisposition.NEUTRAL,  label: 'Neutral',  color: 'amber' },
                    { d: TokenDisposition.HOSTILE,  label: 'Hostile',  color: 'red' },
                  ] as const).map(({ d, label, color }) => (
                    <button
                      key={d}
                      aria-pressed={disposition === d}
                      onClick={() => setDisposition(d)}
                      className={`flex-1 py-1.5 text-xs rounded-cozy border transition-all ${
                        disposition === d
                          ? color === 'teal'  ? DISPOSITION_PICKED.friendly
                          : color === 'amber' ? DISPOSITION_PICKED.neutral
                          :                    DISPOSITION_PICKED.hostile
                          : CHOICE
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Hit points' maximum */}
              <div className="mb-3">
                <label htmlFor={hpMaxBoxId} className="text-xs text-stone-gray font-medium block mb-1 wrap-anywhere">
                  {hpWords.short} Max <span className="font-normal">(0 = no {hpWords.short} bar)</span>
                </label>
                <input
                  id={hpMaxBoxId}
                  type="number"
                  min={0}
                  value={hpMax}
                  onChange={(e) => setHpMax(Math.max(0, parseInt(e.target.value, 10) || 0))}
                  className="input-cozy w-full text-sm"
                />
                {hpMax > 0 && (
                  <label className="flex items-center gap-2 mt-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showHpBar}
                      onChange={(e) => setShowHpBar(e.target.checked)}
                      className="rounded-sm"
                    />
                    <span className="text-xs text-stone-gray wrap-anywhere">Show {hpWords.short} bar to players</span>
                  </label>
                )}
              </div>

              {/* Initiative */}
              <div className="mb-3">
                <label htmlFor={initiativeBoxId} className="text-xs text-stone-gray font-medium block mb-1">
                  Initiative <span className="font-normal">(optional)</span>
                </label>
                <input
                  id={initiativeBoxId}
                  type="number"
                  value={initiative}
                  onChange={(e) => setInitiative(e.target.value)}
                  placeholder="e.g. 14"
                  className="input-cozy w-full text-sm"
                />
              </div>

              {/* GM Notes */}
              <div className="mb-3">
                <label htmlFor={notesBoxId} className="text-xs text-stone-gray font-medium block mb-1">
                  GM Notes <span className="font-normal">(not shown to players)</span>
                </label>
                <textarea
                  id={notesBoxId}
                  value={tokenNotes}
                  maxLength={TOKEN_LIMITS.maxNotesLength}
                  onChange={(e) => setTokenNotes(e.target.value)}
                  placeholder="Guard post, key holder…"
                  rows={2}
                  className="input-cozy w-full text-sm resize-none"
                />
              </div>
            </>
          )}

          {/* Hidden on placement — NPCs and objects, the tokens that are secrets */}
          {gmTokenControls(tokenType).placeHidden && (
            <div className="mb-3">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={placeHidden}
                  onChange={(e) => setPlaceHidden(e.target.checked)}
                  className="rounded-sm"
                />
                <span className="text-xs text-stone-gray">Hidden from players on placement</span>
              </label>
              <p className="text-[10px] text-stone-gray mt-0.5">
                Reveal later by right-clicking it - useful for a monster waiting in a room, a secret door, a trapped chest.
              </p>
            </div>
          )}

          {/* Object-specific fields */}
          {tokenType === TokenType.OBJECT && (
            <>
              {/* GM Notes */}
              <div className="mb-3">
                <label htmlFor={notesBoxId} className="text-xs text-stone-gray font-medium block mb-1">
                  GM Notes <span className="font-normal">(not shown to players)</span>
                </label>
                <textarea
                  id={notesBoxId}
                  value={tokenNotes}
                  maxLength={TOKEN_LIMITS.maxNotesLength}
                  onChange={(e) => setTokenNotes(e.target.value)}
                  placeholder="Locked with iron key…"
                  rows={2}
                  className="input-cozy w-full text-sm resize-none"
                />
              </div>
            </>
          )}

          {/* Size */}
          <div className="mb-3">
            <span id={sizeLabelId} className="text-xs text-stone-gray font-medium block mb-1">
              Size (grid cells)
            </span>
            <TokenSizeField value={tokenSize} onChange={setTokenSize} labelledBy={sizeLabelId} />
          </div>

          {/* Layer (not shown for Object — always placed on material plane) */}
          {tokenType !== TokenType.OBJECT && (
            <div className="mb-3">
              <span id={layerLabelId} className="text-xs text-stone-gray font-medium block mb-1">
                Place on Layer
              </span>
              <div role="group" aria-labelledby={layerLabelId} className="flex gap-2">
                <button
                  aria-pressed={tokenLayer === TokenLayer.TOKEN}
                  onClick={() => setTokenLayer(TokenLayer.TOKEN)}
                  className={`flex-1 py-1.5 text-xs rounded-cozy border transition-all ${
                    tokenLayer === TokenLayer.TOKEN
                      ? `${CHOICE_ON} font-semibold`
                      : CHOICE
                  }`}
                >
                  Material Plane
                </button>
                <button
                  aria-pressed={tokenLayer === TokenLayer.SPIRIT}
                  onClick={() => setTokenLayer(TokenLayer.SPIRIT)}
                  className={`flex-1 py-1.5 text-xs rounded-cozy border transition-all ${
                    tokenLayer === TokenLayer.SPIRIT
                      ? 'border-spirit-ink inset-ring inset-ring-spirit-ink bg-spirit-purple/10 text-spirit-ink font-semibold'
                      : CHOICE
                  }`}
                >
                  Spirit Realm
                </button>
              </div>
            </div>
          )}

          {/* Darkvision (NPC and Player only; objects do not see) */}
          {tokenType !== TokenType.OBJECT && (
            <TokenVisionField value={sightRadius} onChange={setSightRadius} scale={viewedMap ? mapScale(viewedMap) : STARTING_SCALE} />
          )}

          {/* Assign to player (NPC and Player only) */}
          {tokenType !== TokenType.OBJECT && players.length > 0 && (
            <div className="mb-3">
              <label htmlFor="token-manager-controller" className="text-xs text-stone-gray font-medium block mb-1">
                Controlled by
              </label>
              <select
                id="token-manager-controller"
                value={assignTo}
                onChange={(e) => setAssignTo(e.target.value)}
                className="input-cozy w-full text-sm"
              >
                <option value="none">Nobody (GM controls)</option>
                {players.map((m) => (
                  <option key={m.userId} value={m.userId}>
                    {m.user?.displayName ?? m.userId}
                  </option>
                ))}
              </select>
            </div>
          )}

          {!viewedMap && (
            <p className="text-xs text-warning-ink mb-2">
              No map is currently loaded - load a map first.
            </p>
          )}

          <Button
            onClick={handleAddToken}
            busy={isAdding}
            disabled={!canAdd}
            className="w-full flex items-center justify-center gap-2"
          >
            {isAdding ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Plus className="w-4 h-4" />
            )}
            {isAdding ? 'Placing…' : 'Place on Map'}
          </Button>
          <p className="text-[10px] text-stone-gray mt-1.5 text-center">
            Token is placed at the map center - drag it into position afterwards.
          </p>
        </section>

        {/* ── Section 2: Tokens on This Map ── */}
        <section>
          <h3 className="text-sm font-semibold text-stone-gray uppercase tracking-wide mb-1">
            Tokens on Map
            {tokens.length > 0 && (
              <span className="ml-2 text-xs font-normal normal-case text-stone-gray">
                ({tokens.length})
              </span>
            )}
          </h3>

          {!viewedMap ? (
            <p className="text-sm text-stone-gray italic">No map loaded.</p>
          ) : tokens.length === 0 ? (
            <p className="text-sm text-stone-gray italic">
              No tokens on this map yet. Add one above.
            </p>
          ) : (
            <div className="space-y-2">
              {tokens.map((token, index) => (
                <TokenListRow
                  key={token.id}
                  token={token}
                  called={tokenNames[index]}
                  memberships={campaign?.memberships}
                  otherMaps={otherMaps}
                  isTogglingVis={togglingVisibilityId === token.id}
                  isTogglingLyr={togglingLayerId === token.id}
                  isDeleting={deletingId === token.id}
                  isShowingMapPicker={movingTokenId === token.id}
                  isMoving={movingTokenId === token.id && isMovingTokenMap}
                  onEditToken={onEditToken && editRow}
                  onToggleObscured={toggleRowObscured}
                  onToggleVisibility={toggleRowVisibility}
                  onToggleLayer={toggleRowLayer}
                  onShowMapPicker={setMovingTokenId}
                  onMoveToMap={moveRowToMap}
                  onRemove={setTokenToRemove}
                />
              ))}
            </div>
          )}
        </section>
      </div>
    </SlideOver>
    <RemoveTokenDialog
      token={tokenToRemove}
      hitPoints={tokenToRemove ? tokenHitPointWords(tokenToRemove, campaign?.gameSystem).text : undefined}
      onConfirm={() => tokenToRemove && handleDelete(tokenToRemove)}
      onCancel={() => setTokenToRemove(null)}
    />
    </>
  );
}
