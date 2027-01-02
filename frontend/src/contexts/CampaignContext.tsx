// ============================================
// Campaign Context
// Manages campaign state and data
// ============================================

import {
  createContext,
  useContext,
  useState,
  useEffect,
  useEffectEvent,
  useCallback,
  useMemo,
  useRef,
  ReactNode,
} from 'react';
import { useParams, useNavigate } from 'react-router';
import campaignService from '@/services/campaign.service';
import mapService from '@/services/map.service';
import api from '@/services/api';
import { useAuth } from '@/contexts/AuthContext';
import { useGameStore } from '@/stores/gameStore';
import type { Campaign, CampaignRole, CampaignStatus, CampaignMap, VibeSettings, CharacterHpUpdatedBroadcast, GmTransferredBroadcast, MemberRoleChangedBroadcast, VibeSettingsUpdatedBroadcast, CampaignSettingsUpdatedBroadcast, GameSystemChangedBroadcast, MapSettingsBroadcast } from '@/types';
import type { SightLimitedBroadcast } from '@/types/walls';
import { queryClient } from '@/lib/queryClient';
import { refetchGameSystems } from '@/hooks/queries';
import socketClient from '@/services/socket';
import { apiErrorMessage, apiErrorStatus, errorSummary } from '@/utils/errors';
import { withMemberRole } from '@/utils/campaignRoles';
import { optionalSessionStorage } from '@/utils/optionalStorage';
import { newerMap, newerMaps } from '@/utils/newerMap';

// ============================================
// Types
// ============================================

/**
 * Something on the page that cares which map it shows, such as an editor
 * with unsaved work on it. Registered with registerViewedMapGuard.
 */
export interface ViewedMapGuard {
  /**
   * Asked before the page shows another map or moves the table, with what
   * is about to happen (ViewedMapChange). False, or a promise of false,
   * leaves everything as it is. Leaving the page itself (a reload, closing
   * the tab) is the browser's beforeunload, which this does not ask.
   */
  mayLeave: (change: ViewedMapChange) => boolean | Promise<boolean>;
  /**
   * True while the map on screen must stay there. When the table is moved
   * off it from elsewhere (another tab's Set Active, a script), the page
   * then keeps it, as a map being prepared, instead of following.
   */
  holds?: () => boolean;
}

/**
 * What is about to change the map on screen, as a guard is told:
 * - `open-other`: Open to prepare on another map;
 * - `back-to-table`: Back to the table, or the phone's Back while preparing;
 * - `set-active`: the Map Library's Set Active on a map other than the one on screen;
 * - `bring-everyone`: the table brought to the map on screen (Bring everyone
 *   here, or Set Active on it), asked once the tokens to bring are chosen;
 * - `delete`: deleting the map on screen.
 * `toMapId` is the map the page shows next, or null for none.
 */
export interface ViewedMapChange {
  kind: 'open-other' | 'back-to-table' | 'set-active' | 'bring-everyone' | 'delete';
  toMapId: string | null;
}

/** Why preparing ended without the GM asking, for the page to say. */
export interface PreparingEnded {
  mapName: string;
  reason: 'deleted' | 'not-gm' | 'not-read';
}

/** Back to the table gave up: the table moved each time its map was read. */
export class TableKeptMovingError extends Error {
  constructor() {
    super("The table moved to another map while its map was loading. Press Back to the table again.");
    this.name = 'TableKeptMovingError';
  }
}

/** This tab's map being prepared in a campaign, kept across a reload of the tab. */
export const preparingMapKey = (campaignId: string) => `cozyvtt-preparing-map:${campaignId}`;

// NOTE: live token state moved out of this context into the
// zustand game store (`@/stores/gameStore`). Context value changes
// re-render EVERY useCampaign() consumer, so the high-frequency token
// stream must not flow through here — subscribe with useTokenList() /
// useTokenListIgnoringMovement() and mutate via store actions instead.
interface CampaignContextState {
  // Campaign Data
  campaign: Campaign | null;
  /** The table's map: the campaign's current map, which every player is on. */
  currentMap: CampaignMap | null;
  /**
   * The map this page shows: the one the GM opened to prepare while they
   * prepare one, otherwise the table's. Everything drawn on the map and
   * every edit made there is for this map.
   */
  viewedMap: CampaignMap | null;
  /** Whether the GM is preparing a map the table is not on, on this page. */
  isPreparing: boolean;

  // User Role
  userRole: CampaignRole | null;

  // Loading & Error States
  loading: boolean;
  error: string | null;

