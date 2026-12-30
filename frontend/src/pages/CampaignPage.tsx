// ============================================
// Campaign Page
// The game table: the map, the session panels and the Party content, drawn
// once (components/campaign/tableHosts.tsx) and arranged by one of the
// page's two arrangements: the desktop's three columns
// (components/campaign/DesktopTable.tsx) from 1024 px wide, and below that
// the compact one, the map with a bar of sheets
// (components/campaign/compact/CompactTable.tsx). Exactly one is mounted,
// chosen by COMPACT_LAYOUT_QUERY. Everything an arrangement change must keep
// stays here: the page's listeners, every window and slide-over and whether
// it is open, and the token quick editor.
// ============================================

import { useState, useEffect, lazy, Suspense, type ReactNode } from 'react';
import { isCampaignOwner } from '@/utils/campaignRoles';
import { useAuth } from '@/contexts/AuthContext';
import { useNavigate } from 'react-router';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { COMPACT_LAYOUT_QUERY } from '@/constants/layout';
import { CampaignProvider, useCampaign } from '@/contexts/CampaignContext';
import { WebSocketProvider, useWebSocket } from '@/contexts/WebSocketContext';
import { LayoutProvider, useCompactLayout } from '@/contexts/LayoutContext';
import { useGameStore } from '@/stores/gameStore';
import { useInitiativeSync } from '@/hooks/useInitiativeSync';
import { usePresenceSync } from '@/hooks/usePresenceSync';
import { useCampaignSystem } from '@/hooks/useCampaignSystem';
import { ArrowLeft, Loader2 } from 'lucide-react';

// Campaign components
import CampaignInfo from '@/components/campaign/CampaignInfo';
import PreparingBanner from '@/components/campaign/PreparingBanner';
import MapLoadNotice from '@/components/campaign/MapLoadNotice';
import SightLimitedNotice from '@/components/campaign/SightLimitedNotice';
import CampaignRoster from '@/components/campaign/CampaignRoster';
// Lazy-loaded — MapCanvas is by far the largest component in the app; splitting
// it into its own chunk keeps the CampaignPage shell fast to load and paints
// the sidebars while the canvas code downloads.
const MapCanvas = lazy(() => import('@/components/campaign/MapCanvas'));
import MapManager from '@/components/campaign/MapManager';
import TokenManager from '@/components/campaign/TokenManager';
import SpiritLayerControls from '@/components/campaign/SpiritLayerControls';
import AtmospherePanel from '@/components/campaign/AtmospherePanel';
import AtmospherePlayer from '@/components/campaign/AtmospherePlayer';
import TableRefusals from '@/components/campaign/TableRefusals';
import NpcQuickEditor from '@/components/campaign/NpcQuickEditor';
import CreatureLibrary from '@/components/campaign/CreatureLibrary';
import TokenTemplateLibrary from '@/components/campaign/TokenTemplateLibrary';
import TokenRoster from '@/components/campaign/TokenRoster';
import CampaignSettingsModal from '@/components/campaign/CampaignSettingsModal';
import CampaignDocumentsModal from '@/components/documents/CampaignDocumentsModal';
import ShortcutsPanel from '@/components/campaign/ShortcutsPanel';
import SessionPanels from '@/components/campaign/SessionPanels';
import DesktopTable from '@/components/campaign/DesktopTable';
import CompactTable from '@/components/campaign/compact/CompactTable';
import { TableHosts, type TablePart } from '@/components/campaign/tableHosts';
import { type SessionToolKey } from '@/components/campaign/SessionToolbar';
import { CampaignStatus } from '@/types';
import type { Token } from '@/types';
import Button from '@/components/ui/Button';
import { useOnRejoin } from '@/hooks/useOnRejoin';
import { useAccessRevoked } from '@/hooks/useAccessRevoked';

// ============================================
// Campaign Page Content (inside provider)
// ============================================

