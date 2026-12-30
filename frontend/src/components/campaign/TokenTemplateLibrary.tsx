/**
 * TokenTemplateLibrary
 * GM slide-over panel for browsing, creating, editing, and placing saved token templates.
 * Tokens saved here can be reused across maps and copied to other campaigns.
 */

import { tokenPlaceholder } from '@/utils/tokenColours';
import { memo, useState, useEffect, useCallback, useId, useRef, type RefObject } from 'react';
import {
  X,
  Loader2,
  Stamp,
  Plus,
  Pencil,
  Trash2,
  MapPin,
  Copy,
  ChevronDown,
  ChevronRight,
  Upload,
} from 'lucide-react';
import { useCampaign } from '@/contexts/CampaignContext';
import { useGameStore } from '@/stores/gameStore';
import api from '@/services/api';
import { apiErrorMessage, errorSummary } from '@/utils/errors';
import { saidByNotice } from '@/utils/signedOut';
import { STAT_BLOCK_LIMITS } from '@/constants/statBlockLimits';
import { TOKEN_LIMITS } from '@/constants/tokenLimits';
import { newSizeNote, sizeOfNew } from '@/utils/newTokenSize';
import type { TokenTemplate, NpcStatBlock, ListedCampaign } from '@/types';
import { TokenType, AssetType, AssetScope, CampaignRole } from '@/types';
import type { TokenDisplayMode } from '@/types';
import StatBlockEditor from './npc-stat-blocks/StatBlockEditor';
import {
  LIST_REFRESHED, StatBlockReloaded, drawnFields, placedDrawnOn, readAgainAfterUpdate, readListed, statBlockDrawnWith, statBlockListedWith, unsavedStatBlockLines,
} from './npc-stat-blocks/statBlockReload';
import { queryClient } from '@/lib/queryClient';
import { isGameSystemChanged } from '@/utils/staleCharacter';
import { blankStatBlock, statBlockEditing } from './npc-stat-blocks/creatureModel';
import Button from '@/components/ui/Button';
import SearchIcon from '@/components/ui/SearchIcon';
import SlideOver, { SlideOverClose, SlideOverTitle } from '@/components/ui/SlideOver';
import ErrorLine from '@/components/common/ErrorLine';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import WhichOf from '@/components/common/WhichOf';
import LoadFailed from '@/components/common/LoadFailed';
import { refetchGameSystems, useServerConfigQuery } from '@/hooks/queries';
import { getUploadLimit, formatUploadLimit } from '@/utils/uploadLimits';
import { assetNameFrom } from '@/utils/assetName';
import { cn } from '@/utils/cn';
import { BackToList, useLibraryFormStep } from './libraryFormStep';
import SignedOutNotice from '@/components/common/SignedOutNotice';
import { sameData, useCloseWhenSaved, useReportUnsaved, useUnsavedForm } from './libraryFormUnsaved';
import { autoPlacement } from './map/viewCentre';
import { useInstalledSystems } from '@/hooks/useInstalledSystems';
import { useStableHandler } from '@/hooks/useStableHandler';
import { systemEntry } from '@/game-systems/registry';
import { creatureHitPointWords } from '@/game-systems/hitPointWords';
import { useSmallMenu } from '@/hooks/useSmallMenu';
import { namesApart } from '@/utils/namesApart';
import { unlessBusy } from '@/utils/unlessBusy';

// ============================================
// Props
// ============================================

interface TokenTemplateLibraryProps {
  isOpen: boolean;
  onClose: () => void;
}

// ============================================
// Component
// ============================================

