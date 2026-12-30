// ============================================
// SpiritLayerControls
// GM slide-over panel for spirit layer management
// Spirit Layer Implementation
// ============================================

import { useState, useEffect, useCallback, useRef } from 'react';
import { Eye, EyeOff, Ghost, Layers, Loader2 } from 'lucide-react';
import { useCampaign } from '@/contexts/CampaignContext';
import { useGameStore, useTokenListIgnoringMovement } from '@/stores/gameStore';
import { useWebSocket } from '@/contexts/WebSocketContext';
import campaignService from '@/services/campaign.service';
import type { CampaignMap, Token } from '@/types';
import SlideOver, { SlideOverClose, SlideOverTitle } from '@/components/ui/SlideOver';
import { parseSpiritStyle } from '@/utils/styleAllowlists';
import { apiErrorMessage } from '@/utils/errors';
import { tokenStanding } from './map/standing';
import ErrorLine from '@/components/common/ErrorLine';
import { CHOICE } from '@/components/common/choice';
import { namesApart } from '@/utils/namesApart';
import { unlessBusy } from '@/utils/unlessBusy';

// ============================================
// Spirit Layer Style Options
// ============================================

const SPIRIT_STYLES = [
  {
    id: 'wispy',
    label: 'Wispy',
    description: 'Drifting mist - default ethereal look',
    previewColor: 'rgba(180, 210, 230, 0.5)',
    overlayClass: 'spirit-overlay-wispy',
  },
  {
    id: 'ethereal',
    label: 'Ethereal',
    description: 'Shimmering silver-teal glow',
    previewColor: 'rgba(100, 220, 200, 0.5)',
    overlayClass: 'spirit-overlay-ethereal',
  },
  {
    id: 'shadow',
    label: 'Shadow',
    description: 'Dark and ominous - spirit of death',
    previewColor: 'rgba(30, 10, 60, 0.6)',
    overlayClass: 'spirit-overlay-shadow',
  },
  {
    id: 'dream',
    label: 'Dream',
    description: 'Shifting violet - fey or psychic realm',
    previewColor: 'rgba(140, 80, 220, 0.5)',
    overlayClass: 'spirit-overlay-dream',
  },
  {
    id: 'custom',
    label: 'Custom',
    description: 'Your own hue for a unique realm',
    previewColor: '',
    overlayClass: 'spirit-overlay-custom',
  },
] as const;

type SpiritStyleId = (typeof SPIRIT_STYLES)[number]['id'];

/** How long the veil switch waits for the server's answer before it can be pressed again. */
const VEIL_WAIT_MS = 5000;

/** Effect animation types available for the Custom style */
type CustomEffectId = 'wispy' | 'ethereal' | 'shadow' | 'dream';

const CUSTOM_EFFECTS: { id: CustomEffectId; label: string; description: string }[] = [
  { id: 'wispy',    label: 'Particles', description: 'Rising motes' },
  { id: 'ethereal', label: 'Shimmer',   description: 'Bright sweep' },
  { id: 'shadow',   label: 'Shadow',    description: 'Dark fog'     },
  { id: 'dream',    label: 'Rainbow',   description: 'Colour shift' },
];


// ============================================
// Helpers
// ============================================

/**
 * Parse style string.
 * Named style:  "wispy" | "ethereal" | "shadow" | "dream"
 * Custom style: "custom:#hexcolor" (legacy) or "custom:#hexcolor:effectId"
 */
function parseStyle(raw: string): { styleId: SpiritStyleId; customColor: string; customEffect: CustomEffectId } {
  // The same parser the map renders with, so the editor and the overlay can
  // never disagree about what a stored style means.
  const { effect, customColor } = parseSpiritStyle(raw);
  if (customColor) return { styleId: 'custom', customColor, customEffect: effect };
  return { styleId: effect, customColor: '#9370DB', customEffect: 'wispy' };
}

