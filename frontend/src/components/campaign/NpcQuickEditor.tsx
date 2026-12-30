// ============================================
// NpcQuickEditor
// GM-only slide-over for live NPC/Object token editing
// - HP tracking with ±buttons
// - Disposition selector
// - Conditions management
// - GM notes (never sent to players)
// - Visibility + remove quick actions
// ============================================

import { DISPOSITION_PICKED, HP_HUES, TEMP_HP_FILL, hpTier, hueColour } from '@/utils/tokenColours';
import { applyHitPointChange } from '@/utils/rules/hitPoints';
import { useState, useEffect, useCallback, useRef, useId } from 'react';
import {
  X,
  Eye,
  EyeOff,
  HelpCircle,
  Trash2,
  Upload,
  Loader2,
  Image as ImageIcon,
  Save,
  Plus,
} from 'lucide-react';
import { useCampaign } from '@/contexts/CampaignContext';
import { useToast } from '@/contexts/ToastContext';
import { apiErrorMessage, errorSummary } from '@/utils/errors';
import { saidByNotice } from '@/utils/signedOut';
import { conditionKey, conditionsOffered, effectsOffered } from '@/utils/conditions';
import { TOKEN_LIMITS } from '@/constants/tokenLimits';
import { STAT_BLOCK_LIMITS } from '@/constants/statBlockLimits';
import { useInstalledSystems } from '@/hooks/useInstalledSystems';
import { useWebSocket } from '@/contexts/WebSocketContext';
import { useTableRoll } from '@/hooks/useTableRoll';
import { fromToken, secretRoll } from '@/utils/secretRolls';
import { sightRadiusInCells } from '@/utils/storedGeometry';
import { tokenPublicName } from '@/utils/tokenDisplayName';
import { tokenControllerStanding } from '@/utils/tokenCopy';
import { creatureTemporaryHpShown } from '@/utils/temporaryHp';
import { creatureHitPointWords } from '@/game-systems/hitPointWords';
import api from '@/services/api';
import { useGameStore } from '@/stores/gameStore';
import type { Token, UpdateTokenRequest, NpcStatBlock, Asset, GameSystemChangedBroadcast } from '@/types';
import { queryClient } from '@/lib/queryClient';
import { refetchGameSystems } from '@/hooks/queries';
import { isGameSystemChanged } from '@/utils/staleCharacter';
import { StatBlockReloaded, drawnFields, statBlockDrawnWith, unsavedStatBlockLines } from './npc-stat-blocks/statBlockReload';
import { TokenType, TokenDisposition, AssetType, AssetScope } from '@/types';
import { StatBlockViewer, StatBlockEditor } from './npc-stat-blocks';
import { blankStatBlock } from './npc-stat-blocks/creatureModel';
import SignedOutNotice from '@/components/common/SignedOutNotice';
import { useUnsavedWorkGuard } from '@/hooks/useUnsavedWorkGuard';
import Button from '@/components/ui/Button';
import SlideOver, { SlideOverClose, SlideOverTitle } from '@/components/ui/SlideOver';
import AssetGrid from '@/components/assets/AssetGrid';
import TokenVisionField from './TokenVisionField';
import { STARTING_SCALE } from '@/utils/distance';
import { mapScale } from '@/utils/rules/mapGrid';
import TokenRotationField from './TokenRotationField';
import TokenSizeField from './TokenSizeField';
import RemoveTokenDialog from './RemoveTokenDialog';
import HpAmountBox from './HpAmountBox';
import { isHex, mapCells } from './map/coords';
import { createSizePlaces } from './map/sizePlaces';
import { createTokenChanges } from './map/tokenChanges';
import { assetNameFrom } from '@/utils/assetName';
import { extractAssetId } from '@/utils/assetUrl';
import { CHOICE, PICTURE_CHOSEN } from '@/components/common/choice';
import { unlessBusy } from '@/utils/unlessBusy';

/** How long typing in the stat block pauses before it is saved. */
const STAT_BLOCK_SAVE_DELAY_MS = 750;

/** What the editor says when a change to the game system drops a stat block change still waiting to be saved. */
export const STAT_BLOCK_CHANGE_DROPPED = 'The game system was changed while you were editing this stat block, so your last change was not saved. It now shows the stat block as the change left it: check your change there.';

// ============================================
// Constants
// ============================================

// The listed conditions come from utils/conditions, for the campaign's game
// system. This file used to keep its own hand-picked twelve, which left a GM
// unable to mark an NPC Deafened, Grappled or Petrified while a player
// character could be.

/** The fields of a token the quick controls change at a press. */
type QuickChanges = Pick<UpdateTokenRequest, 'hp' | 'showHpBar' | 'disposition' | 'conditions' | 'controlledBy' | 'size' | 'position' | 'rotation' | 'sightRadius'>;

// ============================================
// Props
// ============================================

interface NpcQuickEditorProps {
  token: Token;
  campaignId: string;
  mapId: string;
  onClose: () => void;
  /** The token as the server stored it, and the map it is on. */
  onTokenUpdate: (updated: Token, mapId: string) => void;
}

// ============================================
// Helpers
// ============================================

/** The conditions of a token with none, the same list at every drawing. */
const NO_CONDITIONS: string[] = [];

/** What the editor says while a token carries as many conditions as it may. */
const CONDITIONS_FULL_NOTE = `A token carries at most ${TOKEN_LIMITS.maxConditions} conditions and effects. Take one off to add another.`;

/** A condition or an effect the game system lists, lit while the token has it. */
function OfferedCondition({ name, active, onToggle, full }: {
  name: string;
  active: boolean;
  onToggle: (name: string) => void;
  /** The id of the note saying the token carries all it may, while it does; one it carries can still come off. */
  full?: string;
}) {
  const off = !active && full !== undefined;
  return (
    <button
      aria-pressed={active}
      disabled={off}
      aria-describedby={off ? full : undefined}
      onClick={() => onToggle(name)}
      className={`min-w-0 wrap-anywhere px-2 py-1 text-xs rounded-cozy border transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
        active
          ? 'border-warning-ink bg-warning/15 text-warning-ink'
          : CHOICE
      }`}
    >
      {name}
    </button>
  );
}

/** The colour of the map's HP bar at this fraction left. */
function getHpColor(pct: number): string {
  return hueColour(HP_HUES[hpTier(pct)]);
}

function getEffectiveType(token: Token): TokenType {
  if (token.type) return token.type;
  return token.characterId ? TokenType.PLAYER : TokenType.NPC;
}

// ============================================
// Component
// ============================================

