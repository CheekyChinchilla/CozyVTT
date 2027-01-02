// ============================================
// TokenRoster
// GM-only compact list of tokens on the current map
// Grouped by type (Player / NPC / Object)
// Actions: Edit (NPC/Object), Duplicate, Remove
// ============================================

import { hpTier, tokenPlaceholder } from '@/utils/tokenColours';
import { memo, useState, useCallback, useId } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Trash2,
  Edit2,
  Eye,
  EyeOff,
  HelpCircle,
  Loader2,
} from 'lucide-react';
import { useCampaign } from '@/contexts/CampaignContext';
import { useInstalledSystems } from '@/hooks/useInstalledSystems';
import { useStableHandler } from '@/hooks/useStableHandler';
import { useToast } from '@/contexts/ToastContext';
import { useGameStore, useTokenListIgnoringMovement } from '@/stores/gameStore';
import api from '@/services/api';
import { setTokenFlag } from '@/utils/tokenFlags';
import type { Token } from '@/types';
import { TokenType } from '@/types';
import { newSizeNote } from '@/utils/newTokenSize';
import { tokenCopyRequest, copyController, copyPosition, NO_PLACE_TO_COPY } from '@/utils/tokenCopy';
import { apiErrorMessage } from '@/utils/errors';
import RemoveTokenDialog from './RemoveTokenDialog';
import { tokenHitPointWords } from '@/game-systems/hitPointWords';
import { MAP_REFRESHED, placedDrawnOn, readAgainAfterUpdate } from './npc-stat-blocks/statBlockReload';
import { namesApart } from '@/utils/namesApart';
import { unlessBusy } from '@/utils/unlessBusy';

// ============================================
// Props
// ============================================

interface TokenRosterProps {
  onEditToken?: (token: Token) => void;
}

// ============================================
// Helpers
// ============================================

function getEffectiveType(token: Token): TokenType {
  if (token.type) return token.type;
  return token.characterId ? TokenType.PLAYER : TokenType.NPC;
}

function hpLabel(token: Token): string {
  if (!token.hp || token.hp.max === 0) return '';
  const pct = token.hp.current / token.hp.max;
  const color = { full: '🟢', good: '🟡', low: '🟠', critical: '🔴' }[hpTier(pct)];
  return `${color} ${token.hp.current}/${token.hp.max}`;
}

// ============================================
// Sub-component: Token Row
// ============================================

interface TokenRowProps {
  token: Token;
  /** Its name for its controls, told apart from another of the same name. */
  called: string;
  campaignId: string;
  mapId: string;
  onEditToken?: (token: Token) => void;
}