function CampaignPageContent() {
  const navigate = useNavigate();
  const { campaign, viewedMap, loading, error, userRole, updateCampaignStatus, setActiveSession, refreshCurrentMap, catchUpAfterReconnect } = useCampaign();
  const { user } = useAuth();

  /**
   * Owning a campaign and running it are different things once the GM seat can
   * move. The owner keeps the powers that are theirs — deleting the campaign,
   * and taking the seat back — so they need a way into the settings panel even
   * when somebody else is the GM. Without this, handing the game over left the
   * campaign with nobody able to delete it: the owner had the permission and no
   * route to it, the new GM had the route and no permission.
   */
  const isOwner = isCampaignOwner(campaign, user?.id);
  const canOpenSettings = userRole === 'GM' || isOwner;
  const { socket, joinedEpoch, status } = useWebSocket();

  // Mirror combat/initiative state into the game store. Owned here rather than
  // by the initiative panel so both the tracker and the map's active-token
  // ring read one source, and so the subscription survives the panel being
  // collapsed or unmounted.
  useInitiativeSync();
  // Who is online, for the roster's dots and the chat's To list, the same way.
  usePresenceSync(campaign?.id);
  // The campaign's game system: an installed package's definition is fetched
  // and held, so the table answers for it as the registry does.
  useCampaignSystem(campaign?.gameSystem);

  // Once the connection has joined the campaign, catch up via REST. The
  // real-time stream only pushes deltas; moves, wall edits and fog ops, a pause
  // or an end, a member's new role and a switch to another map that broadcast
  // while this client was offline, or was reading the campaign and had not
  // joined it yet, are not replayed, so without this the page stays on what it
  // read before them until the next live event arrives (or a hard refresh).
  // After the join, so nothing sent while the read is in flight is missed.
  useOnRejoin(joinedEpoch, catchUpAfterReconnect, !loading && campaign !== null);

  // Removed from the campaign, left it, the campaign deleted, or the sign-in
  // ended elsewhere: say why and leave the table. Leave Campaign, in the
  // Campaign Info panel, is told the same way.
  const endTable = useAccessRevoked();

  // A player changing their character's token image rewrites the image on every
  // token bound to that character, server-side — tokens hold their own copy. The
  // GM's map has to refetch to show it, but only when tokens really changed:
  // this event also fires for every HP tweak and sheet save. Only the GM is
  // told so here. A player who is sent such a token gets the map with it.
  useEffect(() => {
    if (!socket) return;
    const handleCharacterUpdated = (data: { tokensChanged?: boolean }) => {
      if (data?.tokensChanged) refreshCurrentMap();
    };
    socket.on('character.updated', handleCharacterUpdated);
    return () => {
      socket.off('character.updated', handleCharacterUpdated);
    };
    // refreshCurrentMap MUST be a dependency. It is a useCallback keyed on the
    // campaign and map ids, so its identity changes once they load. Keyed on
    // `socket` alone this effect would run once and capture the version built
    // before either existed — whose body returns immediately — and the refresh
    // would silently never happen. (`socket` is a module singleton, so it never
    // changes identity and cannot re-trigger this on its own.)
  }, [socket, refreshCurrentMap]);
  const [isMapManagerOpen, setIsMapManagerOpen] = useState(false);
  // The empty table's Create Map button opens the Library with Create Map on it.
  const [mapManagerCreates, setMapManagerCreates] = useState(false);
  const [isTokenManagerOpen, setIsTokenManagerOpen] = useState(false);
  const [isSpiritLayerOpen, setIsSpiritLayerOpen] = useState(false);
  const [isAtmospherePanelOpen, setIsAtmospherePanelOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isDocumentsOpen, setIsDocumentsOpen] = useState(false);
  // The keyboard shortcuts window, opened from the header or by ? on the map.
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [isCreatureLibraryOpen, setIsCreatureLibraryOpen] = useState(false);
  const [isTokenTemplateLibraryOpen, setIsTokenTemplateLibraryOpen] = useState(false);
  // The token in the quick editor, with the map it was opened on, which its
  // saves name: the map on screen can change under it (the table moved from
  // elsewhere, the map being prepared deleted).
  const [quickEdit, setQuickEdit] = useState<{ token: Token; mapId: string } | null>(null);
  const editToken = (token: Token) => {
    if (viewedMap) setQuickEdit({ token, mapId: viewedMap.id });
  };
  const compact = useCompactLayout();

  // SessionToolbar reports which tool was clicked; the open/close state
  // for each slide-over stays here.
  const sessionPanelOpeners: Record<SessionToolKey, () => void> = {
    maps: () => setIsMapManagerOpen(true),
    tokens: () => setIsTokenManagerOpen(true),
    creatures: () => setIsCreatureLibraryOpen(true),
    templates: () => setIsTokenTemplateLibraryOpen(true),
    spirit: () => setIsSpiritLayerOpen(true),
    atmosphere: () => setIsAtmospherePanelOpen(true),
    settings: () => setIsSettingsOpen(true),
  };

  // ============================================
  // Session WebSocket listeners
  // All clients (GM + Players) listen so campaign status stays in sync
  // ============================================
  useEffect(() => {
    // Register on the live socket only once it is actually connected. The socket
    // wrapper is a stable singleton whose underlying connection is created
    // asynchronously, so registering before the connection exists would silently
    // no-op. Re-running when `status` flips to 'connected' — including after a
    // reconnect that recreates the socket — (re)registers on the live socket.
    if (!socket || status !== 'connected') return;

    const handleStarted = (data: { sessionId: string; sessionNumber: number; startedAt: string }) => {
      updateCampaignStatus(CampaignStatus.ACTIVE);
      setActiveSession({ id: data.sessionId, sessionNumber: data.sessionNumber, startedAt: data.startedAt });
    };
    const handlePaused = () => {
      updateCampaignStatus(CampaignStatus.PAUSED);
    };
    const handleEnded = () => {
      updateCampaignStatus(CampaignStatus.INACTIVE);
      setActiveSession(null);
    };
    const handleResumed = (data: { sessionId: string; sessionNumber: number; startedAt: string }) => {
      updateCampaignStatus(CampaignStatus.ACTIVE);
      setActiveSession({ id: data.sessionId, sessionNumber: data.sessionNumber, startedAt: data.startedAt });
    };

    socket.onSessionStarted(handleStarted);
    socket.onSessionPaused(handlePaused);
    socket.onSessionEnded(handleEnded);
    socket.onSessionResumed(handleResumed);

    return () => {
      // Through the client, not the raw io instance. The client keeps a registry
      // so listeners survive a reconnect, and `getSocket().off()` only detaches
      // from the current instance — the registry entry would survive and be
      // re-attached on the next reconnect, stacking up four more stale handlers
      // every time this effect re-ran.
      socket.off('session.started', handleStarted);
      socket.off('session.paused', handlePaused);
      socket.off('session.ended', handleEnded);
      socket.off('session.resumed', handleResumed);
    };
  }, [socket, status, updateCampaignStatus, setActiveSession]);

  // Loading state
  if (loading) {
    return (
      <main id="main-content" className="min-h-page flex items-center justify-center bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20">
        <div className="text-center space-y-4">
          <Loader2 className="w-12 h-12 text-brand-ink animate-spin mx-auto" />
          <p className="text-stone-gray">Loading campaign...</p>
        </div>
      </main>
    );
  }

  // Error state
  if (error) {
    return (
      <main id="main-content" className="min-h-page flex items-center justify-center bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20">
        <div className="card-cozy max-w-md text-center space-y-4">
          <h1 className="text-2xl font-bold text-brand-ink">Failed to Load Campaign</h1>
          <p role="alert" className="text-danger-ink font-medium">{error}</p>
          <Button onClick={() => navigate('/dashboard', { replace: true })}>
            <ArrowLeft className="w-4 h-4 inline mr-2" />
            Back to Dashboard
          </Button>
        </div>
      </main>
    );
  }

  // No campaign loaded
  if (!campaign) {
    return (
      <main id="main-content" className="min-h-page flex items-center justify-center bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20">
        <div className="card-cozy max-w-md text-center space-y-4">
          <h1 className="text-2xl font-bold text-brand-ink">Campaign not found</h1>
          <Button onClick={() => navigate('/dashboard', { replace: true })}>
            <ArrowLeft className="w-4 h-4 inline mr-2" />
            Back to Dashboard
          </Button>
        </div>
      </main>
    );
  }

  const info = <CampaignInfo key="info" onLeft={endTable} />;
  const roster = <CampaignRoster key="roster" />;
  // Token Roster: GM only
  const tokenRoster = userRole === 'GM' ? <TokenRoster key="tokens" onEditToken={editToken} /> : null;

  // The map, the session panels and the Party content, each drawn once here
  // and moved into the slots of the arrangement on screen, so a change of
  // arrangement remounts none of them.
  const tableParts: Record<TablePart, ReactNode> = {
    map: (
      // The banner over a map the GM is preparing, and that the map could not
      // be loaded or that sight on it was given up on, then the map below them.
      <div className="flex h-full w-full flex-col">
        <PreparingBanner />
        <MapLoadNotice />
        <SightLimitedNotice />
        <div className="min-h-0 flex-1">
          <Suspense
            fallback={
              <div className="w-full h-full flex items-center justify-center" aria-live="polite" aria-label="Loading map">
                <Loader2 className="w-8 h-8 text-brand-ink animate-spin" aria-hidden="true" />
              </div>
            }
          >
            <MapCanvas
              onEditToken={editToken}
              onShowShortcuts={() => setIsShortcutsOpen(true)}
              onCreateMap={() => { setMapManagerCreates(true); setIsMapManagerOpen(true); }}
            />
          </Suspense>
        </div>
      </div>
    ),
    session: <SessionPanels />,
    // On a phone the sheet opens on the roster, the member's own characters
    // first, with Campaign Info and Leave Campaign at its foot. The parts are
    // keyed, so a change of arrangement moves them and mounts none again.
    party: (
      <div className="space-y-4">
        {compact ? [roster, tokenRoster, info] : [info, roster, tokenRoster]}
      </div>
    ),
  };

  return (
    // The dynamic viewport height: on a phone or a tablet the browser's
    // toolbar comes and goes, and h-screen (100vh) is the height without it,
    // which put the bottom of the page under the toolbar. Its top clears a
    // notch or a home-screen app's status bar (index.css pads the other pages).
    <div data-table-page="" className="h-dvh pt-[env(safe-area-inset-top)] flex flex-col bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20">
      <TableHosts parts={tableParts}>
        {compact ? (
          <CompactTable
            campaign={campaign}
            isOwner={isOwner}
            onOpenTool={(key) => sessionPanelOpeners[key]()}
            onOpenDocuments={() => setIsDocumentsOpen(true)}
            onOpenShortcuts={() => setIsShortcutsOpen(true)}
          />
        ) : (
          <DesktopTable
            campaign={campaign}
            isOwner={isOwner}
            openTools={{
              maps: isMapManagerOpen,
              tokens: isTokenManagerOpen,
              creatures: isCreatureLibraryOpen,
              templates: isTokenTemplateLibraryOpen,
              spirit: isSpiritLayerOpen,
              atmosphere: isAtmospherePanelOpen,
              settings: isSettingsOpen,
            }}
            onOpenTool={(key) => sessionPanelOpeners[key]()}
            onOpenDocuments={() => setIsDocumentsOpen(true)}
            onOpenShortcuts={() => setIsShortcutsOpen(true)}
          />
        )}
      </TableHosts>

      {/* Map Manager slide-over panel (GM only) */}
      {userRole === 'GM' && (
        <MapManager
          isOpen={isMapManagerOpen}
          createOnOpen={mapManagerCreates}
          onClose={() => { setIsMapManagerOpen(false); setMapManagerCreates(false); }}
        />
      )}

      {/* Token Manager slide-over panel (GM only) */}
      {userRole === 'GM' && (
        <TokenManager
          isOpen={isTokenManagerOpen}
          onClose={() => setIsTokenManagerOpen(false)}
          onEditToken={editToken}
        />
      )}

      {/* Spirit Layer Controls slide-over panel (GM only) */}
      {userRole === 'GM' && (
        <SpiritLayerControls
          isOpen={isSpiritLayerOpen}
          onClose={() => setIsSpiritLayerOpen(false)}
        />
      )}

      {/* Atmosphere Panel slide-over (GM only) */}
      {userRole === 'GM' && (
        <AtmospherePanel
          isOpen={isAtmospherePanelOpen}
          onClose={() => setIsAtmospherePanelOpen(false)}
        />
      )}

      {/* Creature Library slide-over (GM only) */}
      {userRole === 'GM' && (
        <CreatureLibrary
          isOpen={isCreatureLibraryOpen}
          onClose={() => setIsCreatureLibraryOpen(false)}
        />
      )}

      {/* Token Template Library slide-over (GM only) */}
      {userRole === 'GM' && (
        <TokenTemplateLibrary
          isOpen={isTokenTemplateLibraryOpen}
          onClose={() => setIsTokenTemplateLibraryOpen(false)}
        />
      )}

      {/* NPC Quick Editor — GM only */}
      {userRole === 'GM' && quickEdit && campaign && (
        <NpcQuickEditor
          token={quickEdit.token}
          campaignId={campaign.id}
          mapId={quickEdit.mapId}
          onClose={() => setQuickEdit(null)}
          onTokenUpdate={(updated, mapId) => {
            // A stat block saves when the editor closes, so its answer often
            // arrives after the GM closed the editor or opened another token.
            // Update the editor only while it still shows this token.
            setQuickEdit((open) => (open?.token.id === updated.id ? { ...open, token: updated } : open));
            useGameStore.getState().replaceToken(updated, mapId);
          }}
        />
      )}

      {/* Campaign Settings slide-over panel — the GM, or the owner, who sees
          only the parts that are theirs (see CampaignSettingsModal). */}
      {canOpenSettings && (
        <CampaignSettingsModal
          isOpen={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
          onDeleted={endTable}
        />
      )}

      {campaign?.id && (
        <CampaignDocumentsModal
          isOpen={isDocumentsOpen}
          onClose={() => setIsDocumentsOpen(false)}
          campaignId={campaign.id}
          isGM={userRole === 'GM'}
        />
      )}

      <ShortcutsPanel open={isShortcutsOpen} onClose={() => setIsShortcutsOpen(false)} role={userRole} />

      {/* Atmosphere Player — mounts for ALL users, manages ambient audio sync */}
      <AtmospherePlayer />

      {/* What the server refuses, shown as a message */}
      <TableRefusals />
    </div>
  );
}

// ============================================
// Campaign Page (with provider wrapper)
// ============================================

export default function CampaignPage() {
  // The page's one question of the screen's width: below it, the compact
  // arrangement, on any device, a narrow desktop window included.
  const compact = useMediaQuery(COMPACT_LAYOUT_QUERY);
  return (
    <CampaignProvider>
      <WebSocketProvider>
        <LayoutProvider compact={compact}>
          <CampaignPageContent />
        </LayoutProvider>
      </WebSocketProvider>
    </CampaignProvider>
  );
}