  // Actions
  loadCampaign: (id: string) => Promise<void>;
  /**
   * Re-read the campaign after a change to it (settings, members, the GM
   * seat) and replace it in place: the table stays as it is, and the map,
   * which arrives over the socket, is not reloaded. A failure is logged and
   * the page keeps what it has.
   */
  refreshCampaign: () => Promise<void>;
  /**
   * Re-fetch ONLY the map on screen (tokens, walls, lights, fog) without
   * reloading the whole campaign envelope: the table's, or the one being
   * prepared. Used when tokens changed on the server without a map event,
   * such as a character's new token picture.
   */
  refreshCurrentMap: () => Promise<void>;
  /**
   * After the connection joined the campaign, again or for the first time:
   * re-read what arrives only as events (the session's state, members' roles,
   * the map the table is on) and reload that map.
   */
  catchUpAfterReconnect: () => Promise<void>;
  /**
   * Read the map on screen again after the page gave up reading it (the game
   * store's isMapNotRead), with all else a reconnect reads. It never fails:
   * the store says whether the map was read.
   */
  readMapAgain: () => Promise<void>;
  /**
   * Switch to a map, or clear it. Given a function, changes the map already
   * showing from its latest value, as a listener registered once must: a
   * map it captured earlier may have been edited since. The function form
   * never switches maps.
   */
  setCurrentMap: (map: CampaignMap | null | ((current: CampaignMap | null) => CampaignMap | null)) => void;
  /**
   * Replace whichever of the table's map and the map being prepared has
   * this id, with the map an edit answered or from its latest value. Never
   * moves the table: campaign.currentMapId is left alone.
   */
  updateMap: (mapId: string, map: CampaignMap | ((current: CampaignMap) => CampaignMap)) => void;
  /**
   * The table is on this map (map.changed). The table's map always follows;
   * the page follows too unless it shows a map being prepared, or something
   * on it holds the map on screen (ViewedMapGuard.holds), which then stays
   * as a prepared map. One naming the map being prepared ends preparing.
   * Answers whether the page now shows this map, with its tokens.
   */
  receiveTableMap: (map: CampaignMap) => boolean;
  /**
   * The table was moved to this map from this page (Set Active, Bring
   * everyone here) and the page goes with it: preparing ends, and its
   * tokens are the ones on screen.
   */
  showTableMap: (map: CampaignMap) => void;
  /**
   * GM: show a map of the campaign on this page only, to prepare it while
   * the players stay on the table's map. Resolves once its map and tokens
   * are on screen, true; false when a guard said no or another change of
   * the map on screen came first. Rejects when the map could not be loaded,
   * for the caller to say so. The table's own map opens as Back to the
   * table does.
   */
  openToPrepare: (mapId: string) => Promise<boolean>;
  /**
   * Stop preparing and show the table's map again, fetched afresh: while
   * preparing, the table's token moves, walls, fog and drawings were not
   * applied here. A table moved while the fetch is out is fetched again
   * where it is. False when a guard said no; rejects when the map could not
   * be loaded, and the page stays where it is.
   */
  backToTable: () => Promise<boolean>;
  /** Ask every registered guard whether the map on screen may change so; false when one says no. */
  mayChangeViewedMap: (change: ViewedMapChange) => Promise<boolean>;
  /**
   * Why preparing last ended without the GM asking (the map deleted, the GM
   * seat gone, the map not to be read as the page loaded), until
   * clearPreparingEnded: the page says so.
   */
  preparingEnded: PreparingEnded | null;
  clearPreparingEnded: () => void;
  /** Register a guard for changes of the map on screen; returns the function that removes it. */
  registerViewedMapGuard: (guard: ViewedMapGuard) => () => void;
  /**
   * Keep `campaign.maps` in step with the Map Library: insert a created or
   * imported map, or replace a renamed one by id. The Move to Map… submenu
   * reads that list, so a map missing from it cannot be a move target. What
   * is done on the GM's other pages, or by a script, reaches the list as the
   * server tells of it, and an open Library follows the list.
   */
  upsertCampaignMap: (map: CampaignMap) => void;
  /** Drop a deleted map from `campaign.maps`, and stop preparing it if it is the one being prepared. */
  removeCampaignMap: (mapId: string) => void;
  /** Update spirit layer enabled/style in local campaign state (after WS broadcast or API call) */
  updateCampaignSpiritLayer: (enabled: boolean, style?: string) => void;
  /** GM-only local preference: show both planes simultaneously or only the active one */
  gmViewBothPlanes: boolean;
  setGmViewBothPlanes: (val: boolean) => void;
  /** Whether this player personally has spirit layer visibility (individual crossover, not global toggle) */
  playerSpiritVisible: boolean;
  setPlayerSpiritVisible: (val: boolean) => void;
  /** Current active vibe period name (e.g. 'dawn', 'night') */
  currentVibe: string | null;
  /** Cached hue + CSS filter for the current vibe — used by MapCanvas for the overlay */
  activeVibeEffect: { hue: string; filter: string } | null;
  /** Called when vibe.updated WebSocket arrives — updates currentVibe + activeVibeEffect */
  updateVibe: (period: string, hue: string, filter: string) => void;
  /** The vibe periods as saved, and the vibe they leave in force (null for none) */
  updateVibeSettings: (settings: VibeSettings, currentVibe: string | null) => void;
  /** Current open session (id, sessionNumber, startedAt) — null when no active session */
  activeSession: { id: string; sessionNumber: number; startedAt: string } | null;
  /** Set active session — called by SessionControls after start/resume REST response */
  setActiveSession: (session: { id: string; sessionNumber: number; startedAt: string } | null) => void;
  /** Update campaign.status in local state — called by session WebSocket listeners */
  updateCampaignStatus: (status: CampaignStatus) => void;
  /** Active particle effect name ('rain' | 'mist' | 'leaves' | 'sparkles' | 'snow' | null) */
  activeAtmosphereEffect: string | null;
  /** Update atmosphere effect — called by AtmospherePlayer on WS broadcast */
  updateAtmosphereEffect: (effect: string | null) => void;
  /** Active ambient audio (assetId, audioUrl, volume, loop) or null when stopped */
  activeAtmosphereAudio: { assetId: string; audioUrl: string; volume: number; loop: boolean } | null;
  /** Update atmosphere audio — called by AtmospherePlayer on WS broadcast */
  updateAtmosphereAudio: (audio: { assetId: string; audioUrl: string; volume: number; loop: boolean } | null) => void;
}

// ============================================
// Context Creation
// ============================================

const CampaignContext = createContext<CampaignContextState | undefined>(
  undefined
);

// ============================================
// Provider Component
// ============================================

interface CampaignProviderProps {
  children: ReactNode;
}

/**
 * The atmosphere fields this context reads out of a campaign's `vibeSettings`
 * blob. Declared locally rather than as `Record<string, any>` so each optional
 * hop is checked — the reads below already guard with `??`, and the type now
 * says so.
 */
interface VibeSettingsBlob {
  atmosphereEffect?: string | null;
  atmosphereAudio?: {
    assetId?: string;
    volume?: number;
    loop?: boolean;
  };
}

/** The tint of the vibe in force: the period named `currentVibe`, or none. */
function vibeEffectOf(settings: VibeSettings | undefined, currentVibe: string | null | undefined): { hue: string; filter: string } | null {
  const period = currentVibe ? settings?.periods?.find((p) => p.name === currentVibe) : undefined;
  return period ? { hue: period.hue, filter: period.filter } : null;
}

