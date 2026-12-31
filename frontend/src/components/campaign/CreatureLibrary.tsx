// This file holds material under the ORC License, beside CozyVTT's own code under the AGPL-3.0.
// See GAME_CONTENT_NOTICES.md for the notice and credits.

/**
 * CreatureLibrary
 * GM slide-over panel for browsing, searching, and placing creatures from the library.
 * Supports SRD creatures (global, read-only) and campaign-specific custom creatures.
 * Creatures are placed on the map via a "Place on Map" button that creates a token
 * with the creature's stats copied into the token's statBlock field.
 */

import { useFocusFirstLoaded } from '@/hooks/useFocusFirstLoaded';
import { DISPOSITION_PICKED, tokenPlaceholder } from '@/utils/tokenColours';
import { memo, useState, useEffect, useEffectEvent, useCallback, useId, useRef, type MouseEvent, type RefObject } from 'react';
import {
  X,
  Loader2,
  BookOpen,
  Skull,
  Plus,
  Copy,
  ChevronDown,
  ChevronRight,
  MapPin,
  Star,
  Pencil,
  Trash2,
} from 'lucide-react';
import { useCampaign } from '@/contexts/CampaignContext';
import { useGameStore } from '@/stores/gameStore';
import api from '@/services/api';
import { apiErrorMessage } from '@/utils/errors';
import { saidByNotice } from '@/utils/signedOut';
import { STAT_BLOCK_LIMITS, statBlockNumberBounds } from '@/constants/statBlockLimits';
import type { CreatureTemplate, NpcStatBlock, Size, TokenDisplayMode } from '@/types';
import { TokenType, AssetType, TokenDisposition } from '@/types';
import {
  StatBlockViewer,
  buildCreatureStatBlock,
  ProficiencyEditor,
  FantasyD20ProficiencyEditor,
} from './npc-stat-blocks';
import { changeAbilitiesOrRating } from './npc-stat-blocks/statBlockProficiency';
import { FANTASY_D20_ATTRIBUTE_LABELS, readAttributeModifiers } from './npc-stat-blocks/fantasyD20StatBlock';
import PrintedSkillsEditor from './npc-stat-blocks/PrintedSkillsEditor';
import { blankStatBlock, creatureModel, scoreLabel, statBlockEditing, withGameSystem } from './npc-stat-blocks/creatureModel';
import PackageStatBlockEditor from './npc-stat-blocks/PackageStatBlockEditor';
import {
  LIST_REFRESHED, StatBlockReloaded, drawnFields, placedDrawnOn, readAgainAfterUpdate, readListed, redrawnStatBlock, statBlockDrawnWith, statBlockListedWith, unsavedStatBlockLines,
} from './npc-stat-blocks/statBlockReload';
import { holdDefinition } from '@/game-systems/installedSystems';
import { queryClient } from '@/lib/queryClient';
import { refetchGameSystems } from '@/hooks/queries';
import { isGameSystemChanged } from '@/utils/staleCharacter';
import StatBlockNotHeld from './npc-stat-blocks/StatBlockNotHeld';
import { useInstalledSystems } from '@/hooks/useInstalledSystems';
import { useStableHandler } from '@/hooks/useStableHandler';
import NumberField from '@/components/ui/NumberField';
import SearchIcon from '@/components/ui/SearchIcon';
import { SCORE_BOX_CLASS } from './npc-stat-blocks/scoreBox';
import { ABILITY_KEYS, CHALLENGE_RATINGS, type AbilityKey } from '@/utils/rules/fifthEdition';
import { isGameSystem, playedGameSystem } from '@/constants/game-systems';
import { SRD_CREATURES_SYSTEM, systemEntry } from '@/game-systems/registry';
import Button from '@/components/ui/Button';
import SlideOver, { SlideOverClose, SlideOverTitle } from '@/components/ui/SlideOver';
import ErrorLine from '@/components/common/ErrorLine';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import WhichOf from '@/components/common/WhichOf';
import LoadFailed from '@/components/common/LoadFailed';
import NoticeText from '@/components/common/NoticeText';
import { SRD_ATTRIBUTION, SRD_MODIFIED } from '@/constants/gameContentNotices';
import AssetPicker from '@/components/assets/AssetPicker';
import { extractAssetId } from '@/utils/assetUrl';
import { cn } from '@/utils/cn';
import { sizeInCells } from '@/utils/tokenCentre';
import { newSizeNote, sizeOfNew } from '@/utils/newTokenSize';
import { BackToList, useLibraryFormStep } from './libraryFormStep';
import SignedOutNotice from '@/components/common/SignedOutNotice';
import { sameData, useCloseWhenSaved, useReportUnsaved, useUnsavedForm } from './libraryFormUnsaved';
import TokenDisplayModeField from './TokenDisplayModeField';
import TokenSizeField from './TokenSizeField';
import { autoPlacement } from './map/viewCentre';
import { CHOICE } from '@/components/common/choice';
import { namesApart, namesApartAcross } from '@/utils/namesApart';
import { unlessBusy } from '@/utils/unlessBusy';

// ============================================
// Constants
// ============================================

// Challenge ratings come from the shared rules module so the filter dropdown
// and the creature form cannot drift apart — and so a CR the form offers is
// always one the proficiency-bonus table recognises.
const CR_OPTIONS = CHALLENGE_RATINGS;

/** What opening Filters adds to the panel, in pixels: its two rows and the gaps above them. */
const OPEN_FILTERS_HEIGHT = 84;

const SOURCE_FILTERS = [
  { value: '', label: 'All Sources' },
  { value: 'srd', label: 'SRD 5.1' },
  { value: 'custom', label: 'Custom / Homebrew' },
];

/** The game system the SRD import seeds, whatever the campaign's. */
const SRD_SYSTEM_LABEL = SRD_CREATURES_SYSTEM.shortLabel;

/**
 * The sentence the SRD 5.1's licence, CC BY 4.0, asks for wherever its
 * material is shown, and the line saying CozyVTT changed it: beside the
 * import, and at the foot of the library whenever it may list an SRD
 * creature. GAME_CONTENT_NOTICES.md has the full notices, and About CozyVTT
 * shows every system's credits.
 */
function SrdCredit({ className = '' }: { className?: string }) {
  return (
    <div className={`space-y-1 ${className}`}>
      <NoticeText text={SRD_ATTRIBUTION} className="text-xs text-ink-muted" />
      <NoticeText text={SRD_MODIFIED} className="text-xs text-ink-muted" />
    </div>
  );
}

// ============================================
// Props
// ============================================

interface CreatureLibraryProps {
  isOpen: boolean;
  onClose: () => void;
}

// ============================================
// Component
// ============================================