/** Drawn again only when something of its own changes. */
const TokenRow = memo(function TokenRow({ token, called, campaignId, mapId, onEditToken }: TokenRowProps) {
  const { campaign, viewedMap, refreshCurrentMap } = useCampaign();
  const memberships = campaign?.memberships;
  // Its hit points are called as an installed package calls them, once its definition has come.
  useInstalledSystems();
  const { showToast } = useToast();
  const [isDeleting, setIsDeleting] = useState(false);
  const [isDuplicating, setIsDuplicating] = useState(false);
  // Set while the Remove confirmation is open.
  const [confirmingRemove, setConfirmingRemove] = useState(false);


  const handleDuplicate = useCallback(async () => {
    if (!viewedMap) return;
    // The roster subscribes ignoring movement, so this row's `token` prop
    // can hold a stale position — read the live one at action time.
    const livePosition = useGameStore.getState().tokens[token.id]?.position ?? token.position;
    const position = copyPosition({ ...token, position: livePosition }, viewedMap);
    if (!position) {
      showToast(NO_PLACE_TO_COPY, 'warning');
      return;
    }
    setIsDuplicating(true);
    try {
      const result = await api.addToken(campaignId, mapId, {
        ...tokenCopyRequest(token, position),
        ...placedDrawnOn(token),
        // A copy starts fresh and belongs to nobody's character; see MapCanvas.
        characterId: null,
        controlledBy: copyController(token.controlledBy, memberships),
        hp: token.hp ? { current: token.hp.max, max: token.hp.max, temp: 0 } : null,
        conditions: [],
      });
      useGameStore.getState().addToken(result.token, mapId);
      const note = newSizeNote(token.size, 'copy');
      if (note) showToast(note, 'warning');
    } catch (err) {
      // Copied as the table held it before an update of the game system: the map is read again, as the update left it.
      if (await readAgainAfterUpdate(err, token.statBlock?.gameSystem, refreshCurrentMap)) {
        showToast(MAP_REFRESHED, 'warning');
        return;
      }
      // A copy is a new token, so an older one whose fields predate validation
      // is refused: say which, so the GM can fix it in Edit Token.
      showToast(apiErrorMessage(err) || 'Failed to duplicate the token. Try again.', 'error');
    } finally {
      setIsDuplicating(false);
    }
  }, [token, campaignId, mapId, viewedMap, showToast, memberships, refreshCurrentMap]);

  const handleToggleVisible = useCallback(async () => {
    try {
      await setTokenFlag(campaignId, mapId, token, 'visible', !token.visible);
    } catch (err) {
      showToast(apiErrorMessage(err) || 'Failed to change whether players can see the token. Try again.', 'error');
    }
  }, [token, campaignId, mapId, showToast]);

  const handleToggleObscured = useCallback(async () => {
    try {
      await setTokenFlag(campaignId, mapId, token, 'obscured', !token.obscured);
    } catch (err) {
      showToast(apiErrorMessage(err) || 'Failed to change whether the token\'s identity is hidden. Try again.', 'error');
    }
  }, [token, campaignId, mapId, showToast]);

  const handleDelete = useCallback(async () => {
    if (isDeleting) return;
    setConfirmingRemove(false);
    setIsDeleting(true);
    try {
      await api.deleteToken(campaignId, mapId, token.id);
      useGameStore.getState().removeToken(token.id, mapId);
    } catch (err) {
      showToast(apiErrorMessage(err) || 'Failed to remove the token. Try again.', 'error');
      setIsDeleting(false);
    }
  }, [token, campaignId, mapId, isDeleting, showToast]);

  const hp = hpLabel(token);

  return (
    // On a touch screen the actions are 44 pixels each, too wide to sit beside
    // the name in a narrow panel: the row lets them go under it.
    <div className="flex items-center gap-2 px-2 py-1.5 rounded-cozy hover:bg-moss-green/5 group pointer-coarse:flex-wrap">
      {/* Token image */}
      {token.imageUrl ? (
        <img
          src={token.imageUrl}
          alt={token.name}
          className={`w-7 h-7 rounded-full object-cover border border-moss-green/20 shrink-0 ${
            !token.visible ? 'opacity-40' : ''
          }`}
        />
      ) : (
        <div
          aria-hidden="true"
          className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 font-bold text-xs ${
            tokenPlaceholder(getEffectiveType(token), token.disposition)
          } ${!token.visible ? 'opacity-40' : ''}`}
        >
          {(token.name || '?').charAt(0).toUpperCase()}
        </div>
      )}

      {/* Name + HP */}
      <div className="flex-1 min-w-0">
        <p title={token.name} className={`text-xs font-medium truncate ${!token.visible ? 'text-stone-gray' : 'text-charcoal'}`}>
          {token.name}
          {!token.visible && <span className="ml-1 text-[10px] text-stone-gray">(hidden)</span>}
          {token.obscured && <span className="ml-1 text-[10px] text-stone-gray">(obscured)</span>}
        </p>
        {hp && (
          <p className="text-[10px] text-stone-gray">{hp}</p>
        )}
      </div>

      {/* Actions — shown on hover, while one has keyboard focus, and always on a
          screen with no hover (touch), where they would otherwise be tappable
          before they could be seen. */}
      <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100 transition-opacity shrink-0 pointer-coarse:shrink pointer-coarse:flex-wrap pointer-coarse:justify-end pointer-coarse:ml-auto">
        {/* Edit — every token type */}
        {onEditToken && (
          <button
            onClick={() => onEditToken(token)}
            title="Edit token"
            aria-label={`Edit ${called}`}
            className="p-1.5 touch-target inline-flex items-center justify-center rounded-sm hover:bg-moss-green/10 text-brand-ink transition-colors"
          >
            <Edit2 className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Toggle visibility */}
        <button
          onClick={handleToggleVisible}
          title={token.visible ? 'Hide from players' : 'Show to players'}
          aria-label={token.visible ? `Hide ${called} from players` : `Show ${called} to players`}
          className="p-1.5 touch-target inline-flex items-center justify-center rounded-sm hover:bg-moss-green/10 text-stone-gray transition-colors"
        >
          {token.visible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
        </button>

        {/* Obscure / reveal identity */}
        <button
          onClick={handleToggleObscured}
          title={token.obscured ? 'Reveal identity' : 'Obscure identity'}
          aria-label={token.obscured ? `Reveal identity of ${called}` : `Obscure identity of ${called}`}
          className={`p-1.5 touch-target inline-flex items-center justify-center rounded-sm hover:bg-moss-green/10 transition-colors ${token.obscured ? 'text-brand-ink' : 'text-stone-gray'}`}
        >
          <HelpCircle className="w-3.5 h-3.5" />
        </button>

        {/* Duplicate */}
        <button
          onClick={unlessBusy(isDuplicating, handleDuplicate)}
          aria-disabled={isDuplicating}
          title="Duplicate token"
          aria-label={`Duplicate ${called}`}
          className="p-1.5 touch-target inline-flex items-center justify-center rounded-sm hover:bg-moss-green/10 text-stone-gray transition-colors disabled:opacity-40"
        >
          {isDuplicating ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Copy className="w-3.5 h-3.5" />
          )}
        </button>

        {/* Remove */}
        <button
          onClick={unlessBusy(isDeleting, () => setConfirmingRemove(true))}
          aria-disabled={isDeleting}
          title="Remove from map"
          aria-label={`Remove ${called} from map`}
          className="p-1.5 touch-target inline-flex items-center justify-center rounded-sm hover:bg-danger/10 text-danger-ink transition-colors disabled:opacity-40"
        >
          {isDeleting ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Trash2 className="w-3.5 h-3.5" />
          )}
        </button>
      </div>

      <RemoveTokenDialog
        token={confirmingRemove ? token : null}
        hitPoints={tokenHitPointWords(token, campaign?.gameSystem).text}
        onConfirm={handleDelete}
        onCancel={() => setConfirmingRemove(false)}
      />
    </div>
  );
});

// ============================================
// Sub-component: Type Group
// ============================================

interface TokenGroupProps {
  label: string;
  tokens: Token[];
  campaignId: string;
  mapId: string;
  onEditToken?: (token: Token) => void;
  defaultOpen?: boolean;
}

function TokenGroup({ label, tokens, campaignId, mapId, onEditToken, defaultOpen = true }: TokenGroupProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const listId = useId();
  if (tokens.length === 0) return null;

  const called = namesApart(tokens.map((token) => token.name));

  return (
    <div>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        aria-expanded={isOpen}
        aria-controls={listId}
        className="focus-inside w-full flex items-center gap-1.5 px-2 py-1 text-[10px] font-semibold text-stone-gray uppercase tracking-wider hover:text-ink transition-colors"
      >
        {isOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
        {label} ({tokens.length})
      </button>
      {isOpen && (
        <div id={listId}>
          {tokens.map((t, index) => (
            <TokenRow
              key={t.id}
              token={t}
              called={called[index]}
              campaignId={campaignId}
              mapId={mapId}
              onEditToken={onEditToken}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ============================================
// Main Component
// ============================================

export default function TokenRoster({ onEditToken }: TokenRosterProps) {
  const { campaign, viewedMap } = useCampaign();
  // Movement-ignoring subscription: the roster renders names/flags/HP, not
  // coordinates, so it stays static while tokens are dragged around the map.
  const tokens = useTokenListIgnoringMovement();
  const [isCollapsed, setIsCollapsed] = useState(false);
  const listId = useId();
  // The same function at each draw: a map can hold a thousand tokens, and a
  // change to one draws the list.
  const editToken = useStableHandler((token: Token) => onEditToken?.(token));
  const onEditRow = onEditToken && editToken;

  if (!viewedMap || !campaign) return null;

  const players  = tokens.filter((t) => getEffectiveType(t) === TokenType.PLAYER);
  const npcs     = tokens.filter((t) => getEffectiveType(t) === TokenType.NPC);
  const objects  = tokens.filter((t) => getEffectiveType(t) === TokenType.OBJECT);

  if (tokens.length === 0) return null;

  return (
    <div className="glass-panel overflow-hidden">
      {/* Header */}
      <button
        type="button"
        onClick={() => setIsCollapsed(!isCollapsed)}
        aria-expanded={!isCollapsed}
        aria-controls={listId}
        className="focus-inside w-full flex items-center justify-between px-3 py-2.5 hover:bg-moss-green/5 transition-colors"
      >
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-brand-ink">Token Roster</span>
          <span className="text-xs text-stone-gray">({tokens.length})</span>
        </div>
        {isCollapsed ? (
          <ChevronRight className="w-4 h-4 text-stone-gray" />
        ) : (
          <ChevronDown className="w-4 h-4 text-stone-gray" />
        )}
      </button>

      {/* Token list */}
      {!isCollapsed && (
        <div id={listId} className="border-t border-moss-green/10 py-1 space-y-0.5">
          <TokenGroup
            label="Players"
            tokens={players}
            campaignId={campaign.id}
            mapId={viewedMap.id}
            onEditToken={onEditRow}
            defaultOpen={true}
          />
          <TokenGroup
            label="NPCs"
            tokens={npcs}
            campaignId={campaign.id}
            mapId={viewedMap.id}
            onEditToken={onEditRow}
            defaultOpen={true}
          />
          <TokenGroup
            label="Objects"
            tokens={objects}
            campaignId={campaign.id}
            mapId={viewedMap.id}
            onEditToken={onEditRow}
            defaultOpen={false}
          />
        </div>
      )}
    </div>
  );
}