export function CampaignProvider({ children }: CampaignProviderProps) {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();

  const [campaign, setCampaign] = useState<Campaign | null>(null);
  // The campaign the page shows now, for work that finishes after an await.
  // None once the page closes: the next campaign's page reads the same token
  // store, and a late answer for this one would write over it.
  const shownCampaignId = useRef<string | null>(null);
  useEffect(() => {
    shownCampaignId.current = campaign?.id ?? null;
    return () => { shownCampaignId.current = null; };
  }, [campaign?.id]);
  const [currentMap, setCurrentMapState] = useState<CampaignMap | null>(null);
  // The map the GM opened to prepare on this page, or null to follow the
  // table. Read through the ref by work that finishes after an await and by
  // the socket handlers, which are registered once.
  const [preparedMap, setPreparedMapState] = useState<CampaignMap | null>(null);
  const preparedRef = useRef<CampaignMap | null>(null);
  const [preparingEnded, setPreparingEnded] = useState<PreparingEnded | null>(null);
  // The table's map as last written, read by work that finishes after an
  // await. Every move of the table, and every map.changed, is counted, so a
  // read of the table's map that went out before one is never applied over
  // it; an edit of the map (updateMap) is not a move and is not counted.
  const tableMapRef = useRef<CampaignMap | null>(null);
  const tableSeq = useRef(0);
  // How often this page's connection has joined the campaign, and of the
  // table's map as it was last read, how often it had when that read began: a
  // change told since then has reached the page, and an earlier one may not have.
  const joins = useRef(0);
  const tableRead = useRef<{ mapId: string; joins: number } | null>(null);
  useEffect(() => {
    const onJoined = () => { joins.current += 1; };
    socketClient.on('authenticated', onJoined);
    return () => { socketClient.off('authenticated', onJoined); };
  }, []);
  const campaignRef = useRef<Campaign | null>(null);
  campaignRef.current = campaign;
  // Each change of the map on screen this page makes (Open to prepare, Back
  // to the table, a switch, a reload's restore, a reconnect) is numbered, and
  // work that finishes after an await applies only while no newer one has
  // started. The table moving under the page is not one: it moves only the
  // table's map, or shows it where the page follows the table.
  const viewSeq = useRef(0);
  // Each edit of a map on screen (updateMap) is counted too: a read of the
  // map begun before one is older than it, and would put back what it
  // replaced (a picture Paint's Save has just deleted, for one).
  const editSeq = useRef(0);
  const guards = useRef(new Set<ViewedMapGuard>());
  const userIdRef = useRef<string | undefined>(user?.id);
  userIdRef.current = user?.id;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // GM local view preference — not persisted, resets each session
  const [gmViewBothPlanes, setGmViewBothPlanes] = useState(true);
  // Per-player spirit visibility — set from REST on load, updated by WebSocket events
  const [playerSpiritVisible, setPlayerSpiritVisible] = useState(false);
  // Vibe tracker — cached visual effect for the current period
  const [activeVibeEffect, setActiveVibeEffect] = useState<{ hue: string; filter: string } | null>(null);
  // Current open session (for SessionControls)
  const [activeSession, setActiveSession] = useState<{ id: string; sessionNumber: number; startedAt: string } | null>(null);
  // Atmosphere state — effect + audio
  const [activeAtmosphereEffect, setActiveAtmosphereEffect] = useState<string | null>(null);
  const [activeAtmosphereAudio, setActiveAtmosphereAudio] = useState<{ assetId: string; audioUrl: string; volume: number; loop: boolean } | null>(null);
  // Each load is numbered and only the newest is applied, so the answer for
  // a campaign the page has already left cannot write over the next one.
  const loadSeq = useRef(0);
  // The return to the dashboard after a refused load; cancelled when the
  // page moves on first.
  const redirectTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The same for re-reads after a settings or roster change: answers can
  // arrive out of order, and an older one would put back an older member list.
  const rereadSeq = useRef(0);

  // Derived: current vibe period name
  const currentVibe = campaign?.currentVibe ?? null;

  // Get user's role in the campaign
  const userRole =
    campaign && user
      ? campaign.memberships?.find((m) => m.userId === user.id)?.role || null
      : null;
  const userRoleRef = useRef(userRole);
  userRoleRef.current = userRole;

  // The map being prepared, written here only, and kept for this tab so a
  // reload (which iOS Safari makes of a tab it put in the background) comes
  // back to it.
  const setPrepared = useCallback((map: CampaignMap | null, ended?: PreparingEnded['reason']) => {
    const before = preparedRef.current;
    preparedRef.current = map;
    setPreparedMapState(map);
    if (!map && before && ended) setPreparingEnded({ mapName: before.name, reason: ended });
    const campaignId = shownCampaignId.current;
    if (!campaignId) return;
    if (map) optionalSessionStorage.setItem(preparingMapKey(campaignId), map.id);
    else optionalSessionStorage.removeItem(preparingMapKey(campaignId));
  }, []);

  /** Write the table's map, counting the change unless it is only an edit of it. */
  const putTableMap = useCallback((next: CampaignMap | null | ((current: CampaignMap | null) => CampaignMap | null), counted = true) => {
    const value = typeof next === 'function' ? next(tableMapRef.current) : next;
    if (value === tableMapRef.current) return;
    tableMapRef.current = value;
    if (counted) tableSeq.current += 1;
    setCurrentMapState(value);
  }, []);
  /** The table's map id, as last known. */
  const tableMapId = () => tableMapRef.current?.id ?? campaignRef.current?.currentMapId ?? null;
  /** The tokens of a map, now the ones on screen. */
  const showTokensOf = (map: CampaignMap) => useGameStore.getState().setTokens(map.tokens || [], map.id);
  /** A fetch of this map's tokens has ended without them: its events wait no longer. */
  const stopExpecting = (mapId: string) => {
    if (useGameStore.getState().loadingTokensOf === mapId) useGameStore.getState().expectTokensOf(null);
  };
  /** A read of the map on screen was given up on: the page says so, and offers to try again (MapLoadNotice). */
  const tokensNotRead = (mapId: string) => {
    tableRead.current = null;
    useGameStore.getState().tokensNotRead(mapId);
  };

  // The atmosphere and the vibe's tint, worked out from a campaign as the
  // server holds it: on the first load, and after a reconnect, when the GM
  // may have changed them while this page was away.
  const applyCampaignEffects = useCallback((data: Campaign) => {
    // Initialize atmosphere state from saved campaign vibeSettings
    const vs = data.vibeSettings as VibeSettingsBlob | undefined;
    setActiveAtmosphereEffect(vs?.atmosphereEffect ?? null);
    if (vs?.atmosphereAudio?.assetId) {
      setActiveAtmosphereAudio({
        assetId: vs.atmosphereAudio.assetId,
        audioUrl: `/api/assets/audio/${vs.atmosphereAudio.assetId}`,
        volume: vs.atmosphereAudio.volume ?? 0.5,
        loop: vs.atmosphereAudio.loop !== false,
      });
    } else {
      setActiveAtmosphereAudio(null);
    }

    setActiveVibeEffect(vibeEffectOf(data.vibeSettings, data.currentVibe));
  }, []);

  // Load campaign data
  const loadCampaign = useCallback(async (campaignId: string) => {
    const seq = ++loadSeq.current;
    const isNewest = () => seq === loadSeq.current;
    setLoading(true);
    setError(null);

    try {
      const data = await campaignService.getCampaign(campaignId);
      if (!isNewest()) return;
      setCampaign(data);

      // Initialize active session from campaign response
      setActiveSession(data.activeSession ?? null);

      applyCampaignEffects(data);

      // Load current map via the filtered REST endpoint so tokens are spirit-filtered
      // per this user's role. The campaign response (maps: true) returns raw unfiltered
      // token JSON — we must NOT use those tokens directly.
      if (data.currentMapId) {
        // Token events for the map that arrive while it is read wait for it.
        useGameStore.getState().expectTokensOf(data.currentMapId);
        const joinsBefore = joins.current;
        try {
          const { map, spiritVisible } = await api.getMap(data.id, data.currentMapId);
          if (!isNewest()) return;
          tableRead.current = { mapId: map.id, joins: joinsBefore };
          putTableMap(map);
          showTokensOf(map);
          setPlayerSpiritVisible(spiritVisible ?? false);
        } catch (err) {
          if (!isNewest()) return;
          console.error("[CampaignContext] Failed to load the table's map:", errorSummary(err));
          // Fall back to embedded map metadata (no tokens) if the fetch fails
          const mapMeta = data.maps?.find((m: { id: string }) => m.id === data.currentMapId);
          if (mapMeta) {
            putTableMap(mapMeta);
            useGameStore.getState().setTokens([], mapMeta.id);
          }
          tokensNotRead(data.currentMapId);
        }
      }

      // A map this tab was preparing before a reload: for the GM only, and
      // only while it is still a map of the campaign the table is not on.
      const kept = optionalSessionStorage.getItem(preparingMapKey(data.id));
      const isGm = data.memberships?.some((m) => m.userId === userIdRef.current && m.role === 'GM') ?? false;
      if (kept && (!isGm || kept === data.currentMapId || !data.maps?.some((m) => m.id === kept))) {
        optionalSessionStorage.removeItem(preparingMapKey(data.id));
      } else if (kept) {
        // Superseded only by something the GM does here, which sets the
        // kept map itself; the table moving meanwhile does not cancel it.
        const seq = ++viewSeq.current;
        useGameStore.getState().expectTokensOf(kept);
        try {
          const { map } = await api.getMap(data.id, kept);
          if (!isNewest() || seq !== viewSeq.current) {
            stopExpecting(kept);
            return;
          }
          if (map.id === tableMapId()) {
            // The table has come to it while the page loaded.
            stopExpecting(kept);
            optionalSessionStorage.removeItem(preparingMapKey(data.id));
            return;
          }
          setPrepared(map);
          showTokensOf(map);
        } catch (err) {
          stopExpecting(kept);
          if (!isNewest()) return;
          console.error('Failed to load the map being prepared:', errorSummary(err));
          optionalSessionStorage.removeItem(preparingMapKey(data.id));
          setPreparingEnded({ mapName: data.maps?.find((m) => m.id === kept)?.name ?? 'The map', reason: 'not-read' });
        }
      }
    } catch (err) {
      if (!isNewest()) return;
      console.error('Failed to load campaign:', errorSummary(err));

      // Handle specific errors
      if (apiErrorStatus(err) === 403) {
        setError('You do not have permission to view this campaign');
        redirectTimer.current = setTimeout(() => navigate('/dashboard', { replace: true }), 2000);
      } else if (apiErrorStatus(err) === 404) {
        setError('Campaign not found');
        redirectTimer.current = setTimeout(() => navigate('/dashboard', { replace: true }), 2000);
      } else {
        setError(apiErrorMessage(err) || 'Failed to load campaign. Reload the page to try again.');
      }
    } finally {
      if (isNewest()) setLoading(false);
    }
  }, [navigate, applyCampaignEffects, setPrepared, putTableMap]);

  // Every map listed or dropped, and every change that does not say when it
  // was made, is counted, so a read of the list that one crossed is known to
  // be older than it, and made again. A change that says when is known by
  // that (newerMap): a busy table sends one with each change of its tokens.
  // A player is never sent when, so theirs is counted where it changes what
  // the list holds of the map, which a change of its tokens does not.
  const mapListSeq = useRef(0);

  /** Read the campaign, and again where a map was listed or dropped meanwhile. */
  const readCampaign = useCallback(async (campaignId: string) => {
    for (;;) {
      const seq = mapListSeq.current;
      const fresh = await campaignService.getCampaign(campaignId);
      if (seq === mapListSeq.current || shownCampaignId.current !== campaignId) return fresh;
    }
  }, []);

  /** The campaign as it is now, or null when a newer re-read has started or the page has moved on. */
  const rereadCampaign = useCallback(async (campaignId: string) => {
    const seq = ++rereadSeq.current;
    const fresh = await readCampaign(campaignId);
    return seq === rereadSeq.current && shownCampaignId.current === campaignId ? fresh : null;
  }, [readCampaign]);

  // Re-read the campaign in place. Going through loadCampaign set `loading`,
  // so the page swapped the live table for its spinner and back: a Campaign
  // Settings save fetched every token picture again and reopened the
  // settings on their first tab.
  const refreshCampaign = useCallback(async () => {
    const campaignId = campaign?.id;
    if (!campaignId) return;
    try {
      const fresh = await rereadCampaign(campaignId);
      if (!fresh) return;
      setCampaign((prev) => (prev && prev.id === fresh.id ? { ...fresh, maps: fresh.maps && newerMaps(prev.maps, fresh.maps) } : prev));
      setActiveSession(fresh.activeSession ?? null);
    } catch (err) {
      console.error('[CampaignContext] Failed to refresh the campaign:', errorSummary(err));
    }
  }, [campaign?.id, rereadCampaign]);

  /**
   * Read a map, and read it again when a map on screen was edited
   * (updateMap) while it was read: the answer is older than the edit and
   * would put back what it replaced, such as a picture Paint's save has just
   * deleted. Null after three such reads: the edit stands.
   */
  const readMapAfterEdits = useCallback(async (campaignId: string, mapId: string) => {
    for (let tries = 0; tries < 3; tries += 1) {
      const edits = editSeq.current;
      const read = await api.getMap(campaignId, mapId);
      if (edits === editSeq.current) return read;
    }
    return null;
  }, []);

  // Read the map on screen again, with its tokens: a character's new token
  // picture is written onto its tokens on the server (character.updated with
  // tokensChanged, for the GM). A reconnect reads it in catchUpAfterReconnect. Cheaper
  // than a full campaign reload, and it leaves the atmosphere and audio alone.
  const refreshCurrentMap = useCallback(async () => {
    const shown = preparedRef.current ?? tableMapRef.current;
    if (!campaign?.id || !shown) return;
    const seq = viewSeq.current;
    const tSeq = tableSeq.current;
    useGameStore.getState().expectTokensOf(shown.id);
    try {
      const read = await readMapAfterEdits(campaign.id, shown.id);
      if (!read) {
        stopExpecting(shown.id);
        return;
      }
      const { map, spiritVisible } = read;
      if (preparedRef.current?.id === map.id && seq === viewSeq.current) {
        setPrepared(map);
      } else if (tableMapRef.current?.id === map.id && !preparedRef.current && seq === viewSeq.current && tSeq === tableSeq.current) {
        putTableMap(map);
        setPlayerSpiritVisible(spiritVisible ?? false);
      } else {
        // The page has moved to another map, or a newer copy of this one
        // arrived meanwhile: these are not its tokens now.
        stopExpecting(map.id);
        return;
      }
      showTokensOf(map);
    } catch (err) {
      console.error('[CampaignContext] Failed to read the map on screen again:', errorSummary(err));
      // Of another map by now, it says nothing of the one on screen.
      if ((preparedRef.current ?? tableMapRef.current)?.id === shown.id && seq === viewSeq.current && shownCampaignId.current === campaign.id) tokensNotRead(shown.id);
      else stopExpecting(shown.id);
    }
  }, [campaign?.id, setPrepared, putTableMap, readMapAfterEdits]);

  // Events sent while this page was offline, or before its connection first
  // joined, are not replayed: a pause or an end, a member's role, a switch to
  // another map, the vibe, the weather and ambient track, the spirit layer.
  // Re-read them without the full reload's loading screen, then load the map
  // the table is on now, which may not be the one this page had (a player may
  // no longer read it). It is not read again where its last read began after
  // the join, as it can on the first.
  const catchUpAfterReconnect = useCallback(async () => {
    const campaignId = campaign?.id;
    if (!campaignId) return;
    // Each answer is applied only while the page still shows this campaign:
    // one arriving after a switch to another would write over it.
    const stillShown = () => shownCampaignId.current === campaignId;
    // A gameSystem.changed sent while the page was away is not replayed
    // either: the list of game systems and the campaign's package
    // definition are read again, as that event has them read.
    const heldSystem = campaign?.gameSystem ?? null;
    void refetchGameSystems(queryClient, heldSystem);
    let mapId = tableMapId();
    let isGm = userRoleRef.current === 'GM';
    try {
      const fresh = await readCampaign(campaignId);
      if (!stillShown()) return;
      // A package removed meanwhile left the campaign on no game system; an
      // update or a removal rewrote its characters' sheets. They are taken
      // as read now, as followSystemChange takes them.
      if ((fresh.gameSystem ?? null) !== heldSystem) void refetchGameSystems(queryClient, fresh.gameSystem);
      setCampaign((prev) =>
        prev && prev.id === fresh.id
          ? {
              ...prev,
              gameSystem: fresh.gameSystem,
              characters: fresh.characters ?? prev.characters,
              status: fresh.status,
              memberships: fresh.memberships,
              currentMapId: fresh.currentMapId,
              maps: fresh.maps ? newerMaps(prev.maps, fresh.maps) : prev.maps,
              currentVibe: fresh.currentVibe,
              vibeSettings: fresh.vibeSettings,
              spiritLayerEnabled: fresh.spiritLayerEnabled,
              spiritLayerStyle: fresh.spiritLayerStyle,
            }
          : prev
      );
      setActiveSession(fresh.activeSession ?? null);
      applyCampaignEffects(fresh);
      mapId = fresh.currentMapId ?? null;
      // The list just read, not the one this page had: the role may have
      // changed while it was away.
      isGm = fresh.memberships?.some((m) => m.userId === userIdRef.current && m.role === 'GM') ?? false;
    } catch (err) {
      console.error('[CampaignContext] Failed to refresh the campaign after reconnect:', errorSummary(err));
    }
    const seq = ++viewSeq.current;
    // The table moved off the map on screen while the page was away, and
    // something on it holds that map: it stays, as a prepared map.
    if (!preparedRef.current && isGm && tableMapRef.current && tableMapRef.current.id !== mapId
      && [...guards.current].some((g) => g.holds?.() === true)) {
      setPrepared(tableMapRef.current);
    }
    const prepared = preparedRef.current;
    // Still preparing, and still allowed to: the table may have come to that
    // map, or this user may no longer be its GM, while the page was away.
    const keepPreparing = prepared !== null && prepared.id !== mapId && isGm;
    let tableMap: CampaignMap | null = tableMapRef.current;
    const isReadSince = joins.current > 0 && tableRead.current?.mapId === mapId && tableRead.current?.joins === joins.current && tableMap?.id === mapId;
    if (mapId && !(isReadSince && (!prepared || keepPreparing))) {
      const tSeq = tableSeq.current;
      const joinsBefore = joins.current;
      if (!keepPreparing) useGameStore.getState().expectTokensOf(mapId);
      try {
        const { map, spiritVisible } = await api.getMap(campaignId, mapId);
        if (!stillShown() || seq !== viewSeq.current) {
          stopExpecting(mapId);
          return;
        }
        tableRead.current = { mapId: map.id, joins: joinsBefore };
        // A map.changed that came in meanwhile is newer than this read.
        // Decided once: putTableMap counts this read's own write.
        const newest = tSeq === tableSeq.current;
        if (newest) {
          putTableMap(map);
          tableMap = map;
        }
        if (!keepPreparing) {
          if (prepared) setPrepared(null, prepared.id === mapId ? undefined : 'not-gm');
          if (newest) showTokensOf(map);
          else stopExpecting(mapId);
          setPlayerSpiritVisible(spiritVisible ?? false);
        }
      } catch (err) {
        console.error('[CampaignContext] Failed to refresh the current map after reconnect:', errorSummary(err));
        if (keepPreparing || !stillShown() || seq !== viewSeq.current) stopExpecting(mapId);
        else tokensNotRead(mapId);
      }
    }
    if (!keepPreparing || !prepared) return;
    // The map being prepared, and its tokens, as the server holds them now.
    // One deleted while the page was away ends preparing.
    useGameStore.getState().expectTokensOf(prepared.id);
    try {
      const read = await readMapAfterEdits(campaignId, prepared.id);
      if (!read || !stillShown() || seq !== viewSeq.current) {
        stopExpecting(prepared.id);
        return;
      }
      const { map } = read;
      setPrepared(map);
      showTokensOf(map);
    } catch (err) {
      if (!stillShown() || seq !== viewSeq.current) {
        stopExpecting(prepared.id);
        return;
      }
      if (apiErrorStatus(err) === 404) {
        stopExpecting(prepared.id);
        setPrepared(null, 'deleted');
        if (tableMap) showTokensOf(tableMap);
        else useGameStore.getState().setTokens([], null);
      } else {
        console.error('[CampaignContext] Failed to refresh the map being prepared after reconnect:', errorSummary(err));
        tokensNotRead(prepared.id);
      }
    }
  }, [campaign?.id, campaign?.gameSystem, applyCampaignEffects, setPrepared, putTableMap, readMapAfterEdits, readCampaign]);

  // The page gave up reading the map on screen and offers to try again: all
  // that a reconnect reads again, or the campaign where it has no map yet.
  const readMapAgain = useCallback(async () => {
    const campaignId = shownCampaignId.current;
    if (!campaignId) return;
    if (preparedRef.current ?? tableMapRef.current) await catchUpAfterReconnect();
    else await loadCampaign(campaignId);
  }, [catchUpAfterReconnect, loadCampaign]);

  // Update currentVibe + activeVibeEffect when vibe.updated WS event arrives
  const updateVibe = useCallback((period: string, hue: string, filter: string) => {
    setCampaign((prev) => (prev ? { ...prev, currentVibe: period } : null));
    setActiveVibeEffect({ hue, filter });
  }, []);

  // The vibe periods as saved, and the vibe they leave in force: from the
  // GM's own save, and from the broadcast every member's page is sent.
  const updateVibeSettings = useCallback((settings: VibeSettings, currentVibe: string | null) => {
    setCampaign((prev) => (prev ? { ...prev, vibeSettings: settings, currentVibe } : null));
    setActiveVibeEffect(vibeEffectOf(settings, currentVibe));
  }, []);

  // The GM saved the vibe periods. Every page shows them and the vibe's tint,
  // so each takes the periods and the vibe the save left: an edited period in
  // force shows its new colour, and one renamed or deleted ends the vibe.
  useEffect(() => {
    const handleVibeSettings = (data: VibeSettingsUpdatedBroadcast) => {
      if (shownCampaignId.current !== data?.campaignId) return;
      updateVibeSettings(data.vibeSettings, data.currentVibe);
    };
    socketClient.on('vibe.settings.updated', handleVibeSettings);
    return () => {
      socketClient.off('vibe.settings.updated', handleVibeSettings);
    };
  }, [updateVibeSettings]);

  // An administrator changed the game system package the campaign is on,
  // or was on: removing it converts the campaign's characters to Flexible
  // sheets and takes its creatures off it. The page reads again what the
  // package decided: the list of game systems and the package's definition,
  // the campaign with its game system and characters, and the map on screen
  // (a map being prepared as well as the table's), so no token or character
  // keeps what the page loaded.
  const followSystemChange = useEffectEvent((change: GameSystemChangedBroadcast) => {
    void refetchGameSystems(queryClient, change.gameSystem);
    void refreshCurrentMap();
    rereadCampaign(change.campaignId)
      .then((fresh) => {
        if (!fresh) return;
        setCampaign((prev) => (prev && prev.id === fresh.id
          ? { ...prev, gameSystem: fresh.gameSystem, memberships: fresh.memberships, characters: fresh.characters ?? prev.characters }
          : prev));
      })
      .catch((err: unknown) => console.error('[CampaignContext] Failed to read the campaign again after its game system changed:', errorSummary(err)));
  });

  useEffect(() => {
    const handleSystemChanged = (data: GameSystemChangedBroadcast) => {
      if (shownCampaignId.current !== data?.campaignId) return;
      followSystemChange(data);
    };
    socketClient.on('gameSystem.changed', handleSystemChanged);
    return () => {
      socketClient.off('gameSystem.changed', handleSystemChanged);
    };
  }, []);

  // The GM saved Campaign Settings. A player at the table takes them without a
  // reload: the chat box's cooldown, the campaign's name and description, and
  // whether they may draw on the map.
  useEffect(() => {
    const handleSettings = (data: CampaignSettingsUpdatedBroadcast) => {
      if (shownCampaignId.current !== data?.campaignId) return;
      const { name, description, chatCooldownEnabled, chatCooldownSeconds, playersMayDraw } = data;
      // Kept as sent, as the campaign's own answer is: an id this build does
      // not know, an installed package's among them, is shown as an
      // unsupported system wherever the campaign's system is read.
      const gameSystem = data.gameSystem as Campaign['gameSystem'];
      setCampaign((prev) => (prev ? { ...prev, name, description, gameSystem, chatCooldownEnabled, chatCooldownSeconds, playersMayDraw } : null));
    };
    socketClient.on('campaign.settings.updated', handleSettings);
    return () => {
      socketClient.off('campaign.settings.updated', handleSettings);
    };
  }, []);

  // Update campaign.status in local state (called by session WebSocket listeners)
  const updateCampaignStatus = useCallback((status: CampaignStatus) => {
    setCampaign((prev) => (prev ? { ...prev, status } : null));
  }, []);

  // The campaign's current map and campaign.currentMapId are one fact: every
  // switch goes through here, so the id follows the map. The Map Library
  // re-reads campaign.currentMapId each time it opens for its Active badge,
  // which pointed at the map the page loaded with until this kept it current.
  const setCurrentMap = useCallback((map: CampaignMap | null | ((current: CampaignMap | null) => CampaignMap | null)) => {
    if (typeof map === 'function') {
      putTableMap(map);
      return;
    }
    putTableMap(map);
    if (map) {
      setCampaign((prev) =>
        prev && prev.currentMapId !== map.id ? { ...prev, currentMapId: map.id } : prev,
      );
    }
  }, [putTableMap]);

  /** campaign.maps as last drawn, for an event to look a map up in. */
  const mapListRef = useRef<readonly CampaignMap[]>([]);
  useEffect(() => { mapListRef.current = campaign?.maps ?? []; }, [campaign?.maps]);
  /** Changes one listed map, from its latest entry. */
  const patchListedMap = useCallback((mapId: string, changes: Partial<CampaignMap>) => {
    if (changes.updatedAt === undefined) mapListSeq.current += 1;
    setCampaign((prev) => (prev?.maps ? { ...prev, maps: prev.maps.map((m) => (m.id === mapId ? { ...m, ...changes } : m)) } : prev));
  }, []);

  // Keep campaign.maps in step with the Map Library (create, rename, import).
  const upsertCampaignMap = useCallback((map: CampaignMap) => {
    if (!mapListRef.current.some((m) => m.id === map.id)) mapListSeq.current += 1;
    setCampaign((prev) => {
      if (!prev) return prev;
      const maps = prev.maps ?? [];
      return maps.some((m) => m.id === map.id)
        ? { ...prev, maps: maps.map((m) => (m.id === map.id ? newerMap(m, map) : m)) }
        : { ...prev, maps: [map, ...maps] };
    });
  }, []);

  // Leave the map being prepared for the table's, at once and asking no
  // guard: the map was deleted, or this user is no longer the GM. The page
  // says why (preparingEnded). The table's map shows at once with the
  // tokens it was last read with, then as it is now.
  const endPreparing = useCallback((reason: PreparingEnded['reason']) => {
    if (!preparedRef.current) return;
    const seq = ++viewSeq.current;
    setPrepared(null, reason);
    const tableMap = tableMapRef.current;
    if (tableMap) showTokensOf(tableMap);
    else useGameStore.getState().setTokens([], null);
    const campaignId = shownCampaignId.current;
    const tableId = tableMapId();
    if (!campaignId || !tableId) return;
    const tSeq = tableSeq.current;
    useGameStore.getState().expectTokensOf(tableId);
    api.getMap(campaignId, tableId)
      .then(({ map, spiritVisible }) => {
        if (seq !== viewSeq.current || shownCampaignId.current !== campaignId || tSeq !== tableSeq.current) {
          stopExpecting(tableId);
          return;
        }
        putTableMap(map);
        showTokensOf(map);
        setPlayerSpiritVisible(spiritVisible ?? false);
      })
      .catch((err: unknown) => {
        console.error('[CampaignContext] Failed to load the table\'s map:', errorSummary(err));
        // The table's map stays on screen with the tokens it was last read with.
        if (seq === viewSeq.current && shownCampaignId.current === campaignId && tSeq === tableSeq.current) tokensNotRead(tableId);
        else stopExpecting(tableId);
      });
  }, [setPrepared, putTableMap]);

  // Drop a deleted map from campaign.maps.
  const removeCampaignMap = useCallback((mapId: string) => {
    mapListSeq.current += 1;
    setCampaign((prev) => {
      if (!prev?.maps) return prev;
      return { ...prev, maps: prev.maps.filter((m) => m.id !== mapId) };
    });
    if (preparedRef.current?.id === mapId) endPreparing('deleted');
  }, [endPreparing]);

  const updateMap = useCallback((mapId: string, map: CampaignMap | ((current: CampaignMap) => CampaignMap)) => {
    editSeq.current += 1;
    const next = (current: CampaignMap) => (typeof map === 'function' ? map(current) : newerMap(current, map));
    putTableMap((current) => (current && current.id === mapId ? next(current) : current), false);
    const prepared = preparedRef.current;
    if (prepared && prepared.id === mapId) setPrepared(next(prepared));
  }, [setPrepared, putTableMap]);

  // The page shows the table's map, now `map`, with its tokens. Preparing
  // ends: the table has come to the prepared map, or the page went with it.
  const followTable = useCallback((map: CampaignMap) => {
    setCurrentMap(map);
    if (preparedRef.current) setPrepared(null);
    // The map as the server sends it now is newer than any event kept for
    // a read of it still out: those are dropped, not applied over it, and
    // the read's older answer is not applied (tableSeq).
    if (useGameStore.getState().loadingTokensOf === map.id) useGameStore.getState().expectTokensOf(null);
    showTokensOf(map);
  }, [setCurrentMap, setPrepared]);

  const showTableMap = useCallback((map: CampaignMap) => {
    viewSeq.current += 1;
    followTable(map);
  }, [followTable]);

  // The table's map as every page is sent it (map.changed), for its entry in
  // campaign.maps: another page may have edited it. A map is sent again for
  // each change of its tokens too, which the list holds nothing of; the time
  // of that change is kept, as an older answer is known by it (newerMap).
  const listTableMap = useCallback((map: CampaignMap) => {
    const {
      tokens: _tokens, annotations: _annotations, wallSegments: _walls, lights: _lights, fogData: _fog, updatedAt,
      ...listed
    } = map;
    const held = mapListRef.current.find((m) => m.id === map.id);
    if (!held || (Object.keys({ ...listed, updatedAt }) as (keyof typeof listed | 'updatedAt')[]).every((key) => held[key] === map[key])) return;
    patchListedMap(map.id, { ...listed, updatedAt });
  }, [patchListedMap]);

  const receiveTableMap = useCallback((map: CampaignMap): boolean => {
    listTableMap(map);
    const prepared = preparedRef.current;
    const shown = tableMapRef.current;
    // Unsaved work on the map on screen keeps it there as a prepared map,
    // for the GM alone: the table moves on without this page.
    const held = !prepared && shown !== null && shown.id !== map.id
      && userRoleRef.current === 'GM' && [...guards.current].some((g) => g.holds?.() === true);
    if (held) {
      setPrepared(shown);
      setCurrentMap(map);
      return false;
    }
    if (prepared && prepared.id !== map.id) {
      setCurrentMap(map);
      return false;
    }
    followTable(map);
    return true;
  }, [setCurrentMap, setPrepared, followTable, listTableMap]);

  const mayChangeViewedMap = useCallback(async (change: ViewedMapChange): Promise<boolean> => {
    for (const guard of [...guards.current]) {
      // A guard that fails to answer keeps the map on screen, as a no does.
      let may = false;
      try {
        may = await guard.mayLeave(change);
      } catch (err) {
        console.error('[CampaignContext] A guard on the map on screen failed to answer:', errorSummary(err));
      }
      if (!may) return false;
    }
    return true;
  }, []);

  const registerViewedMapGuard = useCallback((guard: ViewedMapGuard) => {
    guards.current.add(guard);
    return () => {
      guards.current.delete(guard);
    };
  }, []);

  const backToTable = useCallback(async (): Promise<boolean> => {
    if (!preparedRef.current) return true;
    if (!(await mayChangeViewedMap({ kind: 'back-to-table', toMapId: tableMapId() }))) return false;
    const campaignId = shownCampaignId.current;
    if (!campaignId) return false;
    const seq = ++viewSeq.current;
    // The table can move while its map is read; it is then read again where
    // it is, a few times at most.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      // The table came to the map being prepared meanwhile: that is the table.
      if (!preparedRef.current) return true;
      const tableId = tableMapId();
      if (!tableId) {
        setPrepared(null);
        useGameStore.getState().setTokens([], null);
        return true;
      }
      const tSeq = tableSeq.current;
      useGameStore.getState().expectTokensOf(tableId);
      let answer: Awaited<ReturnType<typeof api.getMap>>;
      try {
        answer = await api.getMap(campaignId, tableId);
      } catch (err) {
        stopExpecting(tableId);
        console.error('[CampaignContext] Failed to load the table\'s map:', errorSummary(err));
        throw err;
      }
      if (seq !== viewSeq.current || shownCampaignId.current !== campaignId) {
        stopExpecting(tableId);
        return false;
      }
      if (tSeq !== tableSeq.current) continue;
      putTableMap(answer.map);
      setPrepared(null);
      showTokensOf(answer.map);
      setPlayerSpiritVisible(answer.spiritVisible ?? false);
      return true;
    }
    // Still preparing; the page says why.
    throw new TableKeptMovingError();
  }, [mayChangeViewedMap, setPrepared, putTableMap]);

  const openToPrepare = useCallback(async (mapId: string): Promise<boolean> => {
    const campaignId = shownCampaignId.current;
    if (!campaignId || userRoleRef.current !== 'GM') return false;
    if (mapId === tableMapId()) return backToTable();
    if (preparedRef.current?.id === mapId) return true;
    if (!(await mayChangeViewedMap({ kind: 'open-other', toMapId: mapId }))) return false;
    const seq = ++viewSeq.current;
    useGameStore.getState().expectTokensOf(mapId);
    try {
      const { map } = await api.getMap(campaignId, mapId);
      if (seq !== viewSeq.current || shownCampaignId.current !== campaignId || userRoleRef.current !== 'GM') {
        stopExpecting(mapId);
        return false;
      }
      // The table came to it while it loaded, and the page with it.
      if (map.id === tableMapId()) {
        stopExpecting(mapId);
        return true;
      }
      setPrepared(map);
      showTokensOf(map);
      return true;
    } catch (err) {
      stopExpecting(mapId);
      console.error('[CampaignContext] Failed to open the map to prepare:', errorSummary(err));
      throw err;
    }
  }, [backToTable, mayChangeViewedMap, setPrepared]);

  const clearPreparingEnded = useCallback(() => setPreparingEnded(null), []);

  // Update atmosphere effect (called by AtmospherePlayer on WS broadcast)
  const updateAtmosphereEffect = useCallback((effect: string | null) => {
    setActiveAtmosphereEffect(effect);
  }, []);

  // Update atmosphere audio (called by AtmospherePlayer on WS broadcast)
  const updateAtmosphereAudio = useCallback((audio: { assetId: string; audioUrl: string; volume: number; loop: boolean } | null) => {
    setActiveAtmosphereAudio(audio);
  }, []);

  // Listen for real-time character HP updates. They go to the game store,
  // where only the roster and the map's HP bars read them: a new context
  // value for every hit of a fight re-rendered everything on the page.
  useEffect(() => {
    const handleHpUpdated = (data: CharacterHpUpdatedBroadcast) => {
      useGameStore.getState().setCharacterHp(data.characterId, data.hp);
    };

    socketClient.onCharacterHpUpdated(handleHpUpdated);
    return () => {
      socketClient.off('character.hp.updated', handleHpUpdated);
    };
  }, []);

  /**
   * The GM seat moved.
   *
   * `userRole` is derived from the membership list, and everything that asks
   * "am I the GM?" reads it, so patching the list here brings the whole page
   * into line — the controls a GM gets appear, and the ones a former GM had
   * disappear, without a reload. The server has already changed what it will
   * accept, so a page still offering the old controls would only produce
   * refusals.
   */
  useEffect(() => {
    const handleGmTransferred = (data: GmTransferredBroadcast) => {
      setCampaign((prev) => {
        if (!prev || prev.id !== data.campaignId || !prev.memberships) return prev;
        return {
          ...prev,
          memberships: prev.memberships.map((m) =>
            m.userId === data.newGmId
              ? { ...m, role: 'GM' as CampaignRole }
              : m.userId === data.previousGmId
                ? { ...m, role: 'PLAYER' as CampaignRole }
                : m
          ),
        };
      });
    };

    socketClient.onGmTransferred(handleGmTransferred);
    return () => {
      socketClient.off('campaign.gm.transferred', handleGmTransferred);
    };
  }, []);

  /**
   * A member's role changed, possibly this user's own. The server has
   * already applied it to what it accepts, so the page follows: `userRole`
   * is read from the membership list. The `authenticated` reply also carries
   * this user's role, which catches a change made while this page was
   * offline and never heard.
   */
  useEffect(() => {
    const handleRoleChanged = (data: MemberRoleChangedBroadcast) => {
      setCampaign((prev) => (prev && prev.id === data.campaignId ? withMemberRole(prev, data.userId, data.role) : prev));
    };
    const handleAuthenticated = (data: { campaignId?: string; userId?: string; role?: CampaignRole }) => {
      if (!data?.campaignId || !data.userId || !data.role) return;
      const { campaignId, userId, role } = data;
      setCampaign((prev) => (prev && prev.id === campaignId ? withMemberRole(prev, userId, role) : prev));
    };
    // Someone joined, left, or brought a character: the roster refetches, and
    // so do the member list everything else on the page reads (Duplicate
    // keeps a token's controller only while they are a player here) and the
    // campaign's characters (which tokens offer View Character Sheet and Roll).
    const handleRosterUpdated = (data: { campaignId?: string }) => {
      const campaignId = data?.campaignId;
      if (!campaignId) return;
      rereadCampaign(campaignId)
        .then((fresh) => {
          if (!fresh) return;
          setCampaign((prev) => (prev && prev.id === fresh.id
            ? { ...prev, memberships: fresh.memberships, characters: fresh.characters ?? prev.characters }
            : prev));
        })
        .catch((err: unknown) => console.error('[CampaignContext] Failed to refresh members:', errorSummary(err)));
    };
    socketClient.onMemberRoleChanged(handleRoleChanged);
    socketClient.on('authenticated', handleAuthenticated);
    socketClient.on('roster.updated', handleRosterUpdated);
    return () => {
      socketClient.off('campaign.role.changed', handleRoleChanged);
      socketClient.off('authenticated', handleAuthenticated);
      socketClient.off('roster.updated', handleRosterUpdated);
    };
  }, [rereadCampaign]);

  // Whose sight the server gave up on, told to the GM alone. A new connection
  // is told it anew, and nothing where there is no more of it.
  useEffect(() => {
    const handleSightLimited = (told: SightLimitedBroadcast) => { useGameStore.getState().setSightLimited(told); };
    const handleAuthenticated = () => { useGameStore.getState().setSightLimited(null); };
    socketClient.on('sight:limited', handleSightLimited);
    socketClient.on('authenticated', handleAuthenticated);
    return () => {
      socketClient.off('sight:limited', handleSightLimited);
      socketClient.off('authenticated', handleAuthenticated);
    };
  }, []);

  // A map deleted from another of the GM's pages, or by a script: the GM's
  // sockets are told, so a page preparing it goes back to the table's.
  useEffect(() => {
    const handleMapDeleted = (data: { mapId?: unknown }) => {
      if (typeof data?.mapId === 'string') removeCampaignMap(data.mapId);
    };
    socketClient.on('map.deleted', handleMapDeleted);
    return () => {
      socketClient.off('map.deleted', handleMapDeleted);
    };
  }, [removeCampaignMap]);

  // A map made or edited from another of the GM's pages, or by a script. The
  // GM's sockets are told of one the table is not on with its name and all it
  // is drawn from; the table's is told with its four flags here, and the rest
  // in map.changed (listTableMap). A map this page has not heard of is a new
  // one: the list is read again, since the event is not the whole of what it
  // holds. One read at a time, made again when a map was listed or dropped
  // meanwhile, so a script making many maps costs a read or two. Of a map
  // that was changed while it was read, the newer is kept.
  useEffect(() => {
    let reading: string | null = null;
    const readList = async (campaignId: string) => {
      if (reading === campaignId) return;
      reading = campaignId;
      try {
        let seq: number;
        let maps: CampaignMap[];
        do {
          seq = mapListSeq.current;
          maps = await mapService.getMaps(campaignId);
          if (shownCampaignId.current !== campaignId) return;
        } while (seq !== mapListSeq.current);
        setCampaign((prev) => {
          if (!prev || prev.id !== campaignId) return prev;
          return { ...prev, maps: newerMaps(prev.maps, maps) };
        });
      } catch (err) {
        console.error('[CampaignContext] Failed to read the list of maps:', errorSummary(err));
      } finally {
        if (reading === campaignId) reading = null;
      }
    };
    const handleMapSettings = ({ mapId, ...settings }: MapSettingsBroadcast) => {
      const campaignId = shownCampaignId.current;
      if (!campaignId) return;
      if (mapListRef.current.some((m) => m.id === mapId)) {
        patchListedMap(mapId, settings);
      } else if (settings.name !== undefined) {
        mapListSeq.current += 1;
        void readList(campaignId);
      }
    };
    socketClient.on('map:settings:updated', handleMapSettings);
    return () => {
      socketClient.off('map:settings:updated', handleMapSettings);
    };
  }, [patchListedMap]);

  // A map being prepared is the GM's alone: once this user is not the GM
  // (the seat handed over, or their role changed) the page shows the
  // table's map, which is all the server sends them now.
  useEffect(() => {
    if (userRole !== 'GM' && preparedRef.current) endPreparing('not-gm');
  }, [userRole, endPreparing]);

  // Update spirit layer enabled/style in local campaign state
  const updateCampaignSpiritLayer = useCallback((enabled: boolean, style?: string) => {
    setCampaign((prev) =>
      prev
        ? {
            ...prev,
            spiritLayerEnabled: enabled,
            spiritLayerStyle: style ?? prev.spiritLayerStyle,
          }
        : null
    );
  }, []);

  // Load campaign on mount or when ID changes.
  // The game store is a module singleton (it outlives this provider), so
  // clear it before loading a different campaign and on unmount — otherwise
  // the previous campaign's tokens would flash on the next session screen.
  useEffect(() => {
    useGameStore.getState().clearGameState();
    // Another campaign's page starts on its table's map; this tab's kept
    // map for the old one stays kept.
    preparedRef.current = null;
    setPreparedMapState(null);
    if (id) {
      loadCampaign(id);
    }
    return () => {
      // A load still on its way is for a page that is gone.
      loadSeq.current += 1;
      if (redirectTimer.current) clearTimeout(redirectTimer.current);
      redirectTimer.current = null;
      useGameStore.getState().clearGameState();
    };
  }, [id, loadCampaign]);

  // Context value — memoized so consumers only re-render when a field they
  // read actually changes, not on every provider render (e.g. token moves
  // no longer force the whole campaign subtree to reconcile).
  const viewedMap = preparedMap ?? currentMap;
  const isPreparing = preparedMap !== null;
  const value: CampaignContextState = useMemo(() => ({
    campaign,
    currentMap,
    viewedMap,
    isPreparing,
    userRole,
    loading,
    error,
    loadCampaign,
    refreshCampaign,
    refreshCurrentMap,
    catchUpAfterReconnect,
    readMapAgain,
    setCurrentMap,
    updateMap,
    receiveTableMap,
    showTableMap,
    openToPrepare,
    backToTable,
    mayChangeViewedMap,
    registerViewedMapGuard,
    preparingEnded,
    clearPreparingEnded,
    upsertCampaignMap,
    removeCampaignMap,
    updateCampaignSpiritLayer,
    gmViewBothPlanes,
    setGmViewBothPlanes,
    playerSpiritVisible,
    setPlayerSpiritVisible,
    currentVibe,
    activeVibeEffect,
    updateVibe,
    updateVibeSettings,
    activeSession,
    setActiveSession,
    updateCampaignStatus,
    activeAtmosphereEffect,
    updateAtmosphereEffect,
    activeAtmosphereAudio,
    updateAtmosphereAudio,
  }), [
    campaign,
    currentMap,
    viewedMap,
    isPreparing,
    userRole,
    loading,
    error,
    loadCampaign,
    refreshCampaign,
    refreshCurrentMap,
    setCurrentMap,
    catchUpAfterReconnect,
    readMapAgain,
    updateMap,
    receiveTableMap,
    showTableMap,
    openToPrepare,
    backToTable,
    mayChangeViewedMap,
    registerViewedMapGuard,
    preparingEnded,
    clearPreparingEnded,
    upsertCampaignMap,
    removeCampaignMap,
    updateCampaignSpiritLayer,
    gmViewBothPlanes,
    playerSpiritVisible,
    currentVibe,
    activeVibeEffect,
    updateVibe,
    updateVibeSettings,
    activeSession,
    updateCampaignStatus,
    activeAtmosphereEffect,
    updateAtmosphereEffect,
    activeAtmosphereAudio,
    updateAtmosphereAudio,
  ]);

  return (
    <CampaignContext.Provider value={value}>
      {children}
    </CampaignContext.Provider>
  );
}

// ============================================
// Hook for consuming context
// ============================================

export function useCampaign() {
  const context = useContext(CampaignContext);

  if (context === undefined) {
    throw new Error('useCampaign must be used within a CampaignProvider');
  }

  return context;
}