export default function CreatureLibrary({ isOpen, onClose }: CreatureLibraryProps) {
  const { campaign, viewedMap } = useCampaign();
  // Drawn again when the installed packages arrive, so a package campaign's
  // filter is offered once the page holds its package.
  useInstalledSystems();
  // The system the list may be limited to: a built-in system, or the
  // installed package the campaign is on once the page holds it. A campaign
  // stored with a system CozyVTT no longer supports has none to match.
  const campaignSystem = playedGameSystem(campaign?.gameSystem);
  const campaignSystemLabel = systemEntry(campaignSystem).shortLabel;
  // The checksum the list of game systems names the campaign's package by.
  // A new one, an update the page was told of, reads the list again, whose
  // creatures the update may have written into.
  const campaignEntry = systemEntry(campaignSystem);
  const packageChecksum = campaignEntry.kind === 'package' ? campaignEntry.checksum : null;
  // The stat block screens are handed the campaign's own system, and play a
  // package as none until the page holds its creatures.
  const creatureSystem = campaign?.gameSystem ?? null;


  // ── Search & filter state ──
  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [crFilter, setCrFilter] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  /**
   * Whether to limit the library to this campaign's game system.
   *
   * Defaults to doing so: a Horror d100 table has no use for the 5E SRD's
   * 322 monsters in its browse list. It stays a toggle rather than a hard rule
   * because only 5E ships SRD content, so a GM running anything else may
   * legitimately want to borrow a stat block as a starting point.
   */
  const [matchGameSystem, setMatchGameSystem] = useState(true);
  // Challenge Rating is a 5E idea: only the stat blocks a rating drives (5E's,
  // and those of a campaign with no system) have one to set. While the list
  // is limited to a campaign's own system whose creatures carry none (Fantasy
  // d20's level, Horror d100's, an installed game system's own stat block),
  // the filter is not offered; it is once the list holds every system's
  // creatures, 5E ones among them. A rating chosen before the filter went
  // away is not sent.
  const offersCr = creatureModel(campaignSystem) === 'derived' || !matchGameSystem;

  // ── Data state ──
  const [creatures, setCreatures] = useState<CreatureTemplate[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const LIMIT = 30;

  // ── UI state ──
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [placingId, setPlacingId] = useState<string | null>(null);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [editingCreature, setEditingCreature] = useState<CreatureTemplate | null>(null);
  // The creature whose Delete button was clicked, until it is confirmed or cancelled.
  const [creatureToDelete, setCreatureToDelete] = useState<CreatureTemplate | null>(null);
  // On a narrow or a low screen the form is a step of its own, in place of
  // the list. Filters can be opened with the form under the list, so its
  // room is kept for it.
  const {
    asStep: formAsStep,
    listRef,
    listStyle,
    headingRef: formHeadingRef,
    createButtonRef: formCreateButtonRef,
    opened: formOpened,
    closed: formClosed,
  } = useLibraryFormStep(showCreateForm, showFilters ? 0 : OPEN_FILTERS_HEIGHT);
  // Every way out of the form but a save asks first once something was typed.
  const { onUnsavedChange, leave, question } = useUnsavedForm('creature');

  // Closed with its form up, whichever way, the panel opens again on its list.
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setShowCreateForm(false);
      setEditingCreature(null);
    }
  }

  // ── Favorites state ──
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(new Set());
  const [favoriteCreatures, setFavoriteCreatures] = useState<CreatureTemplate[]>([]);
  const [showFavorites, setShowFavorites] = useState(true);
  // What Filters and Favorites open, named for a screen reader.
  const filtersId = useId();
  const favoritesId = useId();
  const [isLoadingFavorites, setIsLoadingFavorites] = useState(false);

  // ── SRD seed state ──
  const [srdCount, setSrdCount] = useState<number | null>(null);
  // Only an administrator may import the SRD creatures; the server says who.
  const [canSeed, setCanSeed] = useState(false);
  const [isSeeding, setIsSeeding] = useState(false);
  const [seedResult, setSeedResult] = useState<string | null>(null);
  // Kept apart from `error`, which every list load clears, so a failed
  // import's reason stays up when the list loads again.
  const [seedError, setSeedError] = useState<string | null>(null);
  // Said once the list was read again after a place refused for an update of the game system; the next place clears it.
  const [placeNotice, setPlaceNotice] = useState<string | null>(null);

  const searchTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The search the list last loaded with. Opening the library loads the list
  // (the effect below); the search box's wait reloads it only for a search
  // that differs, where it used to fire on opening too and load it twice.
  const searchedFor = useRef(searchQuery);

  // ── Fetch creatures ──
  const [notLoaded, setNotLoaded] = useState(false);
  const fetchCreatures = useCallback(async (resetOffset = false) => {
    if (!campaign) return;
    setIsLoading(true);
    setError(null);

    const newOffset = resetOffset ? 0 : offset;
    if (resetOffset) setOffset(0);

    try {
      const result = await api.listCreatures(campaign.id, {
        search: searchQuery || undefined,
        source: sourceFilter || undefined,
        cr: offersCr ? crFilter || undefined : undefined,
        // A campaign with no system set has nothing to match against, so it
        // always sees everything.
        gameSystem: matchGameSystem ? (campaignSystem ?? undefined) : undefined,
        limit: LIMIT,
        offset: newOffset,
      });
      const read = readListed(result.creatures);
      if (resetOffset) {
        setCreatures(read);
      } else {
        setCreatures((prev) => newOffset === 0 ? read : [...prev, ...read]);
      }
      setTotal(result.total);
      setNotLoaded(false);
    } catch {
      setNotLoaded(true);
    } finally {
      setIsLoading(false);
    }
  }, [campaign, campaignSystem, searchQuery, sourceFilter, crFilter, offersCr, matchGameSystem, offset]);

  // What stands around the list: whether the SRD creatures are imported, and
  // the favourites.
  const [extrasFailed, setExtrasFailed] = useState<string | null>(null);
  const loadExtras = async () => {
    if (!campaign) return;
    setIsLoadingFavorites(true);
    const [seeds, favorites] = await Promise.allSettled([api.getSeedStatus(campaign.id), api.listCreatureFavorites(campaign.id)]);
    setIsLoadingFavorites(false);
    if (seeds.status === 'fulfilled') {
      setSrdCount(seeds.value.srdCount);
      setCanSeed(seeds.value.canSeed === true);
    }
    if (favorites.status === 'fulfilled') {
      setFavoriteIds(new Set(favorites.value.favoriteIds));
      setFavoriteCreatures(readListed(favorites.value.creatures));
    }
    setExtrasFailed(favorites.status === 'rejected'
      ? 'Your favorites could not be loaded.'
      : seeds.status === 'rejected' ? 'Whether the SRD creatures are imported could not be read.' : null);
  };

  // Fetch on open and when filters change
  useEffect(() => {
    if (!isOpen || !campaign) return;
    searchedFor.current = searchQuery;
    fetchCreatures(true);
    void loadExtras();
    // matchGameSystem belongs here with the other filters: without it, toggling
    // between this campaign's system and all systems changed the dropdown but
    // never refetched the list. campaignSystem too: a package campaign's
    // system is known once the page holds the package. packageChecksum: an
    // update of that package.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- fetches on opening and on a filter change; typing searches through the debounce below
  }, [isOpen, campaign?.id, sourceFilter, crFilter, offersCr, matchGameSystem, campaignSystem, packageChecksum]);

  // Debounced search
  useEffect(() => {
    if (!isOpen || searchQuery === searchedFor.current) return;
    clearTimeout(searchTimeoutRef.current);
    searchTimeoutRef.current = setTimeout(() => {
      searchedFor.current = searchQuery;
      fetchCreatures(true);
    }, 300);
    return () => clearTimeout(searchTimeoutRef.current);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the search text changes, after a pause in typing
  }, [searchQuery]);

  // ── Seed SRD creatures ──
  const handleSeedSrd = useCallback(async () => {
    if (!campaign || isSeeding) return;
    setIsSeeding(true);
    setSeedResult(null);
    setSeedError(null);

    try {
      const result = await api.seedSrdCreatures(campaign.id);
      const updatedNote = result.updated ? `, ${result.updated} updated with hit points` : '';
      setSeedResult(
        `Imported ${result.created} SRD creatures${updatedNote} (${result.skipped} already there).`
      );
      setSrdCount((result.alreadyExisted || 0) + result.created);
      // Refresh the list
      fetchCreatures(true);
    } catch (err) {
      setSeedError(apiErrorMessage(err) || 'The SRD creatures could not be imported. Check that the server can reach api.open5e.com.');
    } finally {
      setIsSeeding(false);
    }
  }, [campaign, isSeeding, fetchCreatures]);

  // ── Place creature on map ──
  const handlePlace = useCallback(async (creature: CreatureTemplate) => {
    if (!campaign || !viewedMap) return;
    setPlacingId(creature.id);
    setPlaceNotice(null);
    setError(null);

    // HP from the creature's stat block; creatures saved before HP was tracked
    // fall back to 10, which the GM can adjust via NpcQuickEditor
    const hpMax = creature.statBlock?.hpMax ?? 10;
    const size = sizeOfNew(creature.size);

    try {
      const tokenPayload = {
        name: creature.name,
        imageUrl: creature.imageUrl || '',
        ...autoPlacement(viewedMap, { size }),
        size,
        type: TokenType.NPC,
        displayMode: creature.displayMode || 'pog',
        disposition: creature.disposition,
        hp: { current: hpMax, max: hpMax, temp: 0 },
        showHpBar: true,
        visible: true,
        controlledBy: null,
        conditions: [],
        notes: '',
        initiative: null,
        statBlock: creature.statBlock,
        creatureTemplateId: creature.id,
        ...placedDrawnOn(creature),
      };

      const result = await api.addToken(
        campaign.id,
        viewedMap.id,
        tokenPayload
      );
      useGameStore.getState().addToken(result.token, viewedMap.id);
      setPlaceNotice(newSizeNote(creature.size, 'token'));
    } catch (err) {
      // Placed from a list read before an update of the game system: the list and the favourites are read again, as the update left them.
      const readAgain = async () => {
        await fetchCreatures(true);
        const favorites = await api.listCreatureFavorites(campaign.id).catch(() => null);
        if (favorites !== null) {
          setFavoriteIds(new Set(favorites.favoriteIds));
          setFavoriteCreatures(readListed(favorites.creatures));
        }
      };
      if (await readAgainAfterUpdate(err, creature.statBlock?.gameSystem, readAgain)) {
        setPlaceNotice(LIST_REFRESHED);
        return;
      }
      setError(apiErrorMessage(err) || 'Failed to place creature on map. Try again.');
    } finally {
      setPlacingId(null);
    }
  }, [campaign, viewedMap, fetchCreatures]);

  // ── Duplicate creature ──
  const handleDuplicate = useCallback(async (creatureId: string) => {
    if (!campaign) return;
    setError(null);
    try {
      const duplicate = await api.duplicateCreature(campaign.id, creatureId);
      setCreatures((prev) => [duplicate, ...prev]);
      setTotal((prev) => prev + 1);
    } catch (err) {
      setError(apiErrorMessage(err) || 'Failed to duplicate creature. Try again.');
    }
  }, [campaign]);

  // ── Delete creature ──
  const handleDelete = useCallback(async (creatureId: string) => {
    if (!campaign) return;
    setCreatureToDelete(null);
    setError(null);
    try {
      await api.deleteCreature(campaign.id, creatureId);
      setCreatures((prev) => prev.filter((c) => c.id !== creatureId));
      // A favourite goes from Favorites too, whichever list it was deleted from.
      setFavoriteCreatures((prev) => prev.filter((c) => c.id !== creatureId));
      setFavoriteIds((prev) => {
        const next = new Set(prev);
        next.delete(creatureId);
        return next;
      });
      setTotal((prev) => prev - 1);
      if (expandedId === creatureId) setExpandedId(null);
    } catch (err) {
      setError(apiErrorMessage(err) || 'Failed to delete creature. Try again.');
    }
  }, [campaign, expandedId]);

  // ── Create or edit a creature (null opens an empty form) ──
  // A wide screen folds the row away to make room for the form under the
  // list, and has it open again as the form closes, so its Edit button can
  // take focus back. On a small one the list is out of sight meanwhile, and
  // the row stays open.
  const openForm = (creature: CreatureTemplate | null, opener: HTMLElement) => {
    const open = () => {
      setEditingCreature(creature);
      setShowCreateForm(true);
      if (!formOpened(opener) && creature) setExpandedId(null);
    };
    // The form for the same creature stays as it is, so there is nothing to ask.
    if (showCreateForm && editingCreature?.id === creature?.id) open();
    else leave(open);
  };

  const closeForm = useCallback(() => {
    setShowCreateForm(false);
    setEditingCreature(null);
    if (editingCreature) setExpandedId(editingCreature.id);
    formClosed();
  }, [formClosed, editingCreature]);

  // ── Handle edit completion ──
  const handleEdited = useCallback((updated: CreatureTemplate) => {
    setCreatures((prev) => prev.map((c) => c.id === updated.id ? updated : c));
    setFavoriteCreatures((prev) => prev.map((c) => c.id === updated.id ? updated : c));
  }, []);

  // ── Toggle favorite ──
  const handleToggleFavorite = useCallback(async (creatureId: string) => {
    if (!campaign) return;
    setError(null);
    try {
      const { favorited } = await api.toggleCreatureFavorite(campaign.id, creatureId);
      setFavoriteIds((prev) => {
        const next = new Set(prev);
        if (favorited) {
          next.add(creatureId);
        } else {
          next.delete(creatureId);
        }
        return next;
      });
      if (favorited) {
        // Add to favorites list — find from main list or fetch
        const creature = creatures.find((c) => c.id === creatureId);
        if (creature) {
          setFavoriteCreatures((prev) => [...prev, creature].sort((a, b) => a.name.localeCompare(b.name)));
        } else {
          // Creature might not be loaded yet — fetch it
          try {
            const fetched = await api.getCreature(campaign.id, creatureId);
            setFavoriteCreatures((prev) => [...prev, fetched].sort((a, b) => a.name.localeCompare(b.name)));
          } catch { /* non-critical */ }
        }
      } else {
        setFavoriteCreatures((prev) => prev.filter((c) => c.id !== creatureId));
      }
    } catch (err) {
      setError(apiErrorMessage(err) || 'Could not change your favourites. Try again.');
    }
  }, [campaign, creatures]);

  // The same functions at each draw, so a row is drawn again only for its own
  // creature: the list can be hundreds long, and every letter typed in the
  // search box draws the panel.
  const toggleRow = useStableHandler((creature: CreatureTemplate) => setExpandedId(expandedId === creature.id ? null : creature.id));
  const placeRow = useStableHandler(handlePlace);
  const duplicateRow = useStableHandler((creature: CreatureTemplate) => handleDuplicate(creature.id));
  const favoriteRow = useStableHandler((creature: CreatureTemplate) => handleToggleFavorite(creature.id));
  const editRow = useStableHandler(openForm);

  // ── Load more ──
  const { listRef: rowsRef, loadingMore } = useFocusFirstLoaded(creatures.length);
  const handleLoadMore = ({ currentTarget }: MouseEvent<HTMLButtonElement>) => {
    loadingMore(currentTarget);
    const newOffset = offset + LIMIT;
    setOffset(newOffset);
  };

  const loadNextPage = useEffectEvent(() => fetchCreatures(false));
  useEffect(() => {
    if (offset > 0) loadNextPage();
  }, [offset]);

  const hasMore = creatures.length < total;

  // The SRD 5.1 is credited wherever its material may be shown: an SRD
  // creature in the list or under Favorites, or a custom one on an instance
  // that holds SRD creatures, as a copy of one is custom and nothing on it
  // says where it came from.
  const listed = [...creatures, ...favoriteCreatures];
  const mayListSrdCreature = listed.some((c) => c.source === 'srd') || ((srdCount ?? 0) > 0 && listed.length > 0);

  // A favorite is in the list under them too.
  const [favoriteNames, creatureNames] = namesApartAcross([showFavorites ? favoriteCreatures : [], creatures].map((rows) => rows.map((creature) => creature.name)));

  return (
    <>
    <SlideOver
      open={isOpen}
      onClose={() => leave(onClose)}
      side="left"
      backdropClassName="bg-black/40"
      className="max-w-md bg-paper-white shadow-2xl flex flex-col"
    >
      {/* ── Header ── */}
      <div className="flex items-center gap-3 px-5 py-4 border-b border-moss-green/20 bg-parchment/60 sticky top-0 z-10">
        <Skull className="w-5 h-5 text-brand-ink shrink-0" />
        <SlideOverTitle className="flex-1 text-base font-bold text-brand-ink">
          Creature Library
        </SlideOverTitle>
        <span className="text-xs text-stone-gray">
          {total} creature{total !== 1 ? 's' : ''}
        </span>
        <SlideOverClose className="btn-secondary p-1.5 shrink-0" iconClassName="w-4 h-4" title="Close" />
      </div>

      {/* ── The list, with its search and filters: out of sight while the
          form is a step of its own, and kept mounted, so the control that
          opened the form is there to take focus back. Hidden by its class,
          which needs no help from the base styles' [hidden] rule against
          `contents`, and by the attribute, for assistive technology ── */}
      <div hidden={formAsStep} className={formAsStep ? 'hidden' : 'contents'}>
      {/* ── Everything between the header and the credit. The favorites and
          the creatures scroll as one, so neither can take the other's room.
          On a phone, upright or on its side, this box scrolls them and the
          search together, and the credit under it stays in view. Elsewhere
          the panel lays its parts out itself: the search and the credit keep
          their height, the list takes what is left, and while the form is
          under it, keeps room for two rows, the form giving way ── */}
      <div className="contents phone:flex phone:flex-1 phone:min-h-0 phone:flex-col phone:overflow-y-auto">
      {/* ── Search & Filters ── */}
      <div className="px-4 py-3 border-b border-moss-green/10 space-y-2">
        {/* Search bar */}
        <div className="relative">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search creatures..."
            aria-label="Search creatures"
            className="input-cozy w-full pl-8 text-sm"
          />
          <SearchIcon className="left-2.5" />
        </div>

        {/* Filter toggle */}
        <button
          type="button"
          onClick={() => setShowFilters(!showFilters)}
          aria-expanded={showFilters}
          aria-controls={filtersId}
          className="touch-target flex items-center gap-1 text-xs text-brand-ink hover:text-ink transition-colors"
        >
          {showFilters ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          Filters
        </button>

        {/* Filter controls */}
        {showFilters && (
          <div id={filtersId} className="space-y-2">
            {/* Each as wide as its longest choice, on two rows where a phone has no room for one. */}
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="Source filter"
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                className="input-cozy text-xs w-auto shrink-0 grow"
              >
                {SOURCE_FILTERS.map((f) => (
                  <option key={f.value} value={f.value}>{f.label}</option>
                ))}
              </select>
              {offersCr && (
                <select
                  aria-label="CR filter"
                  value={crFilter}
                  onChange={(e) => setCrFilter(e.target.value)}
                  className="input-cozy text-xs w-auto shrink-0"
                >
                  <option value="">All CR</option>
                  {CR_OPTIONS.map((cr) => (
                    <option key={cr} value={cr}>CR {cr}</option>
                  ))}
                </select>
              )}
            </div>
            {/* Only meaningful when the campaign has a system to match. */}
            {campaignSystem && (
              <select
                aria-label="Game system filter"
                value={matchGameSystem ? 'campaign' : 'all'}
                onChange={(e) => setMatchGameSystem(e.target.value === 'campaign')}
                className="input-cozy text-xs w-full"
              >
                <option value="campaign">
                  {campaignSystemLabel} only (this campaign)
                </option>
                <option value="all">All game systems</option>
              </select>
            )}
          </div>
        )}

        {/* Action buttons */}
        <div className="flex gap-2">
          {/* An empty form, in place of a creature's edit form that a wide
              screen may show under the list, as New Template does. */}
          <button
            ref={formCreateButtonRef}
            onClick={(e) => openForm(null, e.currentTarget)}
            className="touch-target flex items-center gap-1 text-xs text-brand-ink hover:text-ink transition-colors"
          >
            <Plus className="w-3 h-3" /> Create Custom
          </button>
          {/* The label names the system it imports: this seeds the 5E
              bestiary whatever the campaign's system, which was not
              obvious from a bare "Import SRD Creatures". */}
          {srdCount === 0 && canSeed && (
            <button
              onClick={unlessBusy(isSeeding, handleSeedSrd)}
              aria-disabled={isSeeding}
              className="flex items-center gap-1 text-xs text-info-ink hover:text-info-ink transition-colors"
            >
              {isSeeding ? (
                <><Loader2 className="w-3 h-3 animate-spin" /> Importing...</>
              ) : (
                <><BookOpen className="w-3 h-3" /> Import {SRD_SYSTEM_LABEL} SRD</>
              )}
            </button>
          )}
        </div>
        {/* It stays in the page, so that a screen reader reads what comes into it. */}
        <div role="status" className="empty:no-room">
          {seedResult && (
            <div className="text-[10px] text-success-ink bg-success/10 rounded-sm px-2 py-1">
              {seedResult}
            </div>
          )}
        </div>
      </div>

      {/* ── Error ── */}
      {[error, seedError].filter(Boolean).map((message) => (
        <ErrorLine key={message} className="mx-4 mt-2 text-xs text-danger-ink bg-danger/10 border border-danger/20 rounded-cozy px-3 py-2">
          {message}
        </ErrorLine>
      ))}
      {/* It stays in the page, so that a screen reader reads what comes into it. */}
      <div role="status" className="empty:no-room">
        {placeNotice && (
          <div className="mx-4 mt-2 text-xs text-warning-ink bg-warning/10 border border-warning/30 rounded-cozy px-3 py-2">
            {placeNotice}
          </div>
        )}
      </div>

      <div ref={listRef} data-panel-end={mayListSrdCreature ? undefined : ''} style={listStyle} className="focus-inside flex-1 overflow-y-auto phone:flex-none phone:overflow-visible">
      {/* ── Favorites Section ── */}
      {extrasFailed && (
        <LoadFailed onRetry={loadExtras} className="px-4 py-2 border-b border-moss-green/20">
          {extrasFailed}
        </LoadFailed>
      )}
      {favoriteCreatures.length > 0 && (
        <div className="border-b border-moss-green/20">
          <button
            type="button"
            onClick={() => setShowFavorites(!showFavorites)}
            aria-expanded={showFavorites}
            aria-controls={favoritesId}
            className="touch-target w-full flex items-center justify-between px-4 py-2 hover:bg-moss-green/5 transition-colors"
          >
            <div className="flex items-center gap-2">
              <Star className="w-3.5 h-3.5 text-warning-ink fill-warning" />
              <span className="text-xs font-semibold text-stone-gray uppercase tracking-wide">
                Favorites
              </span>
              <span className="text-[10px] text-stone-gray">({favoriteCreatures.length})</span>
            </div>
            {showFavorites ? (
              <ChevronDown className="w-3.5 h-3.5 text-stone-gray" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-stone-gray" />
            )}
          </button>
          {showFavorites && (
            <div id={favoritesId} className="divide-y divide-moss-green/10 bg-warning/2">
              {isLoadingFavorites ? (
                <div className="flex items-center gap-2 text-stone-gray text-xs py-3 px-4">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Loading favorites...
                </div>
              ) : (
                favoriteCreatures.map((creature, index) => (
                  <CreatureRow
                    key={`fav-${creature.id}`}
                    creature={creature}
                    called={favoriteNames[index]}
                    isExpanded={expandedId === creature.id}
                    isPlacing={placingId === creature.id}
                    isFavorite={true}
                    gameSystem={creatureSystem}
                    onToggle={toggleRow}
                    onPlace={placeRow}
                    onDuplicate={duplicateRow}
                    onDelete={setCreatureToDelete}
                    onToggleFavorite={favoriteRow}
                    onEdit={editRow}
                    openerName={`fav-${creature.id}`}
                  />
                ))
              )}
              <p className="text-[9px] text-stone-gray px-4 py-1.5 italic">
                Favorites are per campaign
              </p>
            </div>
          )}
        </div>
      )}

      {/* ── Creature List ── */}
      <div>
        {notLoaded && <LoadFailed onRetry={() => fetchCreatures(creatures.length === 0)} className="px-4 py-2">The creatures could not be loaded.</LoadFailed>}
        {isLoading && creatures.length === 0 ? (
          <div className="flex items-center justify-center py-12 text-stone-gray">
            <Loader2 className="w-5 h-5 animate-spin mr-2" />
            Loading creatures...
          </div>
        ) : creatures.length === 0 ? !notLoaded && (
          <div className="text-center py-12 px-6">
            <Skull className="w-8 h-8 text-brand-ink/30 mx-auto mb-2" />
            <p className="text-sm text-stone-gray">
              {searchQuery ? 'No creatures match your search.' : 'No creatures in the library yet.'}
            </p>
            {/* The likeliest reason a non-5E campaign looks empty: only
                5E ships SRD content, and the library defaults to this
                campaign's system. Say so rather than looking broken. */}
            {!searchQuery && matchGameSystem && campaignSystem && (srdCount ?? 0) > 0 && (
              <p className="mt-2 text-xs text-stone-gray">
                Showing {campaignSystemLabel} creatures only.{' '}
                <button
                  type="button"
                  onClick={() => { setMatchGameSystem(false); setShowFilters(true); }}
                  className="underline hover:text-brand-ink"
                >
                  Show all game systems
                </button>{' '}
                to browse creatures from other systems.
              </p>
            )}
            {!searchQuery && srdCount === 0 && !canSeed && (
              <p className="mt-4 text-xs text-stone-gray">
                The ~320 {SRD_SYSTEM_LABEL} SRD creatures have not been imported on this server.
                Only an administrator can import them, since every campaign shares them. Ask an administrator to import them.
              </p>
            )}
            {!searchQuery && srdCount === 0 && canSeed && (
              <div className="mt-4 space-y-2">
                <p className="text-xs text-stone-gray">
                  Import ~320 {SRD_SYSTEM_LABEL} SRD creatures with full stat blocks, for every campaign on this server.
                </p>
                <Button
                  onClick={handleSeedSrd}
                  busy={isSeeding}
                  className="text-xs py-2 px-4"
                >
                  {isSeeding ? (
                    <><Loader2 className="w-3 h-3 animate-spin inline mr-1" /> Importing from Open5e...</>
                  ) : (
                    `Import ${SRD_SYSTEM_LABEL} SRD Creatures`
                  )}
                </Button>
                <SrdCredit />
              </div>
            )}
            {!searchQuery && (srdCount === null || srdCount > 0) && (
              <p className="text-xs text-stone-gray mt-1">
                Try adjusting your filters, or create a custom creature.
              </p>
            )}
          </div>
        ) : (
          <div ref={rowsRef} className="divide-y divide-moss-green/10">
            {creatures.map((creature, index) => (
              <CreatureRow
                key={creature.id}
                creature={creature}
                called={creatureNames[index]}
                isExpanded={expandedId === creature.id}
                isPlacing={placingId === creature.id}
                isFavorite={favoriteIds.has(creature.id)}
                gameSystem={creatureSystem}
                onToggle={toggleRow}
                onPlace={placeRow}
                onDuplicate={duplicateRow}
                onDelete={setCreatureToDelete}
                onToggleFavorite={favoriteRow}
                onEdit={editRow}
                openerName={creature.id}
              />
            ))}

            {/* Load more */}
            {hasMore && (
              <div className="p-4 text-center">
                <Button
                  onClick={handleLoadMore}
                  busy={isLoading}
                  variant="secondary" className="text-xs"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="w-3 h-3 animate-spin inline mr-1" />
                      Loading...
                    </>
                  ) : (
                    `Load More (${creatures.length} of ${total})`
                  )}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
      </div>
      </div>
      {mayListSrdCreature && (
        <SrdCredit className="px-4 py-2 border-t border-moss-green/10" />
      )}
      </div>{/* the list */}

      {formAsStep && <BackToList onClick={() => leave(closeForm)} />}

      {/* ── Create / Edit Custom Form: under the list, or in its place on a
          narrow or a low screen ── */}
      {showCreateForm && (
        // Keyed on the creature being edited so switching directly from
        // one creature to another remounts the form. openForm leaves
        // showCreateForm true, so without this the form kept the previous
        // creature's field state and saving wrote those stats onto the
        // newly selected creature.
        <CreatureForm
          key={editingCreature?.id ?? 'new'}
          campaignId={campaign?.id || ''}
          gameSystem={creatureSystem}
          editingCreature={editingCreature}
          asStep={formAsStep}
          headingRef={formHeadingRef}
          onCreated={(creature) => {
            setCreatures((prev) => [creature, ...prev]);
            setTotal((prev) => prev + 1);
          }}
          onEdited={handleEdited}
          onSaved={closeForm}
          onCancel={() => leave(closeForm)}
          onUnsavedChange={onUnsavedChange}
        />
      )}
    </SlideOver>
    <ConfirmDialog
      isOpen={creatureToDelete !== null}
      title="Delete creature"
      message={`Delete "${creatureToDelete?.name ?? ''}" from this campaign's creature library? Tokens already on a map keep their own copy of its stats. This cannot be undone.`}
      confirmLabel="Delete"
      variant="danger"
      onConfirm={() => creatureToDelete && handleDelete(creatureToDelete.id)}
      onCancel={() => setCreatureToDelete(null)}
    />
    {question}
    </>
  );
}

// ============================================
// Creature Row
// ============================================

interface CreatureRowProps {
  creature: CreatureTemplate;
  /** Its name for its controls, told apart from another of the same name. */
  called: string;
  isExpanded: boolean;
  isPlacing: boolean;
  isFavorite: boolean;
  /** The campaign's own system. */
  gameSystem: string | null;
  onToggle: (creature: CreatureTemplate) => void;
  onPlace: (creature: CreatureTemplate) => void;
  onDuplicate: (creature: CreatureTemplate) => void;
  onDelete: (creature: CreatureTemplate) => void;
  onToggleFavorite: (creature: CreatureTemplate) => void;
  /** Called with the Edit button, which takes focus back when the form closes. */
  onEdit: (creature: CreatureTemplate, opener: HTMLElement) => void;
  /** Names this row's Edit button among all listed; a favorite is listed twice. */
  openerName: string;
}

/** Drawn again only when something of its own changes. */
const CreatureRow = memo(function CreatureRow({
  creature,
  called,
  isExpanded,
  isPlacing,
  isFavorite,
  gameSystem,
  onToggle,
  onPlace,
  onDuplicate,
  onDelete,
  onToggleFavorite,
  onEdit,
  openerName,
}: CreatureRowProps) {
  const statBlock = creature.statBlock as NpcStatBlock;
  const detailsId = useId();
  // An installed package decides whether a rating is shown, and its definition may come later.
  useInstalledSystems();

  return (
    <div>
      {/* Summary row. The star is a button of its own, laid over the row's
          button in the gap left for it: a button inside a button is not valid
          HTML, and a screen reader read the two as one control. */}
      <div className="relative hover:bg-moss-green/5 transition-colors">
        <button
          type="button"
          onClick={() => onToggle(creature)}
          aria-expanded={isExpanded}
          aria-controls={detailsId}
          className="w-full text-left px-4 py-2.5 flex items-center gap-3"
        >
          {/* Creature avatar — image if available, colored initial otherwise */}
          {creature.imageUrl ? (
            <img
              src={creature.imageUrl}
              alt={creature.name}
              className="w-8 h-8 rounded-full object-cover shrink-0 border border-moss-green/20"
            />
          ) : (
            <div
              className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 font-bold text-sm ${tokenPlaceholder('npc', creature.disposition)}`}
            >
              {creature.name.charAt(0).toUpperCase()}
            </div>
          )}

          <div className="flex-1 min-w-0">
            <div className="text-sm font-medium text-ink-black truncate">{creature.name}<WhichOf name={creature.name} called={called} /></div>
            <div className="text-[10px] text-stone-gray flex gap-2">
              {/* A rating kept from before on a creature of a system with none (creatureModel) stays stored, unshown. */}
              {creature.challengeRating && creatureModel(creature.gameSystem) !== 'printed' && <span className="shrink-0 whitespace-nowrap">CR {creature.challengeRating}</span>}
              {statBlock.creatureType && <span className="truncate">{statBlock.creatureType}</span>}
            </div>
          </div>

          {/* Source badge */}
          <span className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-full shrink-0 ${
            creature.source === 'srd'
              ? 'bg-info/10 text-info-ink'
              : 'bg-moss-green/10 text-brand-ink'
          }`}>
            {creature.source === 'srd' ? 'SRD' : 'Custom'}
          </span>

          {/* Room for the favourite star: a finger's width on a touch screen. */}
          <span className="w-4.5 pointer-coarse:w-11 shrink-0" aria-hidden="true" />

          {/* Expand icon */}
          {isExpanded ? (
            <ChevronDown className="w-4 h-4 text-stone-gray shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-stone-gray shrink-0" />
          )}
        </button>

        {/* Favorite star, over the room left for it: the row's right padding,
            the chevron and the gap before it come to 2.75rem. */}
        <button
          type="button"
          onClick={() => onToggleFavorite(creature)}
          className="touch-target absolute top-1/2 right-11 -translate-y-1/2 inline-flex items-center justify-center p-0.5 rounded-sm hover:bg-warning/10 transition-colors"
          title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
          aria-label={isFavorite ? `Remove ${called} from favorites` : `Add ${called} to favorites`}
        >
          <Star className={`w-3.5 h-3.5 transition-colors ${
            isFavorite
              ? 'text-warning-ink fill-warning'
              : 'text-stone-gray hover:text-warning-ink'
          }`} />
        </button>
      </div>

      {/* Expanded details */}
      {isExpanded && (
        <div id={detailsId} className="px-4 pb-3 space-y-2">
          {/* Action buttons */}
          <div className="flex gap-2">
            <button
              onClick={unlessBusy(isPlacing, () => onPlace(creature))}
              aria-disabled={isPlacing}
              aria-label={`${isPlacing ? 'Placing...' : 'Place on Map'}: ${called}`}
              className="flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs rounded-cozy bg-moss-green/10 text-brand-ink border border-moss-green/30 hover:bg-moss-green/15 transition-colors font-medium"
            >
              {isPlacing ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <MapPin className="w-3 h-3" />
              )}
              {isPlacing ? 'Placing...' : 'Place on Map'}
            </button>
            {creature.source !== 'srd' && (
              <button
                data-form-opener={openerName}
                onClick={(e) => onEdit(creature, e.currentTarget)}
                className="flex items-center gap-1 px-3 py-1.5 text-xs rounded-cozy border border-moss-green/20 text-brand-ink hover:bg-moss-green/10 transition-colors"
                title="Edit creature"
                aria-label={`Edit ${called}`}
              >
                <Pencil className="w-3 h-3" /> Edit
              </button>
            )}
            <button
              onClick={() => onDuplicate(creature)}
              className="flex items-center gap-1 px-3 py-1.5 text-xs rounded-cozy border border-moss-green/20 text-stone-gray hover:border-moss-green/40 transition-colors"
              title="Duplicate as custom creature"
              aria-label={`Duplicate ${called}`}
            >
              <Copy className="w-3 h-3" /> Duplicate
            </button>
            {creature.source !== 'srd' && (
              <button
                onClick={() => onDelete(creature)}
                aria-label={`Delete ${called}`}
                className="flex items-center gap-1 px-3 py-1.5 text-xs rounded-cozy border border-danger/20 text-danger-ink hover:bg-danger/10 transition-colors"
              >
                <Trash2 className="w-3 h-3" /> Delete
              </button>
            )}
          </div>

          {/* Stat block viewer */}
          <div className="glass-panel p-3 max-h-80 overflow-y-auto">
            <StatBlockViewer
              statBlock={statBlock}
              tokenName={creature.name}
              gameSystem={gameSystem}
            />
          </div>
        </div>
      )}
    </div>
  );
});

// ============================================
// Name/Description pair list — reusable for traits, actions, etc.
// ============================================

function NameDescriptionList({
  label,
  items,
  onChange,
}: {
  label: string;
  items: Array<{ name: string; description: string }>;
  onChange: (items: Array<{ name: string; description: string }>) => void;
}) {
  const labelId = useId();
  const called = namesApart(items.map((item, i) => item.name.trim() || `entry ${i + 1}`));
  return (
    <div role="group" aria-labelledby={labelId} className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span id={labelId} className="text-[10px] text-stone-gray font-medium">{label}</span>
        <button
          type="button"
          onClick={() => onChange([...items, { name: '', description: '' }])}
          disabled={items.length >= STAT_BLOCK_LIMITS.maxListEntries}
          aria-label={`Add entry: ${label}`}
          className="text-[10px] text-brand-ink hover:text-ink flex items-center gap-0.5 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          <Plus className="w-2.5 h-2.5" /> Add
        </button>
      </div>
      {items.map((item, i) => (
        <div key={i} className="flex gap-1.5 items-start">
          <div className="flex-1 space-y-1">
            <input
              type="text"
              value={item.name}
              aria-label={`${label} ${i + 1}, name`}
              onChange={(e) => {
                const updated = [...items];
                updated[i] = { ...updated[i], name: e.target.value };
                onChange(updated);
              }}
              placeholder="Name"
              maxLength={STAT_BLOCK_LIMITS.maxEntryNameLength}
              className="input-cozy w-full text-[11px]"
            />
            <textarea
              value={item.description}
              aria-label={`${label} ${i + 1}, description`}
              onChange={(e) => {
                const updated = [...items];
                updated[i] = { ...updated[i], description: e.target.value };
                onChange(updated);
              }}
              placeholder="Description"
              maxLength={STAT_BLOCK_LIMITS.maxEntryDescriptionLength}
              rows={2}
              className="input-cozy w-full text-[11px] resize-y"
            />
          </div>
          <button
            type="button"
            onClick={() => onChange(items.filter((_, idx) => idx !== i))}
            className="p-1 text-danger-ink hover:text-danger-ink shrink-0 mt-0.5"
            title="Remove"
            aria-label={`Remove ${called[i]} from ${label}`}
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      ))}
    </div>
  );
}

// ============================================
// Creature Form — Create & Edit
// ============================================

interface CreatureFormProps {
  campaignId: string;
  /** The campaign's own system. */
  gameSystem: string | null;
  editingCreature: CreatureTemplate | null;
  /** The form is a step of its own, in the list's place: it fills the panel. */
  asStep: boolean;
  /** For the heading, which takes focus as the step opens. */
  headingRef: RefObject<HTMLHeadingElement | null>;
  onCreated: (creature: CreatureTemplate) => void;
  onEdited: (creature: CreatureTemplate) => void;
  /** Closes the form once its save has answered. */
  onSaved: () => void;
  onCancel: () => void;
  /** Told whether the form holds anything a save has not sent (libraryFormUnsaved.tsx). */
  onUnsavedChange: (unsaved: boolean) => void;
}

function CreatureForm({ campaignId, gameSystem: campaignSystem, editingCreature, asStep, headingRef, onCreated, onEdited, onSaved, onCancel, onUnsavedChange }: CreatureFormProps) {
  const closeWhenSaved = useCloseWhenSaved(onSaved);
  const isEdit = !!editingCreature;
  const sb = editingCreature?.statBlock;
  // Drawn again when a package's definition arrives or is dropped.
  useInstalledSystems();
  // How the stat block is edited, as it is read (statBlockEditing): a new
  // creature's is the campaign's blank one, named for a package whose
  // creatures the page holds. A creature of such a package is edited by the
  // package's own editor, kept whole here; the stat block of one naming a
  // package the page does not hold cannot be edited, and is saved exactly
  // as stored with the creature's own fields.
  const editing = statBlockEditing(campaignSystem, sb ?? blankStatBlock(campaignSystem));
  const gameSystem = editing.kind === 'system' ? editing.system : null;
  const [packageBlock, setPackageBlock] = useState<NpcStatBlock | null>(sb ?? null);
  // A package's stat block as the form took it, and the definition it was drawn with, which a save names
  // (statBlockReload.tsx); once the form has read the stat block again, the version the list then names.
  // A new package creature's is the blank stat block the form drew, which it is redrawn from after an update.
  const [openedBlock, setOpenedBlock] = useState<NpcStatBlock | null>(() => sb ?? (editing.kind === 'package' ? blankStatBlock(campaignSystem) : null));
  const [drawnWith, setDrawnWith] = useState<string | undefined>(() => statBlockDrawnWith(sb ?? blankStatBlock(campaignSystem)));
  // What the GM had changed when a save was refused for an update of the game system, to copy back;
  // and how many times the stat block was read again, which opens the editor afresh, nothing typed left in a box.
  const [reloadedLines, setReloadedLines] = useState<string[] | null>(null);
  const [reloads, setReloads] = useState(0);
  // Whether the stat block was redrawn (a new creature) rather than read again (a stored one).
  const [redrawn, setRedrawn] = useState(false);

  // ── Basic fields ──
  const [name, setName] = useState(editingCreature?.name ?? '');
  const [creatureType, setCreatureType] = useState(editingCreature?.creatureType ?? sb?.creatureType ?? '');
  const [alignment, setAlignment] = useState(editingCreature?.alignment ?? sb?.alignment ?? '');
  const [cr, setCr] = useState(editingCreature?.challengeRating ?? sb?.challengeRating ?? '');
  const [ac, setAc] = useState(sb?.ac ?? 10);
  const [speed, setSpeed] = useState(sb?.speed ?? '30 ft.');
  const [hpMax, setHpMax] = useState(sb?.hpMax ?? 10);
  const [str, setStr] = useState(sb?.abilities?.str ?? 10);
  const [dex, setDex] = useState(sb?.abilities?.dex ?? 10);
  const [con, setCon] = useState(sb?.abilities?.con ?? 10);
  const [int, setInt] = useState(sb?.abilities?.int ?? 10);
  const [wis, setWis] = useState(sb?.abilities?.wis ?? 10);
  const [cha, setCha] = useState(sb?.abilities?.cha ?? 10);
  const [disposition, setDisposition] = useState<TokenDisposition>(
    editingCreature?.disposition ?? TokenDisposition.HOSTILE
  );
  // The size and display mode of the tokens placed from it.
  const [size, setSize] = useState<Size>(() => sizeInCells(editingCreature?.size));
  const [displayMode, setDisplayMode] = useState<TokenDisplayMode>(editingCreature?.displayMode ?? 'pog');
  const sizeLabelId = useId();
  const displayModeLabelId = useId();
  const dispositionLabelId = useId();
  // Every other label names its box, or its group of them, by an id made from this.
  const fieldId = useId();

  // ── Image field ──
  const [imageUrl, setImageUrl] = useState(editingCreature?.imageUrl ?? '');

  // ── Advanced stat block fields ──
  const [showAdvanced, setShowAdvanced] = useState(isEdit && !!(sb?.traits?.length || sb?.actions?.length));
  const [traits, setTraits] = useState<Array<{ name: string; description: string }>>(sb?.traits ?? []);
  const [actions, setActions] = useState<Array<{ name: string; description: string }>>(sb?.actions ?? []);
  const [bonusActions, setBonusActions] = useState<Array<{ name: string; description: string }>>(sb?.bonusActions ?? []);
  const [reactions, setReactions] = useState<Array<{ name: string; description: string }>>(sb?.reactions ?? []);
  const [legendaryActions, setLegendaryActions] = useState<Array<{ name: string; description: string }>>(sb?.legendaryActions ?? []);
  const [damageVulnerabilities, setDamageVulnerabilities] = useState(sb?.damageVulnerabilities ?? '');
  const [damageResistances, setDamageResistances] = useState(sb?.damageResistances ?? '');
  const [damageImmunities, setDamageImmunities] = useState(sb?.damageImmunities ?? '');
  const [conditionImmunities, setConditionImmunities] = useState(sb?.conditionImmunities ?? '');
  const [senses, setSenses] = useState(sb?.senses ?? '');
  const [languages, setLanguages] = useState(sb?.languages ?? '');

  // Saves, skills and their proficiency metadata are edited together by
  // ProficiencyEditor, which works on a whole stat block. Holding just those
  // three fields here keeps the rest of the form's flat state untouched.
  const [proficiencyFields, setProficiencyFields] = useState<
    Pick<NpcStatBlock, 'savingThrows' | 'skills' | 'proficiencies'>
  >({
    savingThrows: sb?.savingThrows,
    skills: sb?.skills,
    proficiencies: sb?.proficiencies,
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Fantasy d20 rates creatures by Level rather than Challenge Rating, and
  // stores printed modifiers instead of deriving them; Horror d100 has no
  // rating at all, and stores what is typed.
  const model = creatureModel(gameSystem);
  const isFantasyD20 = model === 'fantasyD20';
  const { minScore, maxScore } = statBlockNumberBounds(gameSystem);
  const [level, setLevel] = useState<number | undefined>(sb?.level);

  // The stat block the proficiency editor sees: live ability scores and CR from
  // this form (both feed the derived bonuses) plus the proficiency state above.
  const workingStatBlock: NpcStatBlock = {
    ac,
    hpMax,
    speed,
    abilities: { str, dex, con, int, wis, cha },
    challengeRating: cr || undefined,
    level,
    ...proficiencyFields,
  };

  // Ability scores and CR feed every derived save and skill, so a change
  // moves them, as in the token editor: the form used to show the new totals
  // and save the old ones. Only 5E works anything out from them.
  const changeNumbers = (changes: Partial<Pick<NpcStatBlock, 'abilities' | 'challengeRating'>>) => {
    if (model !== 'derived') return;
    const next = changeAbilitiesOrRating(workingStatBlock, changes);
    setProficiencyFields({ savingThrows: next.savingThrows, skills: next.skills, proficiencies: next.proficiencies });
  };
  const scoreSetters: Record<AbilityKey, (value: number) => void> = {
    str: setStr, dex: setDex, con: setCon, int: setInt, wis: setWis, cha: setCha,
  };
  const changeScore = (ability: AbilityKey, value: number) => {
    scoreSetters[ability](value);
    changeNumbers({ abilities: { ...workingStatBlock.abilities, [ability]: value } });
  };

  // A Fantasy d20 stat block holds attribute modifiers (the token editor writes
  // them, and rolls and the viewer read them); there is no score behind them.
  const [attributeModifiers, setAttributeModifiers] = useState<Record<AbilityKey, number>>(() =>
    readAttributeModifiers(sb ?? workingStatBlock)
  );

  // The lines a refused save lists for the user to copy back are unsaved too.
  const signedOut = useReportUnsaved(
    [
      name, creatureType, alignment, cr, level, ac, speed, hpMax, str, dex, con, int, wis, cha, attributeModifiers,
      disposition, size, displayMode, imageUrl, proficiencyFields, traits, actions, bonusActions, reactions, legendaryActions,
      damageVulnerabilities, damageResistances, damageImmunities, conditionImmunities, senses, languages,
    ],
    reloadedLines !== null || (packageBlock !== null && !sameData(packageBlock, openedBlock)),
    onUnsavedChange,
  );

  const handleSubmit = async () => {
    if (!name.trim()) {
      setFormError('Name is required');
      return;
    }
    setIsSubmitting(true);
    setFormError(null);

    // Merge the proficiency edits over the source before assembling, so the
    // carry-forward below sees the current saves and skills. The stat block is
    // named for the campaign's game system, as the creature is.
    const source = withGameSystem({ ...sb, ...proficiencyFields }, gameSystem);
    const statBlock = editing.kind === 'notHeld' && sb !== undefined ? sb
      : editing.kind === 'package' ? packageBlock ?? blankStatBlock(campaignSystem) : buildCreatureStatBlock({ ...source, level, ...(isFantasyD20 ? { attributeModifiers } : {}) }, {
      ac,
      hpMax,
      speed,
      abilities: { str, dex, con, int, wis, cha },
      creatureType,
      alignment,
      challengeRating: cr,
      traits,
      actions,
      bonusActions,
      reactions,
      legendaryActions,
      damageVulnerabilities,
      damageResistances,
      damageImmunities,
      conditionImmunities,
      senses,
      languages,
    });

    // A creature stored with a system this build does not know keeps it. The
    // form plays it as none, and sending that would store none in its place.
    // A creature whose stat block cannot be edited here keeps it too.
    const keepStoredSystem = editing.kind === 'notHeld'
      || (editing.kind === 'system' && editingCreature?.gameSystem != null && !isGameSystem(editingCreature.gameSystem));
    // A package's creature is saved under the package when that is the
    // campaign's own, the only package the server takes on a creature, and
    // with no system otherwise. One of a package without creatures is edited
    // and saved as one with no system.
    const packageRow = editing.kind === 'package' && editing.entry.id === campaignSystem ? editing.entry.id : null;
    const rowSystem = editing.kind === 'package' ? packageRow : isGameSystem(gameSystem) ? gameSystem : null;
    // A size left as stored is not sent: one from an earlier release can be
    // larger than the server takes now, and sending it would refuse the save.
    const storedSize = editingCreature?.size;
    const sizeKept = storedSize?.width === size.width && storedSize.height === size.height;
    const payload = {
      name: name.trim(),
      ...(keepStoredSystem ? {} : { gameSystem: rowSystem }),
      challengeRating: cr || null,
      creatureType: creatureType || null,
      alignment: alignment || null,
      imageUrl: imageUrl || null,
      statBlock,
      ...(sizeKept ? {} : { size }),
      disposition,
      displayMode,
    };

    try {
      if (isEdit && editingCreature) {
        const updated = await api.updateCreature(campaignId, editingCreature.id, payload, editing.kind === 'package' ? drawnFields(openedBlock, drawnWith) : {});
        onEdited(updated);
      } else {
        const creature = await api.createCreature(campaignId, payload, editing.kind === 'package' ? drawnFields(null, drawnWith) : {});
        onCreated(creature);
      }
      closeWhenSaved();
    } catch (err) {
      if (isEdit && editingCreature && editing.kind === 'package' && isGameSystemChanged(err)) {
        // Drawn on a version an update has replaced: the stat block is read again as stored now, and what was changed is listed.
        setReloadedLines(unsavedStatBlockLines(openedBlock, packageBlock));
        try {
          // The list first: the stat block read after it was brought to the version it names, which the next save names.
          await refetchGameSystems(queryClient, editing.entry.id);
          const fresh = await api.getCreature(campaignId, editingCreature.id);
          const stored = (fresh.statBlock as NpcStatBlock | null | undefined) ?? null;
          setPackageBlock(stored);
          setOpenedBlock(stored);
          setDrawnWith(statBlockListedWith(stored));
          setReloads((count) => count + 1);
        } catch (readErr) {
          setFormError(apiErrorMessage(readErr) || 'Failed to read the creature. Try again.');
        }
        return;
      }
      if (!isEdit && editing.kind === 'package' && isGameSystemChanged(err)) {
        // A new creature drawn on a version an update has replaced: redrawn on the new one, keeping what was typed where it has a place.
        try {
          await refetchGameSystems(queryClient, editing.entry.id);
          const reply = await api.getGameSystemDefinition(editing.entry.id);
          holdDefinition(reply.id, reply.checksum, reply.definition);
          const fresh = blankStatBlock(campaignSystem);
          const { statBlock: redrawnBlock, lines } = redrawnStatBlock(openedBlock, packageBlock, fresh);
          setPackageBlock(redrawnBlock);
          setOpenedBlock(fresh);
          setDrawnWith(statBlockDrawnWith(fresh));
          setRedrawn(true);
          setReloadedLines(lines);
          setReloads((count) => count + 1);
        } catch (readErr) {
          setFormError(apiErrorMessage(readErr) || 'Failed to read the game system. Try again.');
        }
        return;
      }
      if (saidByNotice(err)) return;
      setFormError(apiErrorMessage(err) || (isEdit ? 'Failed to update creature. Try again.' : 'Failed to create creature. Try again.'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      data-panel-end=""
      className={cn(
        'bg-parchment/40 p-4 space-y-3 overflow-y-auto',
        asStep ? 'flex-1 min-h-0' : 'border-t border-moss-green/20 max-h-[70vh]'
      )}
    >
      <div className="flex items-center justify-between">
        <h3 ref={headingRef} tabIndex={-1} className="text-xs font-semibold text-brand-ink uppercase tracking-wide">
          {isEdit ? 'Edit Creature' : 'Create Custom Creature'}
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
        <input
          id={`${fieldId}-name`}
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Hobgoblin"
          maxLength={STAT_BLOCK_LIMITS.maxNameLength}
          className="input-cozy w-full text-sm"
        />
      </div>

      {/* Image — browse the campaign's token assets or upload a new one.
          Uploads go through the same endpoint as before, so magic-byte
          validation and the campaign scope are unchanged. */}
      <AssetPicker
        label="Token Image"
        type={AssetType.TOKEN}
        campaignId={campaignId}
        selectedAssetId={extractAssetId(imageUrl)}
        onSelect={(asset) => setImageUrl(asset ? asset.id : '')}
        columns={5}
        searchPlaceholder="Search token images..."
        emptyMessage="No token images yet. Upload one to get started."
      />

      {editing.kind === 'package' && (
        <>
          <StatBlockReloaded lines={reloadedLines} redrawn={redrawn} onDismiss={() => setReloadedLines(null)} />
          <PackageStatBlockEditor key={reloads} statBlock={packageBlock ?? blankStatBlock(campaignSystem)} onChange={setPackageBlock} entry={editing.entry} />
        </>
      )}
      {editing.kind === 'notHeld' && <StatBlockNotHeld id={editing.id} />}

      {editing.kind === 'system' && (<>
      {/* Type & Alignment */}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label htmlFor={`${fieldId}-creature-type`} className="text-[10px] text-stone-gray block mb-0.5">Creature Type</label>
          <input
            id={`${fieldId}-creature-type`}
            type="text"
            value={creatureType}
            onChange={(e) => setCreatureType(e.target.value)}
            placeholder="Small humanoid"
            maxLength={STAT_BLOCK_LIMITS.maxCreatureTypeLength}
            className="input-cozy w-full text-xs"
          />
        </div>
        <div>
          <label htmlFor={`${fieldId}-alignment`} className="text-[10px] text-stone-gray block mb-0.5">Alignment</label>
          <input
            id={`${fieldId}-alignment`}
            type="text"
            value={alignment}
            onChange={(e) => setAlignment(e.target.value)}
            placeholder="neutral evil"
            maxLength={STAT_BLOCK_LIMITS.maxAlignmentLength}
            className="input-cozy w-full text-xs"
          />
        </div>
      </div>

      {/* AC, CR, HP, Speed */}
      <div className="grid grid-cols-4 gap-2">
        <div>
          <label htmlFor={`${fieldId}-ac`} className="text-[10px] text-stone-gray block mb-0.5">AC</label>
          <input
            id={`${fieldId}-ac`}
            type="number"
            value={ac}
            onChange={(e) => setAc(parseInt(e.target.value, 10) || 0)}
            className="input-cozy w-full text-xs"
          />
        </div>
        {isFantasyD20 ? (
          <div>
            <label className="text-[10px] text-stone-gray block mb-0.5" htmlFor="creature-level">Level</label>
            <input
              id="creature-level"
              type="number"
              min={-1}
              max={30}
              value={level ?? ''}
              onChange={(e) => {
                const parsed = parseInt(e.target.value, 10);
                setLevel(Number.isFinite(parsed) ? parsed : undefined);
              }}
              placeholder="5"
              className="input-cozy w-full text-xs text-center"
            />
          </div>
        ) : model === 'derived' ? (
          <div>
            <label className="text-[10px] text-stone-gray block mb-0.5" htmlFor="creature-cr">CR</label>
            {/* A select, not free text: CR determines the proficiency bonus, so a
                typo would silently change every derived save and skill. */}
            <select
              id="creature-cr"
              value={cr}
              onChange={(e) => {
                setCr(e.target.value);
                changeNumbers({ challengeRating: e.target.value || undefined });
              }}
              className="input-cozy w-full text-xs"
            >
              <option value="">—</option>
              {CR_OPTIONS.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
          </div>
        ) : null}
        <div>
          <label htmlFor={`${fieldId}-hp-max`} className="text-[10px] text-stone-gray block mb-0.5">HP Max</label>
          <input
            id={`${fieldId}-hp-max`}
            type="number"
            value={hpMax}
            onChange={(e) => setHpMax(Math.max(1, parseInt(e.target.value, 10) || 1))}
            min={1}
            className="input-cozy w-full text-xs"
          />
        </div>
        <div>
          <label htmlFor={`${fieldId}-speed`} className="text-[10px] text-stone-gray block mb-0.5">Speed</label>
          <input
            id={`${fieldId}-speed`}
            type="text"
            value={speed}
            onChange={(e) => setSpeed(e.target.value)}
            maxLength={STAT_BLOCK_LIMITS.maxSpeedLength}
            className="input-cozy w-full text-xs"
          />
        </div>
      </div>

      {/* Ability scores, or a Fantasy d20 creature's attribute modifiers */}
      {isFantasyD20 ? (
        <div>
          <span id={`${fieldId}-modifiers`} className="text-[10px] text-stone-gray block mb-0.5">Attribute Modifiers</span>
          <div role="group" aria-labelledby={`${fieldId}-modifiers`} className="grid grid-cols-6 gap-1.5">
            {ABILITY_KEYS.map((ability) => (
              <div key={ability} className="text-center">
                <label htmlFor={`${fieldId}-${ability}`} className="text-[8px] font-bold text-brand-ink block">{FANTASY_D20_ATTRIBUTE_LABELS[ability]}</label>
                <input
                  id={`${fieldId}-${ability}`}
                  type="number"
                  value={attributeModifiers[ability]}
                  onChange={(e) => {
                    const parsed = parseInt(e.target.value, 10);
                    setAttributeModifiers((prev) => ({ ...prev, [ability]: Number.isFinite(parsed) ? parsed : 0 }));
                  }}
                  className={SCORE_BOX_CLASS}
                />
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div>
          <span id={`${fieldId}-scores`} className="text-[10px] text-stone-gray block mb-0.5">Ability Scores</span>
          <div role="group" aria-labelledby={`${fieldId}-scores`} className="grid grid-cols-6 gap-1.5">
            {ABILITY_KEYS.map((ability) => (
              <div key={ability} className="text-center">
                <label htmlFor={`${fieldId}-${ability}`} className="text-[8px] font-bold text-brand-ink block">{scoreLabel(gameSystem, ability)}</label>
                <NumberField
                  id={`${fieldId}-${ability}`}
                  min={minScore}
                  max={maxScore}
                  fallback={null}
                  value={workingStatBlock.abilities[ability]}
                  onChange={(value) => changeScore(ability, value)}
                  className={SCORE_BOX_CLASS}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Saves & skills: in 5E derived from the ability scores and CR
          above, elsewhere typed as printed. This form had no fields for these
          at all, which is why editing a duplicated SRD creature used to delete
          them. */}
      <div role="group" aria-labelledby={`${fieldId}-saves`}>
        <span id={`${fieldId}-saves`} className="text-[10px] text-stone-gray block mb-1">{model === 'printed' ? 'Skills' : <>Saving Throws &amp; Skills</>}</span>
        {model === 'printed' ? (
          <PrintedSkillsEditor
            statBlock={workingStatBlock}
            gameSystem={gameSystem}
            onChange={(updated) =>
              setProficiencyFields({
                savingThrows: updated.savingThrows,
                skills: updated.skills,
                proficiencies: updated.proficiencies,
              })
            }
          />
        ) : isFantasyD20 ? (
          <FantasyD20ProficiencyEditor
            statBlock={workingStatBlock}
            onChange={(updated) =>
              setProficiencyFields({
                savingThrows: updated.savingThrows,
                skills: updated.skills,
                proficiencies: updated.proficiencies,
              })
            }
          />
        ) : (
          <ProficiencyEditor
            statBlock={workingStatBlock}
            onChange={(updated) =>
              setProficiencyFields({
                savingThrows: updated.savingThrows,
                skills: updated.skills,
                proficiencies: updated.proficiencies,
              })
            }
          />
        )}
      </div>

      </>)}

      {/* Size, disposition and display mode: what a token placed from the
          creature starts with, so every creature has them, whatever its stat
          block. */}
      <div>
        <span id={sizeLabelId} className="text-[10px] text-stone-gray block mb-0.5">Size (grid cells)</span>
        <TokenSizeField value={size} onChange={setSize} labelledBy={sizeLabelId} />
      </div>

      {/* Disposition */}
      <div>
        <span id={dispositionLabelId} className="text-[10px] text-stone-gray block mb-0.5">Disposition</span>
        <div role="group" aria-labelledby={dispositionLabelId} className="flex gap-2">
          {([
            { d: TokenDisposition.FRIENDLY, label: 'Friendly', color: 'teal' },
            { d: TokenDisposition.NEUTRAL, label: 'Neutral', color: 'amber' },
            { d: TokenDisposition.HOSTILE, label: 'Hostile', color: 'red' },
          ]).map(({ d, label, color }) => (
            <button
              key={d}
              type="button"
              aria-pressed={disposition === d}
              onClick={() => setDisposition(d)}
              className={`flex-1 py-1 text-[10px] rounded-cozy border transition-all ${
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

      {/* Display mode */}
      <div>
        <span id={displayModeLabelId} className="text-[10px] text-stone-gray block mb-0.5">Display Mode</span>
        <TokenDisplayModeField value={displayMode} onChange={setDisplayMode} labelledBy={displayModeLabelId} />
      </div>

      {/* ── Advanced Stats (collapsible) ── */}
      {editing.kind === 'system' && (
      <div className="border-t border-moss-green/10 pt-2">
        <button
          type="button"
          onClick={() => setShowAdvanced(!showAdvanced)}
          aria-expanded={showAdvanced}
          aria-controls={`${fieldId}-advanced`}
          className="flex items-center gap-1 text-[10px] text-brand-ink hover:text-ink font-medium"
        >
          {showAdvanced ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
          Advanced Stats
        </button>

        {showAdvanced && (
          <div id={`${fieldId}-advanced`} className="mt-2 space-y-3">
            {/* Text fields — damage/conditions/senses/languages */}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor={`${fieldId}-damage-vulnerabilities`} className="text-[10px] text-stone-gray block mb-0.5">Damage Vulnerabilities</label>
                <input id={`${fieldId}-damage-vulnerabilities`} type="text" value={damageVulnerabilities} onChange={(e) => setDamageVulnerabilities(e.target.value)} placeholder="fire" maxLength={STAT_BLOCK_LIMITS.maxDetailLength} className="input-cozy w-full text-[11px]" />
              </div>
              <div>
                <label htmlFor={`${fieldId}-damage-resistances`} className="text-[10px] text-stone-gray block mb-0.5">Damage Resistances</label>
                <input id={`${fieldId}-damage-resistances`} type="text" value={damageResistances} onChange={(e) => setDamageResistances(e.target.value)} placeholder="cold, bludgeoning" maxLength={STAT_BLOCK_LIMITS.maxDetailLength} className="input-cozy w-full text-[11px]" />
              </div>
              <div>
                <label htmlFor={`${fieldId}-damage-immunities`} className="text-[10px] text-stone-gray block mb-0.5">Damage Immunities</label>
                <input id={`${fieldId}-damage-immunities`} type="text" value={damageImmunities} onChange={(e) => setDamageImmunities(e.target.value)} placeholder="poison" maxLength={STAT_BLOCK_LIMITS.maxDetailLength} className="input-cozy w-full text-[11px]" />
              </div>
              <div>
                <label htmlFor={`${fieldId}-condition-immunities`} className="text-[10px] text-stone-gray block mb-0.5">Condition Immunities</label>
                <input id={`${fieldId}-condition-immunities`} type="text" value={conditionImmunities} onChange={(e) => setConditionImmunities(e.target.value)} placeholder="charmed, frightened" maxLength={STAT_BLOCK_LIMITS.maxDetailLength} className="input-cozy w-full text-[11px]" />
              </div>
              <div>
                <label htmlFor={`${fieldId}-senses`} className="text-[10px] text-stone-gray block mb-0.5">Senses</label>
                <input id={`${fieldId}-senses`} type="text" value={senses} onChange={(e) => setSenses(e.target.value)} placeholder="darkvision 60 ft." maxLength={STAT_BLOCK_LIMITS.maxDetailLength} className="input-cozy w-full text-[11px]" />
              </div>
              <div>
                <label htmlFor={`${fieldId}-languages`} className="text-[10px] text-stone-gray block mb-0.5">Languages</label>
                <input id={`${fieldId}-languages`} type="text" value={languages} onChange={(e) => setLanguages(e.target.value)} placeholder="Common, Goblin" maxLength={STAT_BLOCK_LIMITS.maxDetailLength} className="input-cozy w-full text-[11px]" />
              </div>
            </div>

            {/* Name/description lists — traits, actions, etc. */}
            <NameDescriptionList label="Traits" items={traits} onChange={setTraits} />
            <NameDescriptionList label="Actions" items={actions} onChange={setActions} />
            <NameDescriptionList label="Bonus Actions" items={bonusActions} onChange={setBonusActions} />
            <NameDescriptionList label="Reactions" items={reactions} onChange={setReactions} />
            <NameDescriptionList label="Legendary Actions" items={legendaryActions} onChange={setLegendaryActions} />
          </div>
        )}
      </div>
      )}

      {/* Submit */}
      <div className="flex gap-2 pt-1">
        <Button
          onClick={handleSubmit}
          busy={isSubmitting}
          disabled={!name.trim()}
          className="flex-1 text-xs py-2"
        >
          {isSubmitting ? (
            <>
              <Loader2 className="w-3 h-3 animate-spin inline mr-1" />
              {isEdit ? 'Saving...' : 'Creating...'}
            </>
          ) : (
            isEdit ? 'Save Changes' : 'Create Creature'
          )}
        </Button>
        <Button onClick={onCancel} variant="secondary" className="text-xs py-2 px-4">
          Cancel
        </Button>
      </div>

      {!isEdit && editing.kind === 'system' && (
        <p className="text-[9px] text-stone-gray">
          Expand "Advanced Stats" to add traits, actions, and detailed stat block fields.
        </p>
      )}
    </div>
  );
}