export default function NpcQuickEditor({ token, campaignId, mapId, onClose, onTokenUpdate }: NpcQuickEditorProps) {
  const { campaign, viewedMap, isPreparing, refreshCurrentMap } = useCampaign();
  const { showToast } = useToast();
  const { socket } = useWebSocket();
  const tableRoll = useTableRoll(socket);
  // Drawn again when the installed game systems the page holds change: a
  // package's conditions come with its definition, which can arrive, or be
  // dropped by an update, while the editor is open.
  useInstalledSystems();

  // The token as the table holds it (the game store), which a change made
  // anywhere else reaches: another tab, a script, a player on a token they
  // control. A copy kept here hid those changes, and the next save put the
  // copy's values back over them. The prop is the token as it was opened,
  // for the moment it is not in the store.
  const liveToken = useGameStore((s) => s.tokens[token.id]);
  const current = liveToken ?? token;

  // What a refused change says and where a stored one goes; a ref, so the
  // queue made once keeps the newest, also after the editor closes.
  const answered = useRef({ onTokenUpdate, showToast });
  answered.current = { onTokenUpdate, showToast };
  const tellRefused = useCallback((err: unknown) => {
    // Say why, or the edit stays in the field looking saved. A token from
    // an earlier release can hold more than the server now accepts (notes
    // past 5,000 characters, a name past 200), and the reason names the field.
    console.error('NpcQuickEditor: failed to update token', errorSummary(err));
    if (!saidByNotice(err)) answered.current.showToast(apiErrorMessage(err) || 'Could not save that change to the token. Try again.', 'error');
  }, []);

  // Each quick control shows the GM's change at once, in place of the
  // table's value, until its save is answered: then the table's value again,
  // which is the change once stored, or what it was if refused. By token, so
  // a change still on its way is not shown on the next token opened. A
  // token's changes go one request at a time (map/tokenChanges.ts), so the
  // last press is the one stored.
  const [own, setOwn] = useState<Record<string, QuickChanges>>({});
  const [quickChanges] = useState(() => createTokenChanges<QuickChanges>({
    send: async (target, changes) => {
      const result = await api.updateToken(target.campaignId, target.mapId, target.tokenId, changes);
      // The GM, the only one this editor opens for, always gets the token back.
      if (result.token) answered.current.onTokenUpdate(result.token, target.mapId);
    },
    show: ({ tokenId }, changes) => setOwn((all) => ({ ...all, [tokenId]: { ...all[tokenId], ...changes } })),
    settled: ({ tokenId }, fields) => setOwn((all) => {
      const left = { ...all[tokenId] };
      for (const field of fields) delete left[field];
      return { ...all, [tokenId]: left };
    }),
    refused: tellRefused,
  }));
  const quickChange = useCallback((changes: QuickChanges) => {
    quickChanges.change({ campaignId, mapId, tokenId: token.id }, changes);
  }, [quickChanges, campaignId, mapId, token.id]);
  const shown = { ...current, ...own[token.id] };
  // A place goes with a new size where the page alone knows where that size
  // can stand (resizedPosition in map/coords.ts): the one it had at that size
  // since the editor opened, if it has not been moved since.
  const [placeForSize] = useState(createSizePlaces);
  const tokensMap = viewedMap?.id === mapId ? viewedMap : null;
  const onHexes = tokensMap !== null && isHex(tokensMap.gridType);
  const resize = (size: Token['size']) => {
    const position = tokensMap && placeForSize(mapCells(tokensMap), shown, size);
    quickChange(position ? { size, position } : { size });
  };
  const hp = shown.hp ?? null;
  const showHpBar = shown.showHpBar ?? false;
  const disposition = shown.disposition ?? null;
  const conditions = shown.conditions ?? NO_CONDITIONS;
  const controlledBy = shown.controlledBy ?? null;
  const controller = tokenControllerStanding(controlledBy, campaign?.memberships);

  // Typed text is the GM's from the first key until it is saved, and stays
  // in the box when the save is refused, with the reason shown. Text the
  // token has already, as another screen may have saved it, is no change to
  // it: the box follows the token again, or its text would go over a later one.
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const name = nameDraft ?? current.name;
  const liveInitiative = current.initiative !== null && current.initiative !== undefined ? String(current.initiative) : '';
  const [initiativeDraft, setInitiativeDraft] = useState<string | null>(null);
  const initiative = initiativeDraft ?? liveInitiative;
  const [notesDraft, setNotesDraft] = useState<string | null>(null);
  const notes = notesDraft ?? (current.notes ?? '');
  if (nameDraft === current.name) setNameDraft(null);
  if (initiativeDraft === liveInitiative) setInitiativeDraft(null);
  if (notesDraft === (current.notes ?? '')) setNotesDraft(null);

  // A roll from the stat block's buttons (a package creature's), as the
  // map's Roll... makes one: under the name the table may see, to the players
  // who are sent the token, and to the GM alone on a map the table is not on.
  // Resolves true for a roll made, which the stat block waits for to set a number back to its own.
  const rollFromStatBlock = (expression: string, purpose: string) =>
    tableRoll({ expression, purpose, characterName: tokenPublicName(current), ...fromToken(current.id, mapId), ...secretRoll(isPreparing, false) });

  // A condition of the GM's own, as typed.
  const [customCondition, setCustomCondition] = useState('');
  // The stat block screens are handed the campaign's own system, and read a
  // stat block as game-systems/statBlockSystem.ts says.
  const campaignSystem = campaign?.gameSystem ?? null;
  // The conditions are the campaign's system's, an installed package's among
  // them once the page holds its definition (useCampaignSystem fetches it);
  // until then, none are listed, as with no system.
  const offeredConditions = conditionsOffered(campaign?.gameSystem);
  const offeredEffects = effectsOffered(campaign?.gameSystem);
  const effectsHeadingId = useId();
  const hitPointsHeadingId = useId();
  const dispositionHeadingId = useId();
  const initiativeHeadingId = useId();
  const sizeHeadingId = useId();
  const sizeHintId = useId();
  const conditionsFullId = useId();
  const notesHeadingId = useId();
  const actionsHeadingId = useId();
  const conditionCarriedId = useId();
  const duplicateNameId = useId();
  // Hidden and obscured are shown from the table alone, never ahead of it: a
  // button saying "hidden" while every player still saw the token was worse
  // than one that waits for the save.
  const visible = current.visible;
  const obscured = current.obscured ?? false;
  const [savingVisibility, setSavingVisibility] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  // Set while the Remove confirmation is open.
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  // Whether the token has held temporary hit points since the editor opened:
  // the Temp HP box then stays, in a system without them too, so clearing
  // the value does not take the box away while it is being typed in.
  const [heldTemporaryHp, setHeldTemporaryHp] = useState(false);
  if (!heldTemporaryHp && hp !== null && hp.temp > 0) setHeldTemporaryHp(true);
  const [enableHpPrompt, setEnableHpPrompt] = useState(false);
  const [newHpMax, setNewHpMax] = useState('');
  // The stat block as typed, while it is the GM's (see the stat block saves
  // below); otherwise the table's.
  const [statBlockDraft, setStatBlockDraft] = useState<{ value: NpcStatBlock | null } | null>(null);
  const statBlock = statBlockDraft ? statBlockDraft.value : ((current.statBlock as NpcStatBlock | null | undefined) ?? null);
  // What the creature's hit points are called: the campaign's package's own word for a creature's.
  const hpWords = creatureHitPointWords(campaignSystem);
  // The stat block as the table holds it, for the first edit of a run to start from.
  const tableStatBlock = useRef<NpcStatBlock | null>(null);
  tableStatBlock.current = (current.statBlock as NpcStatBlock | null | undefined) ?? null;
  const [editingStatBlock, setEditingStatBlock] = useState(false);
  const [showCreateStatBlock, setShowCreateStatBlock] = useState(false);

  // ── Token image editing state ──
  const [showImagePicker, setShowImagePicker] = useState(false);
  // The picker grid fetches and searches the pictures itself; these are what
  // was typed into its search box, and pictures uploaded here, shown first.
  const [pictureSearch, setPictureSearch] = useState('');
  const [uploadedPictures, setUploadedPictures] = useState<Asset[]>([]);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [isSavingToCreature, setIsSavingToCreature] = useState(false);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);
  const [showDuplicateNamePrompt, setShowDuplicateNamePrompt] = useState(false);
  const [duplicateName, setDuplicateName] = useState('');
  const imageFileRef = useRef<HTMLInputElement>(null);

  const tokenType = getEffectiveType(current);
  const isNpc = tokenType === TokenType.NPC;

  // ── Stat block edits ──
  // See the stat block saves below. Declared here, as a save refused for
  // being drawn on an earlier version of the game system ends them.
  type PendingStatBlock = { statBlock: NpcStatBlock; opened: NpcStatBlock | null; drawnWith: string | undefined; edit: number };
  const pendingStatBlock = useRef<PendingStatBlock | null>(null);
  const statBlockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const statBlockSaves = useRef<Promise<void>>(Promise.resolve());
  // Counts stat block edits, so a save knows whether another came after it.
  const statBlockEdits = useRef(0);
  // The stat block a run of edits began from, as the table held it, and the definition it was drawn with.
  const draftBase = useRef<{ opened: NpcStatBlock | null; drawnWith: string | undefined } | null>(null);
  // What the GM had typed when a save was refused, or a waiting change dropped, for an update of the game system, to copy back; kept until dismissed.
  const [reloadedLines, setReloadedLines] = useState<string[] | null>(null);

  // ── Generic update helper ──
  // Answers whether the change was stored, so a control that showed it at
  // once can put itself back when it was not. A stat block save drawn on a
  // version of the game system an update has replaced is answered 409
  // GAME_SYSTEM_CHANGED: the editor reads the game systems and the map
  // again, shows the stat block as stored now, and lists what the GM had
  // changed (statBlockReload.tsx).
  const saveUpdate = useCallback(async (changes: UpdateTokenRequest, opened?: NpcStatBlock | null): Promise<boolean> => {
    try {
      const result = await api.updateToken(campaignId, mapId, token.id, changes);
      // The GM, the only one this editor opens for, always gets the token back.
      if (result.token) onTokenUpdate(result.token, mapId);
      return true;
    } catch (err) {
      if (changes.statBlock !== undefined && isGameSystemChanged(err)) {
        if (statBlockTimer.current) clearTimeout(statBlockTimer.current);
        statBlockTimer.current = null;
        pendingStatBlock.current = null;
        statBlockEdits.current += 1;
        draftBase.current = null;
        setStatBlockDraft(null);
        setReloadedLines(unsavedStatBlockLines(opened ?? null, changes.statBlock));
        void refetchGameSystems(queryClient, changes.statBlock?.gameSystem ?? null);
        void refreshCurrentMap();
        return false;
      }
      tellRefused(err);
      return false;
    }
  }, [campaignId, mapId, token.id, onTokenUpdate, tellRefused, refreshCurrentMap]);

  // ── HP adjustment ──
  const adjustHp = useCallback((delta: number) => {
    // Damage takes temporary hit points first, as a character's does.
    if (hp) quickChange({ hp: applyHitPointChange(hp, delta) });
  }, [hp, quickChange]);

  const setTempHp = useCallback((val: number) => {
    if (hp) quickChange({ hp: { ...hp, temp: Math.max(0, val) } });
  }, [hp, quickChange]);

  const enableHpTracking = useCallback(() => {
    const max = parseInt(newHpMax, 10);
    if (!max || max <= 0) return;
    setEnableHpPrompt(false);
    setNewHpMax('');
    quickChange({ hp: { current: max, max, temp: 0 }, showHpBar: true });
  }, [newHpMax, quickChange]);

  // ── Stat block ──
  // Typed into a field at a time, so it is saved once typing pauses, or at
  // once when focus leaves the stat block or the editor closes, not on every
  // keystroke: each save is followed by the whole map being sent to every
  // player again. The waiting edit carries the save for the token it was
  // made on, and saves run one after another, so the last edit is the one
  // stored.
  //
  // The typed stat block is the GM's until the last edit made is stored;
  // then the table's again, so a change from elsewhere shows.
  const flushStatBlock = useCallback(() => {
    if (statBlockTimer.current) clearTimeout(statBlockTimer.current);
    statBlockTimer.current = null;
    const pending = pendingStatBlock.current;
    if (!pending) return;
    pendingStatBlock.current = null;
    // Typed text stays in the fields when a save is refused, with the reason
    // shown, so it can be put right and saved again.
    statBlockSaves.current = statBlockSaves.current.then(async () => {
      const stored = await saveUpdate({ statBlock: pending.statBlock, ...drawnFields(pending.opened, pending.drawnWith) }, pending.opened);
      if (stored && statBlockEdits.current === pending.edit) {
        setStatBlockDraft(null);
        draftBase.current = null;
      }
    });
  }, [saveUpdate]);

  const dropPendingStatBlock = useCallback(() => {
    if (statBlockTimer.current) clearTimeout(statBlockTimer.current);
    statBlockTimer.current = null;
    pendingStatBlock.current = null;
  }, []);

  const handleStatBlockChange = useCallback((updated: NpcStatBlock) => {
    setStatBlockDraft({ value: updated });
    statBlockEdits.current += 1;
    // The first edit of a run takes the stat block as the table holds it, and the definition the editor drew it with.
    draftBase.current ??= { opened: tableStatBlock.current, drawnWith: statBlockDrawnWith(tableStatBlock.current ?? updated) };
    pendingStatBlock.current = { statBlock: updated, ...draftBase.current, edit: statBlockEdits.current };
    if (statBlockTimer.current) clearTimeout(statBlockTimer.current);
    statBlockTimer.current = setTimeout(flushStatBlock, STAT_BLOCK_SAVE_DELAY_MS);
  }, [flushStatBlock]);

  // Closing the editor, or opening it on another token, saves what is waiting.
  useEffect(() => flushStatBlock, [token.id, flushStatBlock]);

  // An administrator changed the campaign's game system, and the table reads
  // the token again as the change left it (CampaignContext): an update may
  // have written values its new version has no place for into the notes. A
  // stat block change still waiting to be saved was typed on the stat block
  // before that, and saving it would write it back over the notes, so it is
  // dropped and the GM is told.
  useEffect(() => {
    if (!socket) return;
    const handleSystemChanged = (data: GameSystemChangedBroadcast) => {
      const pending = pendingStatBlock.current;
      // A change of the game system the waiting stat block is drawn for; any other leaves it.
      if (data?.campaignId !== campaignId || pending === null || pending.statBlock.gameSystem !== data.gameSystem) return;
      dropPendingStatBlock();
      statBlockEdits.current += 1;
      draftBase.current = null;
      setStatBlockDraft(null);
      // What was dropped stays listed, to copy back where it still belongs, until the GM dismisses it.
      setReloadedLines(unsavedStatBlockLines(pending.opened, pending.statBlock));
      showToast(STAT_BLOCK_CHANGE_DROPPED, 'warning');
    };
    socket.on('gameSystem.changed', handleSystemChanged);
    return () => {
      socket.off('gameSystem.changed', handleSystemChanged);
    };
  }, [socket, campaignId, dropPendingStatBlock, showToast]);

  const handleCreateStatBlock = useCallback(async () => {
    const newBlock = blankStatBlock(campaignSystem);
    statBlockEdits.current += 1;
    const edit = statBlockEdits.current;
    setStatBlockDraft({ value: newBlock });
    setEditingStatBlock(true);
    setShowCreateStatBlock(false);
    const created = await saveUpdate({ statBlock: newBlock, ...drawnFields(null, statBlockDrawnWith(newBlock)) }, null);
    // Typing into the new block while it was being created is a later edit,
    // which stays the GM's until its own save.
    if (statBlockEdits.current !== edit) return;
    if (!created) setEditingStatBlock(false);
    setStatBlockDraft(null);
  }, [saveUpdate, campaignSystem]);

  const handleRemoveStatBlock = useCallback(async () => {
    dropPendingStatBlock();
    statBlockEdits.current += 1;
    setStatBlockDraft({ value: null });
    setEditingStatBlock(false);
    // After any stat block save still under way, so that one cannot land last.
    statBlockSaves.current = statBlockSaves.current.then(async () => { await saveUpdate({ statBlock: null }); });
    await statBlockSaves.current;
    setStatBlockDraft(null);
  }, [saveUpdate, dropPendingStatBlock]);

  // ── Token image ──
  const handleOpenImagePicker = useCallback(() => {
    setShowImagePicker(true);
  }, []);

  const handleSelectImage = useCallback(async (assetId: string) => {
    await saveUpdate({ imageUrl: assetId });
    setShowImagePicker(false);
  }, [saveUpdate]);

  const handleClearImage = useCallback(async () => {
    await saveUpdate({ imageUrl: '' });
    setShowImagePicker(false);
  }, [saveUpdate]);

  const handleImageUpload = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !campaign) return;
    e.target.value = '';

    setIsUploadingImage(true);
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
      await saveUpdate({ imageUrl: asset.id });
      setShowImagePicker(false);
    } catch (err) {
      showToast(apiErrorMessage(err) || 'Could not upload that picture. Try again.', 'error');
    } finally {
      setIsUploadingImage(false);
    }
  }, [campaign, saveUpdate, showToast]);

  // Step 1: GM clicks save — try direct update, or prompt for name if SRD
  const handleSaveImageToCreature = useCallback(async () => {
    if (!campaign || !current.creatureTemplateId || !current.imageUrl) return;
    setIsSavingToCreature(true);
    setDuplicateWarning(null);

    try {
      // Direct update works for custom creatures
      await api.updateCreature(campaign.id, current.creatureTemplateId, { imageUrl: current.imageUrl });
      setShowImagePicker(false);
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status !== 403) {
        showToast(apiErrorMessage(err) || 'Could not save the picture to the creature. Try again.', 'error');
        setIsSavingToCreature(false);
        return;
      }

      // SRD creature — fetch its name and show the name prompt
      try {
        const original = await api.getCreature(campaign.id, current.creatureTemplateId);
        setDuplicateName(original.name);

        // Check for existing duplicates to warn
        const { creatures } = await api.listCreatures(campaign.id, {
          search: original.name,
          source: 'custom',
          limit: 50,
        });
        const existingDupe = creatures.find(
          (c) => c.name.startsWith(original.name) && c.source === 'custom'
        );
        if (existingDupe) {
          setDuplicateWarning(
            `A custom copy of "${original.name}" already exists in this campaign.`
          );
        }
      } catch {
        setDuplicateName(current.name);
      }
      setShowDuplicateNamePrompt(true);
    } finally {
      setIsSavingToCreature(false);
    }
  }, [campaign, current.creatureTemplateId, current.imageUrl, current.name, showToast]);

  // Step 2: GM confirms name — duplicate, rename, set image, relink token
  const handleConfirmDuplicate = useCallback(async () => {
    if (!campaign || !current.creatureTemplateId || !current.imageUrl || !duplicateName.trim()) return;
    setIsSavingToCreature(true);

    try {
      const duplicate = await api.duplicateCreature(campaign.id, current.creatureTemplateId);
      const finalName = duplicateName.trim();
      // Update the duplicate with the chosen name and the image
      await api.updateCreature(campaign.id, duplicate.id, {
        name: finalName,
        imageUrl: current.imageUrl,
      });
      // Relink this token to the new custom creature
      await saveUpdate({ creatureTemplateId: duplicate.id });
      setShowDuplicateNamePrompt(false);
      setDuplicateWarning(null);
      setShowImagePicker(false);
    } catch (err) {
      showToast(apiErrorMessage(err) || 'Could not make a custom copy of the creature. Try again.', 'error');
    } finally {
      setIsSavingToCreature(false);
    }
  }, [campaign, current.creatureTemplateId, current.imageUrl, duplicateName, saveUpdate, showToast]);

  // ── Conditions ──
  const toggleCondition = useCallback((condition: string) => quickChange({
    conditions: conditions.includes(condition) ? conditions.filter((c) => c !== condition) : [...conditions, condition],
  }), [conditions, quickChange]);

  // A listed condition or effect is on while the token carries it in any
  // spelling (conditionKey): one typed in other capitals before it was
  // listed, or with a curly apostrophe. Pressing it takes every such
  // spelling off, so no copy is left behind.
  const carries = useCallback((name: string) => conditions.some((c) => conditionKey(c) === conditionKey(name)), [conditions]);
  const toggleListed = useCallback((name: string) => quickChange({
    conditions: carries(name) ? conditions.filter((c) => conditionKey(c) !== conditionKey(name)) : [...conditions, name],
  }), [conditions, carries, quickChange]);

  // At the most a token may carry, the server refuses one more: nothing adds
  // one, and a note says why.
  const conditionsFull = conditions.length >= TOKEN_LIMITS.maxConditions;

  // A typed condition is added once: one the lists offer, a condition or an
  // effect, takes the list's spelling, and one the token already has (in any
  // spelling) is not offered, and a line under the box says so.
  const typedCondition = customCondition.trim();
  const carriedAs = typedCondition === '' ? undefined : conditions.find((c) => conditionKey(c) === conditionKey(typedCondition));
  const canAddCondition = typedCondition !== '' && !conditionsFull && carriedAs === undefined;
  const addCustomCondition = useCallback(() => {
    if (!canAddCondition) return;
    const same = (c: string) => conditionKey(c) === conditionKey(typedCondition);
    setCustomCondition('');
    toggleCondition(offeredConditions.find(same) ?? offeredEffects.find(same) ?? typedCondition);
  }, [canAddCondition, typedCondition, offeredConditions, offeredEffects, toggleCondition]);

  // ── Name save on blur ──
  const handleNameBlur = useCallback(async () => {
    if (nameDraft === null) return;
    const trimmed = nameDraft.trim();
    if (trimmed && trimmed !== current.name && !(await saveUpdate({ name: trimmed }))) return;
    setNameDraft(null);
  }, [nameDraft, current.name, saveUpdate]);

  // ── Initiative save on blur ──
  const handleInitiativeBlur = useCallback(async () => {
    if (initiativeDraft === null) return;
    const parsed = initiativeDraft !== '' ? parseInt(initiativeDraft, 10) : null;
    if (parsed !== (current.initiative ?? null) && !(await saveUpdate({ initiative: parsed }))) return;
    setInitiativeDraft(null);
  }, [initiativeDraft, current.initiative, saveUpdate]);

  // ── Notes save on blur ──
  const handleNotesBlur = useCallback(async () => {
    if (notesDraft === null) return;
    if (notesDraft !== (current.notes ?? '') && !(await saveUpdate({ notes: notesDraft }))) return;
    setNotesDraft(null);
  }, [notesDraft, current.notes, saveUpdate]);

  // ── Signed out while typing ──
  // What is typed and not stored keeps the page where it is, and is saved
  // once the browser is signed in again.
  const signedOut = useUnsavedWorkGuard(
    nameDraft !== null || initiativeDraft !== null || notesDraft !== null || statBlockDraft !== null, { ofCampaign: true },
  );
  const wasSignedOut = useRef(signedOut);
  useEffect(() => {
    if (wasSignedOut.current && !signedOut) {
      void handleNameBlur();
      void handleInitiativeBlur();
      void handleNotesBlur();
      if (statBlockDraft?.value && pendingStatBlock.current === null) handleStatBlockChange(statBlockDraft.value);
    }
    wasSignedOut.current = signedOut;
  }, [signedOut, handleNameBlur, handleInitiativeBlur, handleNotesBlur, handleStatBlockChange, statBlockDraft]);

  // ── Visibility toggle ──
  // Shown from the store, so the button changes when the save is stored and
  // not before; it waits meanwhile.
  const toggleVisible = useCallback(async () => {
    setSavingVisibility(true);
    await saveUpdate({ visible: !visible });
    setSavingVisibility(false);
  }, [visible, saveUpdate]);

  // ── Identity toggle ──
  const toggleObscured = useCallback(async () => {
    setSavingVisibility(true);
    await saveUpdate({ obscured: !obscured });
    setSavingVisibility(false);
  }, [obscured, saveUpdate]);

  // ── Remove token ──
  const handleRemove = useCallback(async () => {
    if (isRemoving) return;
    setConfirmingRemove(false);
    setIsRemoving(true);
    try {
      await api.deleteToken(campaignId, mapId, token.id);
      onClose();
    } catch (err) {
      showToast(apiErrorMessage(err) || 'Failed to remove the token. Try again.', 'error');
      setIsRemoving(false);
    }
  }, [campaignId, mapId, token.id, onClose, isRemoving, showToast]);

  // HP bar rendering values
  const hpPct = hp && hp.max > 0 ? Math.max(0, Math.min(1, hp.current / hp.max)) : 0;
  const hpColor = getHpColor(hpPct);

  // Opening the editor on another token starts it clean.
  useEffect(() => {
    setNameDraft(null);
    setInitiativeDraft(null);
    setNotesDraft(null);
    setStatBlockDraft(null);
    setEditingStatBlock(false);
    setShowCreateStatBlock(false);
    setShowImagePicker(false);
    setDuplicateWarning(null);
    setShowDuplicateNamePrompt(false);
    setDuplicateName('');
  }, [token.id]);

  return (
    <>
    <SlideOver
      open
      onClose={onClose}
      backdropClassName="bg-black/40"
      className="max-w-sm bg-paper-white shadow-2xl overflow-y-auto flex flex-col"
    >
      {/* ── Header ── */}
      <div className="flex items-center gap-3 px-5 py-4 border-b border-moss-green/20 bg-parchment/60 sticky top-0 z-10">
        {/* Hidden file input for image upload */}
        <input
          ref={imageFileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={handleImageUpload}
        />

        {/* Token image — clickable to change */}
        <button
          onClick={handleOpenImagePicker}
          className="relative group shrink-0"
          title={current.imageUrl ? 'Change token image' : 'Add a token image'}
        >
          {current.imageUrl ? (
            <img
              src={current.imageUrl}
              alt={current.name}
              className="w-14 h-14 rounded-full object-cover border-2 border-moss-green/30"
            />
          ) : (
            // Dashed outline and an upload icon, matching the empty image
            // slot in TokenTemplateLibrary. This used to be a heart, which
            // read as "favourite" and gave no hint that the avatar is a
            // button that opens the image picker.
            <div className="w-14 h-14 rounded-full bg-stone-gray/10 border border-dashed border-stone-gray/30 flex items-center justify-center">
              <Upload className="w-5 h-5 text-stone-gray" />
            </div>
          )}
          <div className="absolute inset-0 rounded-full bg-black/0 group-hover:bg-black/50 transition-colors flex items-center justify-center">
            <ImageIcon className="w-5 h-5 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
          </div>
        </button>

        {/* The panel's name for a screen reader; the field below edits it */}
        <SlideOverTitle className="sr-only">{current.name}</SlideOverTitle>

        {/* Editable name */}
        <input
          type="text"
          value={name}
          maxLength={TOKEN_LIMITS.maxNameLength}
          aria-label="Token name"
          onChange={(e) => setNameDraft(e.target.value)}
          onBlur={handleNameBlur}
          // min-w-0 is load-bearing: a flex child defaults to min-width:auto,
          // and an <input>'s intrinsic minimum is wide enough that a long
          // token name pushed the badge and close button off the panel edge.
          className="flex-1 min-w-0 text-base font-bold text-brand-ink bg-transparent field-line px-0"
        />

        {/* Badge */}
        <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${
          tokenType === TokenType.OBJECT
            ? 'bg-stone-gray/10 text-stone-gray'
            : 'bg-moss-green/10 text-brand-ink'
        }`}>
          {tokenType === TokenType.OBJECT ? 'Object' : tokenType === TokenType.PLAYER ? 'Player' : 'NPC'}
        </span>

        {/* Close */}
        <SlideOverClose className="btn-secondary p-1.5 shrink-0" iconClassName="w-4 h-4" title="Close" />
      </div>

      {/* ── Body ── */}
      <div data-panel-end="" className="flex-1 overflow-y-auto p-5 space-y-5">
        {signedOut && (
          <SignedOutNotice
            className="mb-0"
            kept="What you typed is still here, but it can't be saved until you sign in again."
            then="then come back. It is saved by itself."
          />
        )}

        {/* ── Token Image Picker ── */}
        {showImagePicker && (
          <section className="glass-panel p-3">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-semibold text-stone-gray uppercase tracking-wide">
                Token Image
              </h3>
              <div className="flex gap-1">
                <button
                  onClick={() => imageFileRef.current?.click()}
                  disabled={isUploadingImage}
                  className="flex items-center gap-1 text-[10px] text-brand-ink hover:text-ink disabled:opacity-40 transition-colors"
                >
                  {isUploadingImage ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Upload className="w-3 h-3" />
                  )}
                  {isUploadingImage ? 'Uploading...' : 'Upload'}
                </button>
                <span className="text-ink-muted">·</span>
                <button
                  onClick={() => setShowImagePicker(false)}
                  aria-label="Cancel choosing a token image"
                  className="text-[10px] text-stone-gray hover:text-ink transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>

            <input
              type="search"
              value={pictureSearch}
              onChange={(e) => setPictureSearch(e.target.value)}
              aria-label="Search token pictures"
              placeholder="Search by name or tag"
              className="input-cozy w-full text-xs mb-2"
            />
            <AssetGrid
              type={AssetType.TOKEN}
              search={pictureSearch}
              prepend={uploadedPictures}
              // imageUrl may hold a bare id or a full /api/assets path.
              selectedId={extractAssetId(current.imageUrl)}
              onSelect={(asset) => (asset ? handleSelectImage(asset.id) : handleClearImage())}
              columns={5}
              gapClass="gap-1.5"
              maxHeightClass="max-h-40"
              leadingItem={
                <button
                  type="button"
                  aria-pressed={!current.imageUrl}
                  onClick={handleClearImage}
                  title="Use colored-letter placeholder"
                  className={`relative rounded-cozy overflow-hidden border-2 aspect-square transition-all flex items-center justify-center ${
                    !current.imageUrl
                      ? `${PICTURE_CHOSEN} bg-ink/10`
                      : 'border-field-edge hover:border-brand-ink bg-ink/5'
                  }`}
                >
                  <span className="text-sm font-bold text-ink-secondary">?</span>
                  <span className="absolute bottom-0 text-[7px] text-ink-muted">None</span>
                </button>
              }
            />

            {/* Save to creature template option */}
            {current.creatureTemplateId && current.imageUrl && (
              <div className="mt-2 space-y-1.5">
                {showDuplicateNamePrompt ? (
                  <div className="rounded-cozy border border-moss-green/30 bg-parchment/40 p-2.5 space-y-2">
                    <p className="text-[11px] text-stone-gray">
                      This is an SRD creature. A custom copy will be created in your campaign library.
                    </p>
                    {duplicateWarning && (
                      <p className="text-[11px] text-warning-ink bg-warning/10 rounded-sm px-2 py-1">
                        {duplicateWarning}
                      </p>
                    )}
                    <div>
                      <label htmlFor={duplicateNameId} className="text-[10px] text-stone-gray block mb-0.5">
                        Name for the custom creature:
                      </label>
                      <input
                        id={duplicateNameId}
                        type="text"
                        value={duplicateName}
                        maxLength={STAT_BLOCK_LIMITS.maxNameLength}
                        onChange={(e) => setDuplicateName(e.target.value)}
                        placeholder="e.g. Goblin (Forest Variant)"
                        className="input-cozy w-full text-xs"
                        autoFocus
                      />
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={unlessBusy(isSavingToCreature, handleConfirmDuplicate)}
                        aria-disabled={isSavingToCreature}
                        disabled={!duplicateName.trim()}
                        className="flex-1 py-1.5 text-[10px] rounded-cozy bg-moss-green/10 border border-moss-green/30 hover:bg-moss-green/15 text-brand-ink transition-colors font-medium disabled:opacity-40"
                      >
                        {isSavingToCreature ? (
                          <span className="flex items-center justify-center gap-1">
                            <Loader2 className="w-3 h-3 animate-spin" /> Saving...
                          </span>
                        ) : (
                          'Create & Save Image'
                        )}
                      </button>
                      <button
                        onClick={() => { setShowDuplicateNamePrompt(false); setDuplicateWarning(null); }}
                        aria-label="Cancel naming the copy"
                        className="px-3 py-1.5 text-[10px] rounded-cozy border border-moss-green/20 hover:bg-moss-green/5 text-stone-gray transition-colors"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    onClick={unlessBusy(isSavingToCreature, handleSaveImageToCreature)}
                    aria-disabled={isSavingToCreature}
                    className="w-full flex items-center justify-center gap-1.5 py-1.5 text-xs rounded-cozy border border-moss-green/30 hover:bg-moss-green/10 text-brand-ink transition-colors"
                  >
                    {isSavingToCreature ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Save className="w-3 h-3" />
                    )}
                    {isSavingToCreature ? 'Saving...' : 'Save image to creature template'}
                  </button>
                )}
              </div>
            )}
          </section>
        )}

        {/* ── HP Section (NPC only) ── */}
        {isNpc && (
          <section>
            <h3 id={hitPointsHeadingId} className="text-xs font-semibold text-stone-gray uppercase tracking-wide mb-2 wrap-anywhere">
              {hpWords.title}
            </h3>
            {hp && hp.max > 0 ? (
              <>
                {/* HP bar */}
                <div className="mb-2">
                  <div className="relative h-4 bg-ink-black/10 rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-200"
                      style={{ width: `${hpPct * 100}%`, backgroundColor: hpColor }}
                    />
                    {hp.temp > 0 && (
                      <div
                        className="absolute top-0 right-0 h-full rounded-r-full"
                        style={{
                          width: `${Math.min(1, hp.temp / hp.max) * 100}%`,
                          backgroundColor: TEMP_HP_FILL,
                        }}
                      />
                    )}
                  </div>
                  <div className="text-center text-sm font-semibold mt-1 text-ink">
                    {hp.current} / {hp.max}
                    {hp.temp > 0 && (
                      <span className="text-info-ink ml-1 text-xs">+{hp.temp} temp</span>
                    )}
                  </div>
                </div>

                {/* HP buttons */}
                <div role="group" aria-labelledby={hitPointsHeadingId} className="flex gap-1 mb-2">
                  {([-10, -5, -1] as const).map((d) => (
                    <button
                      key={d}
                      onClick={() => adjustHp(d)}
                      className="flex-1 py-1.5 text-xs rounded-cozy border border-danger/30 hover:bg-danger/10 text-danger-ink transition-colors font-medium"
                    >
                      {d}
                    </button>
                  ))}
                  {([1, 5, 10] as const).map((d) => (
                    <button
                      key={d}
                      onClick={() => adjustHp(d)}
                      className="flex-1 py-1.5 text-xs rounded-cozy border border-success/30 hover:bg-success/10 text-success-ink transition-colors font-medium"
                    >
                      +{d}
                    </button>
                  ))}
                </div>

                {/* A typed amount, applied as the buttons' change is */}
                <HpAmountBox label={token.name} words={hpWords} onApply={adjustHp} className="mb-2" />

                {/* Temp HP, where the creature's stat block keeps temporary hit points */}
                {(heldTemporaryHp || creatureTemporaryHpShown(campaign?.gameSystem, statBlock, hp)) && (
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-xs text-stone-gray w-16 shrink-0 wrap-anywhere">Temp {hpWords.short}:</span>
                    <input
                      type="number"
                      min={0}
                      aria-label={`Temp ${hpWords.short} (temporary ${hpWords.text})`}
                      value={hp.temp}
                      onChange={(e) => setTempHp(parseInt(e.target.value, 10) || 0)}
                      className="input-cozy input-cozy-number w-20 text-sm text-center"
                    />
                  </div>
                )}

                {/* Show HP to players toggle */}
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showHpBar}
                    onChange={() => quickChange({ showHpBar: !showHpBar })}
                    className="rounded-sm"
                  />
                  <span className="text-xs text-stone-gray wrap-anywhere">Show {hpWords.short} bar to players</span>
                </label>
              </>
            ) : (
              <div className="glass-panel p-3">
                <p className="text-sm text-ink italic mb-2 wrap-anywhere">No {hpWords.short} tracking</p>
                {enableHpPrompt ? (
                  <div className="flex gap-2 items-center">
                    <input
                      type="number"
                      min={1}
                      value={newHpMax}
                      onChange={(e) => setNewHpMax(e.target.value)}
                      aria-label={`Max ${hpWords.short}`}
                      placeholder={`Max ${hpWords.short}`}
                      className="input-cozy input-cozy-number text-sm w-24"
                    />
                    <Button
                      onClick={enableHpTracking}
                      className="text-xs py-1 px-3"
                    >
                      Enable
                    </Button>
                    <Button
                      onClick={() => { setEnableHpPrompt(false); setNewHpMax(''); }}
                      aria-label="Cancel adding hit points"
                      variant="secondary" className="text-xs py-1 px-2"
                    >
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <Button
                    onClick={() => setEnableHpPrompt(true)}
                    variant="secondary" className="text-xs"
                  >
                    Enable {hpWords.short} tracking
                  </Button>
                )}
              </div>
            )}
          </section>
        )}

        {/* ── Stat Block (NPC only) ── */}
        {isNpc && (
          <section>
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-xs font-semibold text-stone-gray uppercase tracking-wide">
                Stat Block
              </h3>
              {statBlock && (
                <div className="flex gap-1">
                  <button
                    onClick={() => {
                      flushStatBlock();
                      setEditingStatBlock(!editingStatBlock);
                    }}
                    className="text-[10px] text-brand-ink hover:text-ink transition-colors"
                  >
                    {editingStatBlock ? 'View' : 'Edit'}
                  </button>
                  <span className="text-ink-muted">·</span>
                  <button
                    onClick={handleRemoveStatBlock}
                    aria-label="Remove stat block"
                    className="text-[10px] text-danger-ink hover:text-danger-ink transition-colors"
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>

            <StatBlockReloaded lines={reloadedLines} onDismiss={() => setReloadedLines(null)} className="mb-2" />
            {statBlock ? (
              editingStatBlock ? (
                <div
                  className="glass-panel p-3 max-h-96 overflow-y-auto"
                  onBlur={(e) => {
                    // Focus moving between the stat block's own fields is still typing.
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) flushStatBlock();
                  }}
                >
                  <StatBlockEditor
                    statBlock={statBlock}
                    onChange={handleStatBlockChange}
                    gameSystem={campaignSystem}
                  />
                </div>
              ) : (
                <div className="glass-panel p-3 max-h-96 overflow-y-auto">
                  <StatBlockViewer
                    // A number changed on the stat block for its next roll belongs to this token alone.
                    key={current.id}
                    statBlock={statBlock}
                    tokenName={current.name}
                    gameSystem={campaignSystem}
                    onRoll={rollFromStatBlock}
                  />
                </div>
              )
            ) : (
              <div className="glass-panel p-3">
                {showCreateStatBlock ? (
                  <div className="flex gap-2 items-center">
                    <Button
                      onClick={handleCreateStatBlock}
                      className="text-xs py-1 px-3"
                    >
                      Create Blank
                    </Button>
                    <Button
                      onClick={() => setShowCreateStatBlock(false)}
                      aria-label="Cancel adding a stat block"
                      variant="secondary" className="text-xs py-1 px-2"
                    >
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <>
                    <p className="text-sm text-ink italic mb-2">No stat block</p>
                    <Button
                      onClick={() => setShowCreateStatBlock(true)}
                      variant="secondary" className="text-xs"
                    >
                      Add Stat Block
                    </Button>
                  </>
                )}
              </div>
            )}
          </section>
        )}

        {/* ── Disposition (NPC only) ── */}
        {isNpc && (
          <section>
            <h3 id={dispositionHeadingId} className="text-xs font-semibold text-stone-gray uppercase tracking-wide mb-2">
              Disposition
            </h3>
            <div role="group" aria-labelledby={dispositionHeadingId} className="flex gap-2">
              {([
                { d: TokenDisposition.FRIENDLY, label: 'Friendly', activeClass: DISPOSITION_PICKED.friendly },
                { d: TokenDisposition.NEUTRAL,  label: 'Neutral',  activeClass: DISPOSITION_PICKED.neutral },
                { d: TokenDisposition.HOSTILE,  label: 'Hostile',  activeClass: DISPOSITION_PICKED.hostile },
              ] as const).map(({ d, label, activeClass }) => (
                <button
                  key={d}
                  onClick={() => quickChange({ disposition: d })}
                  aria-pressed={disposition === d}
                  className={`flex-1 py-1.5 text-xs rounded-cozy border transition-all ${
                    disposition === d
                      ? activeClass
                      : CHOICE
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </section>
        )}

        {/* ── Initiative ── */}
        <section>
          <h3 id={initiativeHeadingId} className="text-xs font-semibold text-stone-gray uppercase tracking-wide mb-2">
            Initiative <span className="font-normal normal-case">(optional)</span>
          </h3>
          <input
            type="number"
            aria-labelledby={initiativeHeadingId}
            value={initiative}
            onChange={(e) => setInitiativeDraft(e.target.value)}
            onBlur={handleInitiativeBlur}
            placeholder="e.g. 14"
            className="input-cozy input-cozy-number w-full text-sm"
          />
        </section>

        {/* ── Darkvision (objects do not see) ── */}
        {tokenType !== TokenType.OBJECT && (
          <section>
            <h3 className="text-xs font-semibold text-stone-gray uppercase tracking-wide mb-2">Sight</h3>
            <TokenVisionField
              key={token.id}
              value={sightRadiusInCells(shown.sightRadius)}
              onCommit={(squares) => quickChange({ sightRadius: squares })}
              scale={viewedMap ? mapScale(viewedMap) : STARTING_SCALE}
            />
          </section>
        )}

        {/* ── Size ── */}
        <section>
          <h3 id={sizeHeadingId} className="text-xs font-semibold text-stone-gray uppercase tracking-wide mb-2">
            Size <span className="font-normal normal-case">(grid cells)</span>
          </h3>
          {/* Keyed, so a size of one token's own is not offered to the next, as the boxes that keep what is typed are. */}
          <TokenSizeField
            key={token.id}
            value={shown.size}
            onChange={resize}
            labelledBy={sizeHeadingId}
            describedBy={sizeHintId}
            savesAtOnce
          />
          <p id={sizeHintId} className="text-[10px] text-stone-gray mt-1">
            {onHexes
              ? 'The token stays where it stood as nearly as its new size allows, and is kept inside the map.'
              : 'The token grows up and to the right from its bottom left corner, and is kept inside the map.'}
          </p>
        </section>

        {/* ── Facing ── */}
        <section>
          <h3 className="text-xs font-semibold text-stone-gray uppercase tracking-wide mb-2">Facing</h3>
          <TokenRotationField
            key={token.id}
            value={shown.rotation}
            onCommit={(degrees) => quickChange({ rotation: degrees })}
          />
        </section>

        {/* ── Conditions ── */}
        <section>
          <h3 className="text-xs font-semibold text-stone-gray uppercase tracking-wide mb-2">
            Conditions
          </h3>

          {/* Active conditions */}
          {conditions.length > 0 && (
            <div role="group" aria-label="Conditions on this token" className="flex flex-wrap gap-1.5 mb-2">
              {conditions.map((c) => (
                <button
                  key={c}
                  onClick={() => toggleCondition(c)}
                  className="flex min-w-0 wrap-anywhere items-center gap-1 px-2 py-1 text-xs rounded-full bg-warning/15 border border-warning/30 text-warning-ink hover:bg-danger/10 hover:border-danger/30 hover:text-danger-ink transition-colors"
                >
                  {c} <X className="w-3 h-3 shrink-0" />
                </button>
              ))}
            </div>
          )}

          {/* Always there, empty until the token is full, so a screen reader
              reads the note out when it appears. */}
          <p id={conditionsFullId} role="status" className={`text-[11px] text-stone-gray italic ${conditionsFull ? 'mb-2' : ''}`}>
            {conditionsFull ? CONDITIONS_FULL_NOTE : null}
          </p>

          {/* The game system's conditions, then its effects under them */}
          {offeredConditions.length > 0 && (
            <div role="group" aria-label="Conditions" className="flex flex-wrap gap-1 mb-2">
              {offeredConditions.map((c) => (
                <OfferedCondition key={c} name={c} active={carries(c)} onToggle={toggleListed} full={conditionsFull ? conditionsFullId : undefined} />
              ))}
            </div>
          )}
          {offeredEffects.length > 0 && (
            <div role="group" aria-labelledby={effectsHeadingId} className="mb-2">
              <h4 id={effectsHeadingId} className="text-[11px] font-semibold text-stone-gray mb-1">Effects</h4>
              <div className="flex flex-wrap gap-1">
                {offeredEffects.map((c) => (
                  <OfferedCondition key={c} name={c} active={carries(c)} onToggle={toggleListed} full={conditionsFull ? conditionsFullId : undefined} />
                ))}
              </div>
            </div>
          )}

          {/* A condition of the GM's own, in any game system */}
          <form
            className="flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              addCustomCondition();
            }}
          >
            <input
              type="text"
              value={customCondition}
              onChange={(e) => setCustomCondition(e.target.value)}
              maxLength={TOKEN_LIMITS.maxConditionLength}
              placeholder={offeredConditions.length > 0 ? 'Another condition' : 'A condition, such as Frightened 2'}
              aria-label="Add a condition"
              aria-invalid={carriedAs !== undefined || undefined}
              aria-describedby={carriedAs !== undefined ? conditionCarriedId : undefined}
              className="input-cozy flex-1 min-w-0 text-xs"
            />
            <button
              type="submit"
              disabled={!canAddCondition}
              aria-label="Add condition"
              aria-describedby={conditionsFull ? conditionsFullId : undefined}
              className="px-2 py-1 text-xs rounded-cozy border border-moss-green/30 text-brand-ink hover:bg-moss-green/10 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </form>
          {carriedAs !== undefined && (
            <p id={conditionCarriedId} role="alert" className="mt-1 text-[11px] font-medium text-danger-ink wrap-anywhere">
              {`${carriedAs} is already on this token.`}
            </p>
          )}
        </section>

        {/* ── GM Notes ── */}
        <section>
          <h3 id={notesHeadingId} className="text-xs font-semibold text-stone-gray uppercase tracking-wide mb-2">
            GM Notes <span className="font-normal normal-case">(not shown to players)</span>
          </h3>
          <textarea
            aria-labelledby={notesHeadingId}
            value={notes}
            maxLength={TOKEN_LIMITS.maxNotesLength}
            onChange={(e) => setNotesDraft(e.target.value)}
            onBlur={handleNotesBlur}
            placeholder="Guard post, special abilities, loot…"
            rows={3}
            className="input-cozy w-full text-sm resize-none"
          />
        </section>

        {/* ── Controlled By ── */}
        <section>
          <h3 className="text-xs font-semibold text-stone-gray uppercase tracking-wide mb-2">
            Controlled By
          </h3>
          <select
            aria-label="Controlled By"
            value={controlledBy ?? 'none'}
            onChange={(e) => quickChange({ controlledBy: e.target.value === 'none' ? null : e.target.value })}
            className="input-cozy w-full text-sm"
          >
            <option value="none">Nobody (GM controls)</option>
            {/* A controller who is no longer a player is shown, so the
                box says who the token names, and cannot be picked again. */}
            {controller.kind === 'not a player' && controlledBy && (
              <option value={controlledBy} disabled>
                {controller.name ?? 'A former member'} (no longer a player)
              </option>
            )}
            {(campaign?.memberships ?? [])
              .filter((m) => m.role === 'PLAYER')
              .map((m) => (
                <option key={m.userId} value={m.userId}>
                  {m.user?.displayName ?? m.userId}
                </option>
              ))}
          </select>
          {controller.kind === 'player' && (
            <p className="text-[10px] text-stone-gray mt-1">
              This player can move the token on the map.
            </p>
          )}
          {controller.kind === 'not a player' && (
            <p className="text-[10px] text-warning-ink mt-1">
              {controller.name ?? 'They'} {controller.name ? 'is' : 'are'} no longer a player here, so they cannot move the token. Choose a player, or Nobody.
            </p>
          )}
        </section>

        {/* ── Quick Actions ── */}
        <section>
          <h3 id={actionsHeadingId} className="text-xs font-semibold text-stone-gray uppercase tracking-wide mb-2">
            Quick Actions
          </h3>

          <div role="group" aria-labelledby={actionsHeadingId} className="flex gap-2">
            <button
              onClick={unlessBusy(savingVisibility, toggleVisible)}
              aria-disabled={savingVisibility}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-xs rounded-cozy border transition-all ${
                visible
                  ? 'border-stone-gray/30 hover:border-stone-gray/50 text-stone-gray'
                  : 'border-moss-green/40 bg-moss-green/10 text-brand-ink font-semibold'
              }`}
            >
              {visible ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              {visible ? 'Hide from Players' : 'Show to Players'}
            </button>

            <button
              onClick={unlessBusy(savingVisibility, toggleObscured)}
              aria-disabled={savingVisibility}
              className={`flex-1 flex items-center justify-center gap-1.5 py-2 text-xs rounded-cozy border transition-all ${
                obscured
                  ? 'border-moss-green/40 bg-moss-green/10 text-brand-ink font-semibold'
                  : 'border-stone-gray/30 hover:border-stone-gray/50 text-stone-gray'
              }`}
            >
              <HelpCircle className="w-3.5 h-3.5" />
              {obscured ? 'Reveal Identity' : 'Obscure Identity'}
            </button>

            <button
              onClick={unlessBusy(isRemoving, () => setConfirmingRemove(true))}
              aria-disabled={isRemoving}
              className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs rounded-cozy border border-danger/30 hover:bg-danger/10 text-danger-ink transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {isRemoving ? 'Removing…' : 'Remove'}
            </button>
          </div>
        </section>

      </div>
    </SlideOver>
    <RemoveTokenDialog
      token={confirmingRemove ? token : null}
      hitPoints={hpWords.text}
      isLoading={isRemoving}
      onConfirm={handleRemove}
      onCancel={() => setConfirmingRemove(false)}
    />
    </>
  );
}