export default function TokenTemplateLibrary({ isOpen, onClose }: TokenTemplateLibraryProps) {
  const { campaign, viewedMap } = useCampaign();

  // ── Data state ──
  const [templates, setTemplates] = useState<TokenTemplate[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ── Search ──
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** The search the list was last asked for, so opening is not a change to search for. */
  const searchedFor = useRef('');

  // ── UI state ──
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [placingId, setPlacingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<TokenTemplate | null>(null);
  // The template whose Delete button was clicked, until it is confirmed or cancelled.
  const [templateToDelete, setTemplateToDelete] = useState<TokenTemplate | null>(null);
  const [copyMenuId, setCopyMenuId] = useState<string | null>(null);
  // The template being copied, while the copy is on its way: one at a time.
  const [copyingId, setCopyingId] = useState<string | null>(null);
  // What the last copy did, named for the campaign it went to.
  const [notice, setNotice] = useState<string | null>(null);
  const [gmCampaigns, setGmCampaigns] = useState<ListedCampaign[]>([]);
  const [campaignsFailed, setCampaignsFailed] = useState(false);
  // On a narrow or a low screen the form is a step of its own, in place of the list.
  const {
    asStep: formAsStep,
    listRef,
    listStyle,
    headingRef: formHeadingRef,
    createButtonRef: formCreateButtonRef,
    opened: formOpened,
    closed: formClosed,
  } = useLibraryFormStep(showForm);
  // Every way out of the form but a save asks first once something was typed.
  const { onUnsavedChange, leave, question } = useUnsavedForm('template');

  // Closed with its form up, whichever way, the panel opens again on its list.
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setShowForm(false);
      setEditingTemplate(null);
    }
  }

  // ── Fetch templates ──
  const [notLoaded, setNotLoaded] = useState(false);
  const fetchTemplates = useCallback(async () => {
    if (!campaign) return;
    setIsLoading(true);
    setError(null);
    setNotice(null);
    try {
      const result = await api.listTokenTemplates(campaign.id, {
        search: searchQuery || undefined,
        type: typeFilter || undefined,
        limit: 100,
        offset: 0,
      });
      setTemplates(readListed(result.templates));
      setTotal(result.total);
      setNotLoaded(false);
    } catch {
      setNotLoaded(true);
    } finally {
      setIsLoading(false);
    }
  }, [campaign, searchQuery, typeFilter]);

  // The checksum the list of game systems names the campaign's package by.
  // A new one, an update the page was told of, reads the list again, whose
  // templates the update may have written into.
  useInstalledSystems();
  const campaignEntry = systemEntry(campaign?.gameSystem);
  const packageChecksum = campaignEntry.kind === 'package' ? campaignEntry.checksum : null;

  useEffect(() => {
    if (!isOpen || !campaign) return;
    fetchTemplates();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- fetches on opening, on a type change and on an update of the campaign's package; typing searches through the debounce below
  }, [isOpen, campaign?.id, typeFilter, packageChecksum]);

  // Debounced search, once the text has changed: opening loads the list
  // already, and a second load would clear a message just shown.
  useEffect(() => {
    if (!isOpen || searchQuery === searchedFor.current) return;
    searchedFor.current = searchQuery;
    clearTimeout(searchTimeoutRef.current);
    searchTimeoutRef.current = setTimeout(() => fetchTemplates(), 300);
    return () => clearTimeout(searchTimeoutRef.current);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the search text changes, after a pause in typing
  }, [searchQuery]);

  // Fetch campaigns user is GM of (for copy-to feature)
  const loadCampaigns = useCallback(async () => {
    try {
      const { campaigns } = await api.listCampaigns();
      setGmCampaigns(campaigns.filter((c) => c.userRole === CampaignRole.GM && c.id !== campaign?.id));
      setCampaignsFailed(false);
    } catch (err) {
      console.error('Failed to load the campaigns to copy to:', errorSummary(err));
      setCampaignsFailed(true);
    }
  }, [campaign?.id]);
  useEffect(() => {
    if (isOpen) void loadCampaigns();
  }, [isOpen, loadCampaigns]);

  // ── Place template on map ──
  const handlePlace = useCallback(async (template: TokenTemplate) => {
    if (!campaign || !viewedMap) return;
    setPlacingId(template.id);
    setError(null);

    const size = sizeOfNew(template.size);
    setNotice(null);
    try {
      const tokenPayload = {
        name: template.name,
        imageUrl: template.imageUrl || '',
        ...autoPlacement(viewedMap, { size }),
        size,
        type: template.type || TokenType.OBJECT,
        displayMode: template.displayMode || 'pog',
        disposition: template.disposition || null,
        hp: template.hp || null,
        showHpBar: template.showHpBar || false,
        visible: true,
        controlledBy: null,
        conditions: [],
        notes: template.notes || '',
        initiative: null,
        statBlock: template.statBlock || null,
        sightRadius: template.sightRadius ?? 0,
        ...placedDrawnOn(template),
      };

      const result = await api.addToken(
        campaign.id,
        viewedMap.id,
        tokenPayload
      );
      useGameStore.getState().addToken(result.token, viewedMap.id);
      setNotice(newSizeNote(template.size, 'token'));
    } catch (err) {
      // Placed from a list read before an update of the game system: the list is read again, as the update left it.
      if (await readAgainAfterUpdate(err, template.statBlock?.gameSystem, fetchTemplates)) {
        setNotice(LIST_REFRESHED);
        return;
      }
      setError(apiErrorMessage(err) || 'Failed to place token on map. Try again.');
    } finally {
      setPlacingId(null);
    }
  }, [campaign, viewedMap, fetchTemplates]);

  // ── Delete template ──
  const handleDelete = useCallback(async (id: string) => {
    if (!campaign) return;
    setTemplateToDelete(null);
    setError(null);
    try {
      await api.deleteTokenTemplate(campaign.id, id);
      setTemplates((prev) => prev.filter((t) => t.id !== id));
      setTotal((prev) => prev - 1);
      if (expandedId === id) setExpandedId(null);
    } catch (err) {
      setError(apiErrorMessage(err) || 'Failed to delete template. Try again.');
    }
  }, [campaign, expandedId]);

  // ── Create or edit (null opens an empty form) ──
  // A wide screen folds the row away to make room for the form under the
  // list, and has it open again as the form closes, so its Edit button can
  // take focus back. On a small one the list is out of sight meanwhile, and
  // the row stays open.
  const openForm = (template: TokenTemplate | null, opener: HTMLElement) => {
    const open = () => {
      setEditingTemplate(template);
      setShowForm(true);
      if (!formOpened(opener) && template) setExpandedId(null);
    };
    // The form for the same template stays as it is, so there is nothing to ask.
    if (showForm && editingTemplate?.id === template?.id) open();
    else leave(open);
  };

  const closeForm = useCallback(() => {
    setShowForm(false);
    setEditingTemplate(null);
    if (editingTemplate) setExpandedId(editingTemplate.id);
    formClosed();
  }, [formClosed, editingTemplate]);

  // ── Copy to campaign ──
  const handleCopyToCampaign = useCallback(async (template: TokenTemplate, target: ListedCampaign) => {
    if (!campaign || copyingId) return;
    setCopyingId(template.id);
    setNotice(null);
    setError(null);
    try {
      await api.copyTokenTemplateToCampaign(campaign.id, template.id, target.id);
      setNotice(`Copied "${template.name}" to ${target.name}.`);
    } catch (err) {
      setError(apiErrorMessage(err) || 'Failed to copy template. Try again.');
    } finally {
      setCopyingId(null);
      setCopyMenuId(null);
    }
  }, [campaign, copyingId]);

  // The same functions at each draw, so a row is drawn again only for its own template.
  const toggleRow = useStableHandler((template: TokenTemplate) => setExpandedId(expandedId === template.id ? null : template.id));
  const placeRow = useStableHandler(handlePlace);
  const editRow = useStableHandler(openForm);
  const toggleRowCopyMenu = useStableHandler((template: TokenTemplate) => setCopyMenuId(copyMenuId === template.id ? null : template.id));
  const copyRow = useStableHandler(handleCopyToCampaign);

  const called = namesApart(templates.map((template) => template.name));

  return (
    <>
    <SlideOver
      open={isOpen}
      onClose={() => leave(onClose)}
      side="left"
      backdropClassName="bg-black/40"
      className="max-w-md bg-paper-white shadow-2xl flex flex-col"
    >
      {/* Header */}
      <div className="flex items-center gap-3 px-5 py-4 border-b border-moss-green/20 bg-parchment/60 sticky top-0 z-10">
        <Stamp className="w-5 h-5 text-brand-ink shrink-0" />
        <SlideOverTitle className="flex-1 text-base font-bold text-brand-ink">Token Templates</SlideOverTitle>
        <span className="text-xs text-stone-gray">
          {total} template{total !== 1 ? 's' : ''}
        </span>
        <SlideOverClose className="btn-secondary p-1.5 shrink-0" iconClassName="w-4 h-4" title="Close" />
      </div>

      {/* The list, with its search and filters: out of sight while the form
          is a step of its own, and kept mounted, so the control that opened
          the form is there to take focus back. Hidden by its class, which
          needs no help from the base styles' [hidden] rule against
          `contents`, and by the attribute, for assistive technology */}
      <div hidden={formAsStep} className={formAsStep ? 'hidden' : 'contents'}>
      {/* Search & Filters */}
      <div className="px-4 py-3 border-b border-moss-green/10 space-y-2">
        <div className="relative">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search templates..."
            className="input-cozy w-full pl-8 text-sm"
          />
          <SearchIcon className="left-2.5" />
        </div>

        <div className="flex gap-2 items-center">
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            aria-label="Token type filter"
            className="input-cozy text-xs flex-1"
          >
            <option value="">All Types</option>
            <option value="object">Objects</option>
            <option value="npc">NPCs</option>
            <option value="player">Players</option>
          </select>
          <button
            ref={formCreateButtonRef}
            onClick={(e) => openForm(null, e.currentTarget)}
            className="flex items-center gap-1 text-xs text-brand-ink hover:text-ink transition-colors"
          >
            <Plus className="w-3 h-3" /> New Template
          </button>
        </div>
      </div>

      {/* Error */}
      {error && (
        <ErrorLine className="mx-4 mt-2 text-xs text-danger-ink bg-danger/10 border border-danger/20 rounded-cozy px-3 py-2">
          {error}
        </ErrorLine>
      )}
      {notLoaded && <LoadFailed onRetry={fetchTemplates} className="mx-4 mt-2 text-xs">The token templates could not be loaded.</LoadFailed>}
      {/* It stays in the page, so that a screen reader reads what comes into it. */}
      <div role="status" className="empty:no-room">
        {notice && (
          <div className="mx-4 mt-2 text-xs text-success-ink bg-success/10 border border-success/20 rounded-cozy px-3 py-2">
            {notice}
          </div>
        )}
      </div>

      {/* Template List: keeps room for two rows while the form is under it */}
      <div ref={listRef} data-panel-end="" style={listStyle} className="focus-inside flex-1 overflow-y-auto">
        {isLoading && templates.length === 0 ? (
          <div className="flex items-center justify-center py-12 text-stone-gray">
            <Loader2 className="w-5 h-5 animate-spin mr-2" />
            Loading templates...
          </div>
        ) : templates.length === 0 ? !notLoaded && (
          <div className="text-center py-12 px-6">
            <Stamp className="w-8 h-8 text-brand-ink/30 mx-auto mb-2" />
            <p className="text-sm text-stone-gray">
              {searchQuery ? 'No templates match your search.' : 'No saved token templates yet.'}
            </p>
            <p className="text-xs text-stone-gray mt-1">
              Save tokens from the map or create a new template to get started.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-moss-green/10">
            {templates.map((template, index) => (
              <TemplateRow
                key={template.id}
                template={template}
                called={called[index]}
                isExpanded={expandedId === template.id}
                isPlacing={placingId === template.id}
                showCopyMenu={copyMenuId === template.id}
                gmCampaigns={gmCampaigns}
                campaignsFailed={campaignsFailed}
                onLoadCampaigns={loadCampaigns}
                onToggle={toggleRow}
                onPlace={placeRow}
                onEdit={editRow}
                onDelete={setTemplateToDelete}
                onToggleCopyMenu={toggleRowCopyMenu}
                isCopying={copyingId === template.id}
                onCopyToCampaign={copyRow}
              />
            ))}
          </div>
        )}
      </div>
      </div>{/* the list */}

      {formAsStep && <BackToList onClick={() => leave(closeForm)} />}

      {/* Create / Edit Form: under the list, or in its place on a narrow or a low screen */}
      {showForm && (
        // Keyed so switching straight from one template to another
        // remounts the form — openForm leaves showForm true, so
        // otherwise the previous template's field state carried over and
        // saving wrote it onto the newly selected template.
        <TemplateForm
          key={editingTemplate?.id ?? 'new'}
          campaignId={campaign?.id || ''}
          editingTemplate={editingTemplate}
          asStep={formAsStep}
          headingRef={formHeadingRef}
          onCreated={(t) => {
            setTemplates((prev) => [t, ...prev]);
            setTotal((prev) => prev + 1);
          }}
          onEdited={(t) => setTemplates((prev) => prev.map((x) => x.id === t.id ? t : x))}
          onSaved={closeForm}
          onCancel={() => leave(closeForm)}
          onUnsavedChange={onUnsavedChange}
        />
      )}
    </SlideOver>
    <ConfirmDialog
      isOpen={templateToDelete !== null}
      title="Delete token template"
      message={`Delete the token template "${templateToDelete?.name ?? ''}"? Tokens already placed from it stay on their maps. This cannot be undone.`}
      confirmLabel="Delete"
      variant="danger"
      onConfirm={() => templateToDelete && handleDelete(templateToDelete.id)}
      onCancel={() => setTemplateToDelete(null)}
    />
    {question}
    </>
  );
}