function encodeStyle(styleId: SpiritStyleId, customColor: string, customEffect: CustomEffectId = 'wispy'): string {
  return styleId === 'custom' ? `custom:${customColor}:${customEffect}` : styleId;
}

/** Where a token of the list stands now, read as it moves. */
function TokenPlace({ map, token }: { map: CampaignMap; token: Token }) {
  const now = useGameStore((s) => s.tokens[token.id]) ?? token;
  return <>{tokenStanding(map, now) ?? `(${now.position.x}, ${now.position.y})`}</>;
}

// ============================================
// Component
// ============================================

interface SpiritLayerControlsProps {
  isOpen: boolean;
  onClose: () => void;
}

// Not kept here: it sets how the next thing is drawn, or changes the one selected at once.
export default function SpiritLayerControls({ isOpen, onClose }: SpiritLayerControlsProps) {
  const { campaign, viewedMap, updateCampaignSpiritLayer, gmViewBothPlanes, setGmViewBothPlanes } = useCampaign();
  // Drawn again when a token changes, and not when one moves: TokenPlace alone follows that.
  const tokens = useTokenListIgnoringMovement();
  const { socket } = useWebSocket();

  // Derived state from campaign
  const enabled = campaign?.spiritLayerEnabled ?? false;
  const { styleId: initialStyleId, customColor: initialColor, customEffect: initialEffect } = parseStyle(
    campaign?.spiritLayerStyle ?? 'wispy'
  );

  // Local UI state
  const [selectedStyle, setSelectedStyle] = useState<SpiritStyleId>(initialStyleId);
  const [customColor, setCustomColor] = useState(initialColor);
  const [customEffect, setCustomEffect] = useState<CustomEffectId>(initialEffect);
  const [isSavingStyle, setIsSavingStyle] = useState(false);
  const [isTogglingLayer, setIsTogglingLayer] = useState(false);
  const [tokenTogglingIds, setTokenTogglingIds] = useState<Set<string>>(new Set());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Sync style state when campaign changes (including real-time WS updates)
  useEffect(() => {
    if (!campaign) return;
    const { styleId, customColor: color, customEffect: effect } = parseStyle(campaign.spiritLayerStyle);
    setSelectedStyle(styleId);
    setCustomColor(color);
    setCustomEffect(effect);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- follows the saved style; a refetched campaign with the same style keeps the choice being made
  }, [campaign?.spiritLayerStyle]);

  // Spirit layer tokens from current map
  const spiritTokens: Token[] = tokens.filter((t) => t.layer === 'spirit');

  // ============================================
  // Spirit Layer Toggle
  // ============================================

  // Opening or closing the veil is the server's to do. The page changes when
  // its broadcast arrives (spirit_layer.toggled, sent to every member, this
  // one included), and a refusal comes back as a message; marking it open
  // here first left the page saying so after a refusal. The switch waits
  // meanwhile, for a few seconds at most.
  const handleToggleLayer = useCallback(() => {
    if (!socket || !campaign) return;
    setErrorMsg(null);
    // Not sent, which the person is told: nothing to wait for.
    if (socket.emitSpiritLayerToggle({ visible: !enabled }) !== false) setIsTogglingLayer(true);
  }, [socket, campaign, enabled]);

  useEffect(() => {
    setIsTogglingLayer(false);
  }, [enabled]);

  useEffect(() => {
    if (!isTogglingLayer) return;
    const timer = setTimeout(() => setIsTogglingLayer(false), VEIL_WAIT_MS);
    return () => clearTimeout(timer);
  }, [isTogglingLayer]);

  // ============================================
  // Style Selector
  // ============================================

  // The veil as the page holds it now, for a save that answers after the
  // server has opened or closed it: the answer must not put back the veil
  // as it was when the save began.
  const enabledNow = useRef(enabled);
  useEffect(() => {
    enabledNow.current = enabled;
  }, [enabled]);

  // A style is saved, then announced to the table. The picker shows the
  // choice meanwhile and goes back to the stored style when the save is
  // refused, saying why.
  const saveStyle = async (encoded: string, failure: string) => {
    if (!campaign) return;
    setIsSavingStyle(true);
    setErrorMsg(null);
    try {
      await campaignService.updateCampaign(campaign.id, { spiritLayerStyle: encoded });
      updateCampaignSpiritLayer(enabledNow.current, encoded);
      socket?.emitSpiritLayerStyleChange(encoded);
    } catch (err) {
      const stored = parseStyle(campaign.spiritLayerStyle ?? 'wispy');
      setSelectedStyle(stored.styleId);
      setCustomColor(stored.customColor);
      setCustomEffect(stored.customEffect);
      setErrorMsg(apiErrorMessage(err) || failure);
    } finally {
      setIsSavingStyle(false);
    }
  };

  const handleStyleSelect = (styleId: SpiritStyleId) => {
    setSelectedStyle(styleId);
    void saveStyle(encodeStyle(styleId, customColor, customEffect), 'Failed to save style. Try again.');
  };

  // Whether a hue was picked since the box was last left: focus passing
  // through it saves nothing and tells the table nothing.
  const huePicked = useRef(false);
  const handleHueLeft = (color: string) => {
    if (!huePicked.current) return;
    huePicked.current = false;
    setCustomColor(color);
    void saveStyle(encodeStyle('custom', color, customEffect), 'Failed to save colour. Try again.');
  };

  const handleCustomEffectChange = (effect: CustomEffectId) => {
    setCustomEffect(effect);
    void saveStyle(encodeStyle('custom', customColor, effect), 'Failed to save effect. Try again.');
  };

  // ============================================
  // Per-Token Visibility Toggle
  // ============================================

  const handleTokenVisibilityToggle = useCallback(
    async (token: Token) => {
      if (!socket || !viewedMap) return;
      setTokenTogglingIds((prev) => new Set(prev).add(token.id));
      setErrorMsg(null);

      try {
        socket.emitSpiritLayerTokenToggle(viewedMap.id, token.id, !token.visible);
      } catch {
        setErrorMsg('Failed to toggle token visibility. Try again.');
      } finally {
        setTokenTogglingIds((prev) => {
          const next = new Set(prev);
          next.delete(token.id);
          return next;
        });
      }
    },
    [socket, viewedMap]
  );

  // ============================================
  // Render
  // ============================================

  const called = namesApart(spiritTokens.map((token) => token.name));

  return (
    <SlideOver
      open={isOpen}
      onClose={onClose}
      className="max-w-sm bg-paper-white shadow-2xl overflow-y-auto flex flex-col"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-4 border-b border-moss-green/20 bg-parchment/60 sticky top-0 z-10">
        <div className="flex items-center gap-2">
          <Ghost className="w-5 h-5 text-spirit-ink" />
          <SlideOverTitle className="text-lg font-bold text-brand-ink">Spirit Layer</SlideOverTitle>
        </div>
        <SlideOverClose className="btn-secondary p-1.5" iconClassName="w-4 h-4" title="Close" />
      </div>

      {/* Body */}
      <div data-panel-end="" className="flex-1 overflow-y-auto p-5 space-y-6">
        {/* Error */}
        {errorMsg && (
          <ErrorLine className="px-4 py-3 bg-danger/10 border border-danger/20 text-danger-ink text-sm rounded-cozy">
            {errorMsg}
          </ErrorLine>
        )}

        {/* Section 1: Spirit Realm Access Toggle */}
        <section>
          <h3 className="text-sm font-semibold text-stone-gray uppercase tracking-wide mb-3">
            Spirit Realm Access
          </h3>
          <div className="glass-panel p-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-medium text-charcoal">
                {enabled
                  ? 'Spirit realm revealed to all players'
                  : 'Spirit realm hidden from players'}
              </p>
              <p className="text-xs text-stone-gray mt-0.5">
                As GM you always see into the spirit realm.
                Enable to let players cross into the ethereal plane.
              </p>
            </div>
            <button
              onClick={unlessBusy(isTogglingLayer, handleToggleLayer)}
              aria-disabled={isTogglingLayer}
              className={`relative flex shrink-0 items-center gap-2 px-4 py-2 rounded-cozy font-medium text-sm transition-colors ${
                enabled
                  ? 'bg-spirit/15 border border-spirit-ink text-spirit-ink hover:bg-spirit/25'
                  : 'bg-transparent border border-brand-ink text-brand-ink hover:bg-brand hover:text-brand-text'
              }`}
              title={enabled ? 'Close the veil' : 'Open the veil'}
            >
              {isTogglingLayer ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : enabled ? (
                <Eye className="w-4 h-4" />
              ) : (
                <EyeOff className="w-4 h-4" />
              )}
              {enabled ? 'Open' : 'Closed'}
            </button>
          </div>

          {/* GM View Mode toggle */}
          <div className="glass-panel p-4 flex items-center justify-between gap-4 mt-3">
            <div>
              <p className="text-sm font-medium text-charcoal">GM View Mode</p>
              <p className="text-xs text-stone-gray mt-0.5">
                {gmViewBothPlanes
                  ? 'Seeing both planes at once (may be confusing)'
                  : 'Seeing only the active plane (cleaner view)'}
              </p>
            </div>
            <button
              onClick={() => setGmViewBothPlanes(!gmViewBothPlanes)}
              className={`flex shrink-0 items-center gap-2 px-4 py-2 rounded-cozy font-medium text-sm transition-colors ${
                gmViewBothPlanes
                  ? 'bg-spirit-purple/15 text-spirit-ink hover:bg-spirit-purple/30'
                  : 'bg-transparent border border-brand-ink text-brand-ink hover:bg-brand hover:text-brand-text'
              }`}
              title={gmViewBothPlanes ? 'Switch to single-plane view' : 'Switch to dual-plane view'}
            >
              <Layers className="w-4 h-4" />
              {gmViewBothPlanes ? 'Dual Plane' : 'Single Plane'}
            </button>
          </div>
        </section>

        {/* Section 2: Style Selector — the atmosphere of the spirit realm */}
        <section>
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-stone-gray uppercase tracking-wide">
              Realm Atmosphere
            </h3>
            {isSavingStyle && (
              <Loader2 className="w-4 h-4 text-stone-gray animate-spin" />
            )}
          </div>
          <div className="grid grid-cols-2 gap-2">
            {SPIRIT_STYLES.map((style) => {
              const isSelected = selectedStyle === style.id;
              return (
                <button
                  key={style.id}
                  onClick={() => handleStyleSelect(style.id as SpiritStyleId)}
                  aria-pressed={isSelected}
                  className={`text-left p-3 rounded-cozy border-2 transition-all ${
                    isSelected
                      ? 'border-spirit-ink inset-ring inset-ring-spirit-ink bg-spirit-purple/10'
                      : `${CHOICE} bg-parchment/40`
                  }`}
                >
                  {/* Colour preview swatch */}
                  <div
                    className="w-full h-8 rounded-sm mb-2 border border-field-edge"
                    style={{
                      background:
                        style.id === 'custom'
                          ? customColor
                          : style.previewColor,
                    }}
                  />
                  <p className="text-xs font-semibold text-charcoal">{style.label}</p>
                  <p className="text-[10px] text-stone-gray leading-tight mt-0.5">
                    {style.description}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Custom colour + effect pickers */}
          {selectedStyle === 'custom' && (
            <div className="mt-3 space-y-2">
              {/* Colour picker */}
              <div className="glass-panel p-3 flex items-center gap-3">
                <label className="text-sm text-stone-gray font-medium" htmlFor="spirit-hue">
                  Hue
                </label>
                <input
                  id="spirit-hue"
                  type="color"
                  value={customColor}
                  onChange={(e) => { huePicked.current = true; setCustomColor(e.target.value); }}
                  onBlur={(e) => handleHueLeft(e.target.value)}
                  className="w-10 h-8 rounded-sm cursor-pointer border border-field-edge bg-transparent"
                />
                <span className="text-xs text-stone-gray font-mono">{customColor}</span>
              </div>

              {/* Effect type picker */}
              <div className="glass-panel p-3 space-y-2">
                <p className="text-xs font-semibold text-stone-gray uppercase tracking-wide">
                  Effect
                </p>
                <div className="grid grid-cols-4 gap-1.5">
                  {CUSTOM_EFFECTS.map((eff) => (
                    <button
                      key={eff.id}
                      onClick={() => handleCustomEffectChange(eff.id)}
                      aria-pressed={customEffect === eff.id}
                      className={`p-2 rounded-cozy border transition-all text-center ${
                        customEffect === eff.id
                          ? 'border-spirit-ink inset-ring inset-ring-spirit-ink bg-spirit-purple/10 text-spirit-ink'
                          : `${CHOICE} bg-parchment/40`
                      }`}
                    >
                      <p className="text-[11px] font-semibold">{eff.label}</p>
                      <p className="text-[9px] leading-tight mt-0.5">{eff.description}</p>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Section 3: Entities in the Spirit Realm */}
        <section>
          <h3 className="text-sm font-semibold text-stone-gray uppercase tracking-wide mb-1">
            Spirits in the Realm
            {spiritTokens.length > 0 && (
              <span className="ml-2 text-xs font-normal text-stone-gray normal-case">
                ({spiritTokens.length} present)
              </span>
            )}
          </h3>
          <p className="text-[11px] text-stone-gray mb-3">
            Tokens on the spirit layer. Right-click any token on the map
            to send it to the spirit realm or return it to the material plane.
          </p>

          {!viewedMap ? (
            <p className="text-sm text-stone-gray italic">No map loaded.</p>
          ) : spiritTokens.length === 0 ? (
            <p className="text-sm text-stone-gray italic">
              No tokens are in the spirit realm on this map.
              Right-click a token and choose "Send to Spirit Realm" to move one here.
            </p>
          ) : (
            <div className="space-y-2">
              {spiritTokens.map((token, index) => {
                const isToggling = tokenTogglingIds.has(token.id);
                return (
                  <div
                    key={token.id}
                    className="glass-panel flex items-center justify-between p-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {/* Token avatar */}
                      {token.imageUrl ? (
                        <img
                          src={token.imageUrl}
                          alt={token.name}
                          className="w-8 h-8 rounded-full object-cover shrink-0 border border-spirit-purple/30"
                        />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-spirit-purple/20 flex items-center justify-center shrink-0">
                          <Ghost className="w-4 h-4 text-spirit-ink" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-charcoal truncate">
                          {token.name}
                        </p>
                        <p className="text-[10px] text-stone-gray">
                          <TokenPlace map={viewedMap} token={token} />
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={unlessBusy(isToggling, () => handleTokenVisibilityToggle(token))}
                      aria-disabled={isToggling}
                      className={`shrink-0 p-2 rounded-cozy transition-colors ${
                        token.visible
                          ? 'text-brand-ink hover:bg-moss-green/10'
                          : 'text-stone-gray hover:bg-stone-gray/10'
                      }`}
                      title={token.visible ? 'Hide token' : 'Show token'}
                      aria-label={`${token.visible ? 'Hide' : 'Show'} ${called[index]}`}
                    >
                      {isToggling ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : token.visible ? (
                        <Eye className="w-4 h-4" />
                      ) : (
                        <EyeOff className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Info note */}
        <div className="glass-panel px-4 py-3 bg-spirit-purple/5 border-spirit-purple/20 rounded-cozy">
          <p className="text-xs text-stone-gray leading-relaxed">
            The spirit realm image overlay is set per map in the Map Library.
            Move tokens between the spirit realm and material plane by right-clicking
            them on the canvas. Tokens in the spirit realm are invisible to players
            who cannot see the spirit realm.
          </p>
        </div>
      </div>
    </SlideOver>
  );
}