// ============================================
// Template Row
// ============================================

interface TemplateRowProps {
  template: TokenTemplate;
  /** Its name for its controls, told apart from another of the same name. */
  called: string;
  isExpanded: boolean;
  isPlacing: boolean;
  showCopyMenu: boolean;
  /** A copy of this template is on its way. */
  isCopying: boolean;
  gmCampaigns: ListedCampaign[];
  /** The campaigns to copy to could not be loaded. */
  campaignsFailed: boolean;
  onLoadCampaigns: () => Promise<void>;
  onToggle: (template: TokenTemplate) => void;
  onPlace: (template: TokenTemplate) => void;
  /** Called with the Edit button, which takes focus back when the form closes. */
  onEdit: (template: TokenTemplate, opener: HTMLElement) => void;
  onDelete: (template: TokenTemplate) => void;
  onToggleCopyMenu: (template: TokenTemplate) => void;
  onCopyToCampaign: (template: TokenTemplate, target: ListedCampaign) => void;
}

/** Drawn again only when something of its own changes. */
const TemplateRow = memo(function TemplateRow({
  template,
  called,
  isExpanded,
  isPlacing,
  showCopyMenu,
  isCopying,
  gmCampaigns,
  campaignsFailed,
  onLoadCampaigns,
  onToggle,
  onPlace,
  onEdit,
  onDelete,
  onToggleCopyMenu,
  onCopyToCampaign,
}: TemplateRowProps) {
  const { campaign } = useCampaign();
  // Its hit points are called as an installed package calls them, once its definition has come.
  useInstalledSystems();
  const detailsId = useId();
  const copyMenuId = useId();
  const copyMenuRef = useRef<HTMLDivElement>(null);
  const copyButtonRef = useRef<HTMLButtonElement>(null);
  useSmallMenu({ open: showCopyMenu, menuRef: copyMenuRef, openerRef: copyButtonRef, onClose: () => onToggleCopyMenu(template) });
  const typeColors: Record<string, string> = {
    object: 'bg-warning/10 text-warning-ink',
    npc: 'bg-danger/10 text-danger-ink',
    player: 'bg-token-player/10 text-token-player-ink',
  };

  const campaignNames = namesApart(gmCampaigns.map((c) => c.name));

  return (
    <div>
      <button
        type="button"
        onClick={() => onToggle(template)}
        aria-expanded={isExpanded}
        aria-controls={detailsId}
        className="w-full text-left px-4 py-2.5 flex items-center gap-3 hover:bg-moss-green/5 transition-colors"
      >
        {/* Avatar */}
        {template.imageUrl ? (
          <img
            src={api.storedAssetSrc(template.imageUrl, 'tokens')}
            alt={template.name}
            className="w-8 h-8 rounded-full object-cover shrink-0 border border-moss-green/20"
          />
        ) : (
          <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 font-bold text-sm ${tokenPlaceholder(template.type, template.disposition)}`}>
            {template.name.charAt(0).toUpperCase()}
          </div>
        )}

        <div className="flex-1 min-w-0">
          <div className="text-sm font-medium text-ink-black truncate">{template.name}<WhichOf name={template.name} called={called} /></div>
          <div className="text-[10px] text-stone-gray">
            {template.size.width}x{template.size.height}
            {template.notes && <span className="ml-1 truncate">&middot; {template.notes}</span>}
          </div>
        </div>

        <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 ${typeColors[template.type] || typeColors.object}`}>
          {template.type}
        </span>

        {isExpanded ? (
          <ChevronDown className="w-4 h-4 text-stone-gray shrink-0" />
        ) : (
          <ChevronRight className="w-4 h-4 text-stone-gray shrink-0" />
        )}
      </button>

      {isExpanded && (
        <div id={detailsId} className="px-4 pb-3 space-y-2">
          <div className="flex flex-wrap gap-2">
            <button
              onClick={unlessBusy(isPlacing, () => onPlace(template))}
              aria-disabled={isPlacing}
              aria-label={`${isPlacing ? 'Placing...' : 'Place on Map'}: ${called}`}
              className="flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs rounded-cozy bg-moss-green/10 text-brand-ink border border-moss-green/30 hover:bg-moss-green/15 transition-colors font-medium"
            >
              {isPlacing ? <Loader2 className="w-3 h-3 animate-spin" /> : <MapPin className="w-3 h-3" />}
              {isPlacing ? 'Placing...' : 'Place on Map'}
            </button>
            <button
              data-form-opener={template.id}
              onClick={(e) => onEdit(template, e.currentTarget)}
              className="flex items-center gap-1 px-3 py-1.5 text-xs rounded-cozy border border-moss-green/20 text-brand-ink hover:bg-moss-green/10 transition-colors"
              title="Edit template"
              aria-label={`Edit ${called}`}
            >
              <Pencil className="w-3 h-3" /> Edit
            </button>
            <div className="relative">
              <button
                ref={copyButtonRef}
                onClick={() => onToggleCopyMenu(template)}
                aria-expanded={showCopyMenu}
                aria-controls={copyMenuId}
                className="flex items-center gap-1 px-3 py-1.5 text-xs rounded-cozy border border-moss-green/20 text-stone-gray hover:border-moss-green/40 transition-colors"
                title="Copy to another campaign"
                aria-label={`Copy ${called} to another campaign`}
              >
                <Copy className="w-3 h-3" /> Copy
              </button>
              {showCopyMenu && gmCampaigns.length > 0 && (
                <div ref={copyMenuRef} id={copyMenuId} className="focus-inside absolute left-0 top-full mt-1 z-20 bg-paper-white border border-moss-green/20 rounded-cozy shadow-lg py-1 min-w-[180px] max-h-48 overflow-y-auto">
                  <div className="px-2 py-1 text-[9px] text-stone-gray uppercase tracking-wide font-semibold">
                    Copy to campaign
                  </div>
                  {gmCampaigns.map((c, index) => (
                    <button
                      key={c.id}
                      aria-label={campaignNames[index]}
                      onClick={unlessBusy(isCopying, () => onCopyToCampaign(template, c))}
                      aria-disabled={isCopying}
                      className="w-full text-left px-3 py-1.5 text-xs hover:bg-moss-green/5 transition-colors truncate disabled:opacity-50 disabled:cursor-wait"
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              )}
              {showCopyMenu && gmCampaigns.length === 0 && (
                <div ref={copyMenuRef} id={copyMenuId} className="absolute left-0 top-full mt-1 z-20 bg-paper-white border border-moss-green/20 rounded-cozy shadow-lg p-3 min-w-[180px]">
                  {campaignsFailed ? (
                    <LoadFailed onRetry={onLoadCampaigns} className="text-xs">Your campaigns could not be loaded.</LoadFailed>
                  ) : (
                    <p className="text-[10px] text-stone-gray">No other campaigns where you are GM.</p>
                  )}
                </div>
              )}
            </div>
            <button
              onClick={() => onDelete(template)}
              aria-label={`Delete ${called}`}
              className="flex items-center gap-1 px-3 py-1.5 text-xs rounded-cozy border border-danger/20 text-danger-ink hover:bg-danger/10 transition-colors"
            >
              <Trash2 className="w-3 h-3" /> Delete
            </button>
          </div>

          {/* Details: a package creature keeps AC and speed only at values it never shows. */}
          {template.statBlock && statBlockEditing(campaign?.gameSystem, template.statBlock as NpcStatBlock).kind === 'system' && (
            <div className="glass-panel p-2 text-[10px] text-stone-gray space-y-0.5">
              <div>AC {(template.statBlock as NpcStatBlock).ac} &middot; Speed {(template.statBlock as NpcStatBlock).speed}</div>
            </div>
          )}
          {template.hp && (
            <div className="text-[10px] text-stone-gray wrap-anywhere">
              {creatureHitPointWords(campaign?.gameSystem).short}: {template.hp.current}/{template.hp.max}{template.hp.temp > 0 && ` (+${template.hp.temp} temp)`}
            </div>
          )}
        </div>
      )}
    </div>
  );
});

// ============================================
// Template Form — Create & Edit
// ============================================

/** The most hit points a token can have, as the server allows. */
const MAX_TEMPLATE_HP = 99999;

/** A side of the token as typed, brought inside the limits; the least for no number. */
function sideFrom(typed: string): number {
  return Math.max(TOKEN_LIMITS.minSideCells, Math.min(TOKEN_LIMITS.maxSideCells, parseInt(typed, 10) || TOKEN_LIMITS.minSideCells));
}

/**
 * The Max HP box as a number: null when it is empty, meaning no hit points,
 * and undefined when it holds something that is not a valid maximum.
 */
function readTemplateHpMax(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < 1 || value > MAX_TEMPLATE_HP) return undefined;
  return value;
}

/**
 * The fields of an edited template that differ from what is stored, so an
 * update sends only what the GM changed and leaves the rest as it is: a
 * template's current hit points, a stat block on a template that is not an
 * NPC, and anything the form does not show.
 */
function changedTemplateFields(
  original: TokenTemplate,
  form: Partial<TokenTemplate>,
  hpMax: number | null
): Partial<TokenTemplate> {
  const changes: Partial<TokenTemplate> = {};
  if (form.name !== original.name) changes.name = form.name;
  if ((form.imageUrl ?? null) !== (original.imageUrl ?? null)) changes.imageUrl = form.imageUrl;
  if (form.type !== original.type) changes.type = form.type;
  if ((form.disposition ?? null) !== (original.disposition ?? null)) changes.disposition = form.disposition;
  if (form.displayMode !== original.displayMode) changes.displayMode = form.displayMode;
  if (form.size?.width !== original.size?.width || form.size?.height !== original.size?.height) {
    changes.size = form.size;
  }
  if ((form.notes ?? null) !== (original.notes ?? null)) changes.notes = form.notes;
  if (form.showHpBar !== original.showHpBar) changes.showHpBar = form.showHpBar;

  // A new maximum keeps the template's damage and temporary hit points: full
  // stays full, and anything less is kept, capped at the new maximum.
  const stored = original.hp ?? null;
  if (hpMax !== (stored?.max ?? null)) {
    if (hpMax === null) {
      changes.hp = null;
    } else if (stored) {
      const full = stored.current >= stored.max;
      changes.hp = { current: full ? hpMax : Math.min(stored.current, hpMax), max: hpMax, temp: stored.temp ?? 0 };
    } else {
      changes.hp = { current: hpMax, max: hpMax, temp: 0 };
    }
  }

  // The stat block editor is offered for NPCs only. One kept on another kind
  // of template is left alone; turning an NPC into something else clears it,
  // as the form always has.
  if (form.type === TokenType.NPC) {
    if (form.statBlock !== original.statBlock) changes.statBlock = form.statBlock;
  } else if (original.type === TokenType.NPC && original.statBlock) {
    changes.statBlock = null;
  }

  return changes;
}

interface TemplateFormProps {
  campaignId: string;
  editingTemplate: TokenTemplate | null;
  /** The form is a step of its own, in the list's place: it fills the panel. */
  asStep: boolean;
  /** For the heading, which takes focus as the step opens. */
  headingRef: RefObject<HTMLHeadingElement | null>;
  onCreated: (t: TokenTemplate) => void;
  onEdited: (t: TokenTemplate) => void;
  /** Closes the form once its save has answered. */
  onSaved: () => void;
  onCancel: () => void;
  /** Told whether the form holds anything a save has not sent (libraryFormUnsaved.tsx). */
  onUnsavedChange: (unsaved: boolean) => void;
}

function TemplateForm({ campaignId, editingTemplate, asStep, headingRef, onCreated, onEdited, onSaved, onCancel, onUnsavedChange }: TemplateFormProps) {
  const closeWhenSaved = useCloseWhenSaved(onSaved);
  const isEdit = !!editingTemplate;
  const { data: serverConfig } = useServerConfigQuery();
  // The stat block editor interprets a template differently per game system,
  // so this form needs the campaign's system as well as its id.
  const { campaign } = useCampaign();
  // Each label names its control by an id made from this.
  const fieldId = useId();

  const [name, setName] = useState(editingTemplate?.name ?? '');
  const [type, setType] = useState<string>(editingTemplate?.type ?? 'object');
  const [disposition, setDisposition] = useState<string>(editingTemplate?.disposition ?? '');
  const [displayMode, setDisplayMode] = useState<TokenDisplayMode>(editingTemplate?.displayMode ?? 'pog');
  const [width, setWidth] = useState(editingTemplate?.size?.width ?? 1);
  const [height, setHeight] = useState(editingTemplate?.size?.height ?? 1);
  const [notes, setNotes] = useState(editingTemplate?.notes ?? '');
  const [imageUrl, setImageUrl] = useState(editingTemplate?.imageUrl ?? '');
  const [showHpBar, setShowHpBar] = useState(editingTemplate?.showHpBar ?? false);
  // The template's hit points, as typed. Separate from Show HP Bar, which only
  // decides whether players see the bar: a goblin with its bar hidden still
  // has hit points. Empty means the template has none.
  const [hpMaxText, setHpMaxText] = useState(
    editingTemplate?.hp?.max !== undefined ? String(editingTemplate.hp.max) : ''
  );
  const [statBlock, setStatBlock] = useState<NpcStatBlock | null>(
    (editingTemplate?.statBlock as NpcStatBlock | null) ?? null
  );
  // What the template's hit points are called on this campaign's table.
  const hpWords = creatureHitPointWords(campaign?.gameSystem);
  // The stat block as the form took it, and the definition of its package it was drawn with, which a save names
  // (statBlockReload.tsx); once the form has read the stat block again, the version the list then names.
  const [openedBlock, setOpenedBlock] = useState<NpcStatBlock | null>((editingTemplate?.statBlock as NpcStatBlock | null) ?? null);
  const [drawnWith, setDrawnWith] = useState<string | undefined>(() => statBlockDrawnWith(editingTemplate?.statBlock as NpcStatBlock | null));
  // What the GM had changed when a save was refused for an update of the game system, to copy back;
  // and how many times the stat block was read again, which opens the editor afresh, nothing typed left in a box.
  const [reloadedLines, setReloadedLines] = useState<string[] | null>(null);
  const [reloads, setReloads] = useState(0);
  const [showStatBlock, setShowStatBlock] = useState(false);
  // Opening Stat Block on a template with none starts a blank one, which is
  // nothing typed. The lines a refused save lists to copy back are unsaved too.
  const signedOut = useReportUnsaved(
    [name, type, disposition, displayMode, width, height, notes, imageUrl, showHpBar, hpMaxText],
    reloadedLines !== null
      || (!sameData(statBlock, openedBlock) && !(openedBlock === null && sameData(statBlock, blankStatBlock(campaign?.gameSystem)))),
    onUnsavedChange,
  );

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const tokenLimit = getUploadLimit(serverConfig, AssetType.TOKEN);
    if (file.size > tokenLimit) { setFormError(`Image must be under ${formatUploadLimit(tokenLimit)}`); return; }

    setIsUploading(true);
    setFormError(null);
    try {
      // Fields before the file so the server can name the type if it rejects an
      // oversize upload mid-stream.
      const formData = new FormData();
      formData.append('type', AssetType.TOKEN);
      formData.append('scope', AssetScope.CAMPAIGN);
      formData.append('campaignId', campaignId);
      formData.append('name', assetNameFrom(file.name.replace(/\.[^.]+$/, '')));
      formData.append('file', file);
      const { asset } = await api.uploadAsset(formData);
      setImageUrl(asset.id);
    } catch (err) {
      if (saidByNotice(err)) return;
      setFormError(apiErrorMessage(err) || 'Failed to upload image. Try again.');
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleSubmit = async () => {
    if (!name.trim()) { setFormError('Name is required'); return; }
    const hpMax = readTemplateHpMax(hpMaxText);
    if (hpMax === undefined) {
      setFormError(`Max ${hpWords.short} must be a whole number from 1 to ${MAX_TEMPLATE_HP.toLocaleString()}, or empty for no ${hpWords.text}`);
      return;
    }
    setIsSubmitting(true);
    setFormError(null);

    const payload: Partial<TokenTemplate> = {
      name: name.trim(),
      imageUrl: imageUrl || null,
      type: type as TokenTemplate['type'],
      disposition: disposition ? (disposition as TokenTemplate['disposition']) : null,
      displayMode: displayMode as TokenTemplate['displayMode'],
      size: { width, height },
      notes: notes || null,
      hp: hpMax === null ? null : { current: hpMax, max: hpMax, temp: 0 },
      showHpBar,
      statBlock: type === 'npc' ? statBlock : null,
    };

    try {
      if (isEdit && editingTemplate) {
        const changes = changedTemplateFields(editingTemplate, payload, hpMax);
        // Nothing to send, and the server refuses an empty update.
        if (Object.keys(changes).length === 0) {
          closeWhenSaved();
          return;
        }
        const updated = await api.updateTokenTemplate(campaignId, editingTemplate.id, changes, changes.statBlock !== undefined ? drawnFields(openedBlock, drawnWith) : {});
        onEdited(updated);
      } else {
        const created = await api.createTokenTemplate(campaignId, payload);
        onCreated(created);
      }
      closeWhenSaved();
    } catch (err) {
      if (isEdit && editingTemplate && isGameSystemChanged(err)) {
        // Drawn on a version an update has replaced: the stat block is read again as stored now, and what was changed is listed.
        setReloadedLines(unsavedStatBlockLines(openedBlock, statBlock));
        try {
          // The list first: the stat block read after it was brought to the version it names, which the next save names.
          await refetchGameSystems(queryClient, statBlock?.gameSystem ?? null);
          const fresh = await api.getTokenTemplate(campaignId, editingTemplate.id);
          const stored = (fresh.statBlock as NpcStatBlock | null | undefined) ?? null;
          setStatBlock(stored);
          setOpenedBlock(stored);
          setDrawnWith(statBlockListedWith(stored));
          setReloads((count) => count + 1);
        } catch (readErr) {
          setFormError(apiErrorMessage(readErr) || 'Failed to read the template. Try again.');
        }
        return;
      }
      if (saidByNotice(err)) return;
      setFormError(apiErrorMessage(err) || (isEdit ? 'Failed to update template. Try again.' : 'Failed to create template. Try again.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      data-panel-end=""
      className={cn(
        'bg-parchment/40 p-4 space-y-3 overflow-y-auto',
        asStep ? 'flex-1 min-h-0' : 'border-t border-moss-green/20 max-h-[60vh]'
      )}
    >
      <div className="flex items-center justify-between">
        <h3 ref={headingRef} tabIndex={-1} className="text-xs font-semibold text-brand-ink uppercase tracking-wide">
          {isEdit ? 'Edit Template' : 'New Token Template'}
        </h3>
        {/* As a step, Back to the list above the form does this. */}
        {!asStep && (
          <button onClick={onCancel} aria-label="Close form" className="text-stone-gray hover:text-ink p-0.5">
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {signedOut && <SignedOutNotice className="mb-0" then="then come back and save it." />}
      {formError && (
        <ErrorLine className="text-xs text-danger-ink bg-danger/10 rounded-sm px-2 py-1">{formError}</ErrorLine>
      )}

      {/* Name */}
      <div>
        <label htmlFor={`${fieldId}-name`} className="text-[10px] text-stone-gray block mb-0.5">Name *</label>
        <input id={`${fieldId}-name`} type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Treasure Chest" maxLength={STAT_BLOCK_LIMITS.maxNameLength} className="input-cozy w-full text-sm" />
      </div>

      {/* Image */}
      <div>
        <span id={`${fieldId}-image`} className="text-[10px] text-stone-gray block mb-0.5">Image</span>
        <div role="group" aria-labelledby={`${fieldId}-image`} className="flex items-center gap-2">
          {imageUrl ? (
            <img
              src={api.storedAssetSrc(imageUrl, 'tokens')}
              alt="Token" className="w-10 h-10 rounded-full object-cover border border-moss-green/20"
            />
          ) : (
            <div className="w-10 h-10 rounded-full bg-stone-gray/10 flex items-center justify-center border border-dashed border-stone-gray/30">
              <Upload className="w-4 h-4 text-stone-gray/40" />
            </div>
          )}
          <input ref={fileInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={handleImageUpload} className="hidden" />
          <button type="button" onClick={unlessBusy(isUploading, () => fileInputRef.current?.click())} aria-disabled={isUploading} className="text-[10px] text-brand-ink hover:text-ink flex items-center gap-1">
            {isUploading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Upload className="w-3 h-3" />}
            {imageUrl ? 'Change' : 'Upload'}
          </button>
          {imageUrl && <button type="button" onClick={() => setImageUrl('')} className="text-[10px] text-danger-ink hover:text-danger-ink">Remove</button>}
        </div>
      </div>

      {/* Type & Display Mode */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label htmlFor={`${fieldId}-type`} className="text-[10px] text-stone-gray block mb-0.5">Token Type</label>
          <select id={`${fieldId}-type`} value={type} onChange={(e) => setType(e.target.value)} className="input-cozy w-full text-xs">
            <option value="object">Object</option>
            <option value="npc">NPC</option>
            <option value="player">Player</option>
          </select>
        </div>
        <div>
          <label htmlFor={`${fieldId}-display-mode`} className="text-[10px] text-stone-gray block mb-0.5">Display Mode</label>
          <select id={`${fieldId}-display-mode`} value={displayMode} onChange={(e) => setDisplayMode(e.target.value as TokenDisplayMode)} className="input-cozy w-full text-xs">
            <option value="pog">Pog (circular)</option>
            <option value="top-down">Top-Down</option>
            <option value="full-art">Full Art</option>
          </select>
        </div>
      </div>

      {/* Size & Disposition */}
      <div className="grid grid-cols-3 gap-2">
        <div>
          <label htmlFor={`${fieldId}-width`} className="text-[10px] text-stone-gray block mb-0.5">Width</label>
          <input id={`${fieldId}-width`} type="number" value={width} onChange={(e) => setWidth(sideFrom(e.target.value))} min={TOKEN_LIMITS.minSideCells} max={TOKEN_LIMITS.maxSideCells} className="input-cozy input-cozy-number w-full text-xs text-center" />
        </div>
        <div>
          <label htmlFor={`${fieldId}-height`} className="text-[10px] text-stone-gray block mb-0.5">Height</label>
          <input id={`${fieldId}-height`} type="number" value={height} onChange={(e) => setHeight(sideFrom(e.target.value))} min={TOKEN_LIMITS.minSideCells} max={TOKEN_LIMITS.maxSideCells} className="input-cozy input-cozy-number w-full text-xs text-center" />
        </div>
        <div>
          <label htmlFor={`${fieldId}-disposition`} className="text-[10px] text-stone-gray block mb-0.5">Disposition</label>
          <select id={`${fieldId}-disposition`} value={disposition} onChange={(e) => setDisposition(e.target.value)} className="input-cozy w-full text-xs">
            <option value="">None</option>
            <option value="friendly">Friendly</option>
            <option value="neutral">Neutral</option>
            <option value="hostile">Hostile</option>
          </select>
        </div>
      </div>

      {/* Hit points, and whether players see them */}
      <div className="flex items-center gap-2">
        <label htmlFor="template-hp-max" className="min-w-0 text-[10px] text-stone-gray wrap-anywhere">Max {hpWords.short}</label>
        <input
          id="template-hp-max"
          type="number"
          inputMode="numeric"
          value={hpMaxText}
          onChange={(e) => setHpMaxText(e.target.value)}
          min={1}
          max={MAX_TEMPLATE_HP}
          className="input-cozy input-cozy-number w-16 text-xs text-center"
          placeholder="None"
        />
        <input
          type="checkbox"
          id="template-hp"
          checked={showHpBar}
          onChange={(e) => {
            setShowHpBar(e.target.checked);
            // A bar needs hit points to show; start from 10 as the form always has.
            if (e.target.checked && hpMaxText.trim() === '') setHpMaxText('10');
          }}
          className="rounded-sm border-moss-green/30 ml-2"
        />
        <label htmlFor="template-hp" className="min-w-0 text-[10px] text-stone-gray wrap-anywhere">Show {hpWords.short} Bar</label>
      </div>

      {/* Stat Block (NPC only) */}
      {type === 'npc' && (
        <div className="border-t border-moss-green/10 pt-2">
          <button
            type="button"
            onClick={() => {
              if (!statBlock) setStatBlock(blankStatBlock(campaign?.gameSystem));
              setShowStatBlock((prev) => !prev);
            }}
            aria-expanded={showStatBlock}
            aria-controls={`${fieldId}-stat-block`}
            className="flex items-center gap-1 w-full text-left py-1 text-[10px] font-semibold text-brand-ink uppercase tracking-wide hover:text-ink transition-colors"
          >
            {showStatBlock ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            Stat Block
            {!statBlock && <span className="ml-1 text-stone-gray normal-case font-normal">(none)</span>}
          </button>
          <StatBlockReloaded lines={reloadedLines} onDismiss={() => setReloadedLines(null)} />
          {showStatBlock && statBlock && (
            // Named, since a package's stat block has a Notes box and the template has one too.
            <div id={`${fieldId}-stat-block`} role="group" aria-label="Stat Block" className="pl-1 pt-1">
              <StatBlockEditor
                key={reloads}
                statBlock={statBlock}
                onChange={setStatBlock}
                gameSystem={campaign?.gameSystem ?? null}
              />
              <button
                type="button"
                onClick={() => { setStatBlock(null); setShowStatBlock(false); }}
                className="mt-2 text-[10px] text-danger-ink hover:text-danger-ink flex items-center gap-1"
              >
                <Trash2 className="w-3 h-3" /> Clear stat block
              </button>
            </div>
          )}
        </div>
      )}

      {/* Notes */}
      <div>
        <label htmlFor={`${fieldId}-notes`} className="text-[10px] text-stone-gray block mb-0.5">Notes</label>
        <textarea id={`${fieldId}-notes`} value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} className="input-cozy w-full text-xs resize-y" placeholder="Optional description or notes" maxLength={STAT_BLOCK_LIMITS.maxNotesLength} />
      </div>

      {/* Submit */}
      <div className="flex gap-2 pt-1">
        <Button onClick={handleSubmit} busy={isSubmitting} disabled={!name.trim()} className="flex-1 text-xs py-2">
          {isSubmitting ? (
            <><Loader2 className="w-3 h-3 animate-spin inline mr-1" />{isEdit ? 'Saving...' : 'Creating...'}</>
          ) : (
            isEdit ? 'Save Changes' : 'Create Template'
          )}
        </Button>
        <Button onClick={onCancel} variant="secondary" className="text-xs py-2 px-4">Cancel</Button>
      </div>
    </div>
  );
}
