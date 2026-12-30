/**
 * Character Sheet Viewer Modal
 */

import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { X, Shield, User as UserIcon } from 'lucide-react';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { useScrollLock } from '@/hooks/useScrollLock';
import { useAuth } from '@/contexts/AuthContext';
import { useOptionalWebSocket } from '@/contexts/WebSocketContext';
import { useTableRoll } from '@/hooks/useTableRoll';
import { useRollFeedback } from '@/hooks/useRollFeedback';
import { canEditCharacter, canEditCharacterIn, canRollAsCharacter } from '@/services/permissions';
import { api } from '@/services/api';
import type { Character, CampaignMembership, GameSystemChangedBroadcast, ListedCampaign } from '@/types';
import { gameSystemName, isBuiltInOrNoSystem } from '@/constants/game-systems';
import { systemEntry } from '@/game-systems/registry';
import { useInstalledSystems } from '@/hooks/useInstalledSystems';

// The sheet of each game system
import { renderSheetView, type SheetViewProps } from '@/game-systems/sheetWindows';
import { InstalledSystemSheet } from '../character-sheets/InstalledSystemSheet';
import { CharacterSheetErrorBoundary } from '../character-sheets/ErrorBoundary';
import { RollModeControl } from '../character-sheets/RollModeControl';
import { systemSupportsAdvantage, type RollMode } from '@/utils/rollModes';
import { secretRoll, type RolledFrom } from '@/utils/secretRolls';

// Import editor modal
import CharacterSheetEditorModal from './CharacterSheetEditorModal';
import { SHEET_SHELL_DIALOG, SHEET_SHELL_OVERLAY } from './sheetShell';
import { apiErrorMessage, errorSummary } from '@/utils/errors';
import { isAtLeastAsNew } from '@/utils/newestCopy';
import { useToast } from '@/contexts/ToastContext';
import type { ResetOutcome } from '../character-sheets/package/resetAfterRoll';

/**
 * The copy of the character the window keeps when it is handed another: the
 * newer by `updatedAt` (isAtLeastAsNew), so an answer or a live update that
 * arrives after a newer copy cannot put the sheet back. A copy without an
 * owner, as a live update is, keeps the one loaded. Every copy the window is
 * handed goes through here.
 */
function newerCopy(held: Character, handed: Character): Character {
  return isAtLeastAsNew(handed, held) ? { ...handed, user: handed.user ?? held.user } : held;
}

interface CharacterSheetViewerModalProps {
  character: Character;
  /**
   * Campaign context, when the sheet was opened from inside a campaign. Absent
   * when opened from the character gallery, where a character is always your
   * own; there `campaign`, the character's campaign as your campaign list
   * gives it, says whether you are a spectator in it and so may not edit.
   */
  campaignId?: string;
  membership?: CampaignMembership;
  campaign?: ListedCampaign | null;
  /**
   * The name rolls go under in the dice log, when the sheet was opened from a
   * token that may not be named in front of everyone. The character's name
   * otherwise.
   */
  publicName?: string;
  /**
   * Rolls from this sheet go to the GM alone: it was opened from a token on
   * a map the table is not on.
   */
  secretRolls?: boolean;
  /** The token the sheet was opened from, which each roll from it names (fromToken). */
  rolledFrom?: RolledFrom;
  onClose: () => void;
  /**
   * Called with the character as stored, each time the sheet loads it again
   * after its editor closes: after a save, or after a save refused because the
   * character had changed. For a page that keeps its own copy and has no live
   * updates to follow, such as the character gallery.
   */
  onCharacterChanged?: (character: Character) => void;
}

export default function CharacterSheetViewerModal({
  character: initialCharacter,
  campaignId: _campaignId,
  membership,
  campaign,
  publicName,
  secretRolls = false,
  rolledFrom,
  onClose,
  onCharacterChanged,
}: CharacterSheetViewerModalProps) {
  const { user } = useAuth();
  // Drawn again when the page comes to hold a package, so the header names it.
  useInstalledSystems();
  // Optional: this modal opens both from the campaign roster, where there is a
  // websocket, and from the character gallery, where there is not. Live updates
  // and click-to-roll are a bonus in the first case rather than a requirement.
  const ws = useOptionalWebSocket();
  const socket = ws?.socket;
  const tableRoll = useTableRoll(socket);
  const rollFeedback = useRollFeedback(socket);
  const { showToast } = useToast();
  const [character, setCharacter] = useState(initialCharacter);
  const [showEditor, setShowEditor] = useState(false);
  // Roll mode, for every test a click or a tap rolls on this sheet: held
  // while it is open, Normal each time it opens, and never stored.
  const [rollMode, setRollMode] = useState<RollMode>('normal');

  // The owner's name comes with the character: GET /api/characters/:id names
  // its owner to anyone who may read it. Asking GET /api/users/:id instead was
  // refused for anyone but the owner and an admin.
  const ownerName = character.userId === user?.id
    ? 'You'
    : character.user?.displayName ?? 'Unknown Player';

  // Listen for character updates via WebSocket
  useEffect(() => {
    if (!socket) return;

    const handleCharacterUpdate = (data: { characterId: string; character?: Character }) => {
      // The same event is also sent to campaigns that merely hold a token for
      // this character, and those carry no sheet — reading it is not something
      // membership of *that* campaign entitles you to. Nothing to refresh here.
      if (!data.character) return;
      if (data.characterId === character.id) {
        console.log('Character updated - refreshing viewer');
        const updated = data.character;
        setCharacter((held) => newerCopy(held, updated));
      }
    };

    // Hit points changed at the table (the roster's +/- buttons) arrive as
    // `character.hp.updated`, carrying only the numbers. The character is
    // loaded again, so the sheet shows them and an edit opened from here
    // starts from the current version.
    const handleHpUpdate = (data: { characterId: string }) => {
      if (data.characterId !== character.id) return;
      api
        .getCharacter(character.id)
        .then(({ character: fresh }) => setCharacter((held) => newerCopy(held, fresh)))
        .catch((error: unknown) => console.error('Error refreshing character after an HP change:', errorSummary(error)));
    };

    socket.on('character.updated', handleCharacterUpdate);
    socket.on('character.hp.updated', handleHpUpdate);

    return () => {
      socket.off('character.updated', handleCharacterUpdate);
      socket.off('character.hp.updated', handleHpUpdate);
    };
  }, [socket, character.id]);

  // An administrator changed the game system package the character's
  // campaign is on while the sheet is open: removing it converts the
  // character to a Flexible sheet. It is loaded again, so the sheet shown is
  // the one stored and an edit starts from it.
  const { campaignId } = character;
  useEffect(() => {
    if (!socket || campaignId === null) return;
    const handleSystemChanged = (data: GameSystemChangedBroadcast) => {
      if (data?.campaignId !== campaignId) return;
      api
        .getCharacter(character.id)
        .then(({ character: fresh }) => setCharacter((held) => newerCopy(held, fresh)))
        .catch((error: unknown) => console.error('Error refreshing character after its game system changed:', errorSummary(error)));
    };
    socket.on('gameSystem.changed', handleSystemChanged);
    return () => {
      socket.off('gameSystem.changed', handleSystemChanged);
    };
  }, [socket, character.id, campaignId]);

  // TODO(play): canEdit and canRoll read the membership of the campaign being viewed while the server checks the character's own campaign, so a token bound to another campaign's character offers a roll and an edit the server refuses; work them out from the character's own campaign.
  // Check if user can edit
  const canEdit = user
    ? (membership ? canEditCharacter(user, character, membership) : canEditCharacterIn(user, character, campaign))
    : false;
  // Reading someone else's sheet is deliberate — the server lets any campaign
  // member do it. Rolling from it is not: those are their modifiers.
  const canRoll = user ? canRollAsCharacter(user, character, membership) : false;
  // The values a Horror d100 character held before its sheet was rebuilt,
  // and a package character's values no longer on the sheet, are shown to
  // its owner and to the campaign's GM. The server sends them to every
  // reader (a package's values of parts only the GM read to the GM alone),
  // so this decides only what is shown. The role is read as
  // canEditCharacterIn reads it.
  const viewerRole = membership?.role ?? campaign?.userRole ?? campaign?.memberships?.find((m) => m.userId === user?.id)?.role;
  const showOriginalValues = character.userId === user?.id || viewerRole === 'GM';
  // An installed package's sheet draws the parts for the GM alone to the
  // campaign's GM, the ones nothing is written in yet too. The server decides
  // who is sent them; this decides only what is drawn.
  const readerIsGm = viewerRole === 'GM';
  const isGMEditingOtherCharacter =
    membership?.role === 'GM' && character.userId !== user?.id;

  // Handle edit - open editor modal
  const handleEdit = () => {
    setShowEditor(true);
  };

  // Handle editor save - refresh character data
  const handleEditorSaved = async () => {
    try {
      const { character: updatedCharacter } = await api.getCharacter(character.id);
      setCharacter((held) => newerCopy(held, updatedCharacter));
      onCharacterChanged?.(updatedCharacter);
    } catch (error) {
      console.error('Error refreshing character after save:', errorSummary(error));
      showToast('Your changes are saved, but the sheet shown could not be read again. Close it and open it to see them.', 'error');
    }
  };

  // Discards a value no longer on the sheet, and shows the sheet as the server answers it.
  const handleDiscardRetired = async (partId: string) => {
    try {
      const { character: answered } = await api.discardCharacterRetired(character.id, partId);
      setCharacter((held) => newerCopy(held, answered));
      onCharacterChanged?.(answered);
    } catch (error) {
      console.error('Error discarding a value:', errorSummary(error));
      showToast(apiErrorMessage(error) || 'The value could not be discarded. Please try again.', 'error');
    }
  };

  // Close editor modal
  const handleCloseEditor = () => {
    setShowEditor(false);
  };

  // Every open dialog hears Escape, so with the editor open over the sheet
  // the sheet leaves it to the editor.
  const modalRef = useFocusTrap(true, showEditor ? undefined : onClose);
  // The page under the window keeps still while it is open.
  useScrollLock(true);

  // Handle click-to-roll: rolls at the table, and says so when refused.
  // Named so the panel heads the entry with the character whose sheet this
  // is, not with whoever happens to be reading it.
  // The stat pressed pulses, and the result is said where the Dice log
  // cannot be seen (hooks/useRollFeedback.ts).
  // A roll of a part of a package's sheet for the GM alone is secret
  // wherever the sheet was opened (secretRoll).
  const handleRoll = (expression: string, purpose: string, secret?: boolean) => {
    rollFeedback.sent();
    return tableRoll(
      { expression, purpose, characterName: publicName ?? character.name, ...rolledFrom, ...secretRoll(secretRolls, secret) },
      (id) => rollFeedback.made(id, purpose || expression),
    );
  };

  // Passed to the sheet views only when this viewer may roll and there is a
  // table to roll at; without it the stats render as plain text. The
  // Characters page has no socket, so its sheets offer no rolls.
  const rollHandler = canRoll && socket ? handleRoll : undefined;

  // Offered wherever the sheet rolls and its system rolls a d20 twice for
  // advantage: 5E, Fantasy d20's fortune and misfortune, and an installed
  // package whose definition says its game does.
  const offersRollMode = !!rollHandler && systemSupportsAdvantage(character.gameSystem);

  // Spending follows the same rule as rolling. The server checks it again
  // (owner or GM), so this only decides whether the control is offered.
  const spendHitDie = canRoll && socket
    ? (index: number) => socket.emitHitDiceSpend({ characterId: character.id, index })
    : undefined;

  // A package sheet's roll that read a number that goes back after a roll
  // sets it back with a save of the character, and the sheet changes such a
  // number in place with a save too, so only for a reader who may save it
  // and roll from it; the server checks the save as it checks any. The sheet
  // shows the character as saved, and a failure says so.
  const afterRoll = canEdit && rollHandler ? (outcome: ResetOutcome) => {
    if (outcome.kind === 'saved') {
      const saved = outcome.character;
      setCharacter((held) => newerCopy(held, saved));
      onCharacterChanged?.(saved);
    } else if (outcome.kind === 'failed') {
      showToast(outcome.message, 'error');
    }
  } : undefined;

  // The sheet of the character's game system. An installed package's is
  // drawn once its definition is held; until then, and when it cannot be
  // had, InstalledSystemSheet shows a loading state or the data read-only.
  const renderCharacterSheet = () => {
    const sheetProps: SheetViewProps = {
      character,
      onEdit: canEdit ? handleEdit : undefined,
      onRoll: rollHandler,
      rollMode,
      onSpendHitDie: spendHitDie,
      showOriginalValues,
      readerIsGm,
      // Whoever may edit the character: its owner and the campaign's GM.
      onDiscardRetired: canEdit ? handleDiscardRetired : undefined,
      afterRoll,
    };
    if (isBuiltInOrNoSystem(character.gameSystem)) return renderSheetView(systemEntry(character.gameSystem), sheetProps);
    return <InstalledSystemSheet character={character}>{(entry) => renderSheetView(entry, sheetProps)}</InstalledSystemSheet>;
  };

  // Portaled to the body, as Modal is: it is opened inside the roster, the
  // initiative tracker and the map, where an ancestor with a transform or a
  // backdrop filter would hold a fixed overlay inside itself. On a phone, and
  // on a screen too short for a window (a phone turned sideways), it takes
  // the whole screen; from sm up it is a window.
  return (
    <>
    {createPortal(
    <div className={SHEET_SHELL_OVERLAY}>
      <div
        ref={modalRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="character-sheet-viewer-title"
        data-sheet-window=""
        className={SHEET_SHELL_DIALOG}
      >
        {/* Header. Below sm, Roll mode takes a line of its own under the name
            and the close button; from sm up it sits in the right column under
            the close button. Either way it is drawn after the close button,
            and comes after it in the document, so Tab reaches them in the
            order they are seen. */}
        <div data-sheet-shell="header" className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-3 p-3 sm:p-6 short:p-3 border-b border-moss-green/20 bg-parchment/30">
          <div className={`min-w-0 ${offersRollMode ? 'sm:row-span-2' : ''}`}>
            <div className="flex items-center gap-3 mb-2">
              <div className="p-2 rounded-full bg-moss-green/10">
                <UserIcon className="w-5 h-5 text-brand-ink" />
              </div>
              <div>
                <h2 id="character-sheet-viewer-title" className="text-2xl font-bold text-brand-ink">
                  {character.name}
                </h2>
                <div className="flex flex-wrap items-center gap-x-3 text-sm text-warm-gray">
                  <span>Player: {ownerName}</span>
                  <span>•</span>
                  <span>{gameSystemName(character.gameSystem)}</span>
                </div>
              </div>
            </div>

            {/* GM Edit Banner */}
            {isGMEditingOtherCharacter && (
              <div className="mt-3 flex items-center gap-2 px-3 py-2 bg-moss-green/10 border border-moss-green/30 rounded-lg">
                <Shield className="w-4 h-4 text-brand-ink" />
                <p className="text-sm text-brand-ink">
                  You are viewing <strong>{ownerName}'s</strong> character as GM
                </p>
              </div>
            )}
          </div>

          {/* Actions — close only. Edit lives on the sheet itself, which
              receives handleEdit as onEdit below; rendering it here as well
              produced two working Edit buttons on every character. */}
          <div className="flex items-center gap-2 justify-self-end">
            <button
              onClick={onClose}
              aria-label="Close dialog"
              className="touch-target inline-flex items-center justify-center p-2 rounded-lg hover:bg-stone-gray/10 transition-colors"
            >
              <X className="w-5 h-5 text-stone-gray" />
            </button>
          </div>

          {offersRollMode && (
            <RollModeControl
              mode={rollMode}
              onChange={setRollMode}
              gameSystem={character.gameSystem}
              className="col-span-2 sm:col-span-1 sm:col-start-2 sm:justify-self-end"
            />
          )}
        </div>

        {/* Character Sheet Content. A sheet that cannot be drawn fails here,
            inside the dialog, and not across the whole page; a new version of
            the character tries it again. Keyed on the character alone, so a
            sheet that is drawn keeps its open tab through every update. */}
        <div data-sheet-shell="content" className="relative flex-1 overflow-y-auto p-3 sm:p-6 short:p-3" onClickCapture={rollFeedback.onClickCapture}>
          <CharacterSheetErrorBoundary key={character.id} resetKey={character.updatedAt}>
            {renderCharacterSheet()}
          </CharacterSheetErrorBoundary>
        </div>

        {/* Footer: Close at its right, and at its left the message of a roll,
            two lines of which fit in it (data-toasts, index.css). */}
        <div data-sheet-shell="footer" className="flex items-center justify-end gap-3 min-h-18 p-2 sm:p-4 short:p-2 border-t border-moss-green/20 bg-parchment/30">
          <button
            onClick={onClose}
            className="touch-target px-6 py-2 rounded-lg bg-stone-gray/10 text-stone-gray hover:bg-stone-gray/20 hover:text-ink transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>,
    document.body
    )}

      {/* Character Editor Modal */}
      {showEditor && (
        <CharacterSheetEditorModal
          character={character}
          onClose={handleCloseEditor}
          onSaved={handleEditorSaved}
          readerIsGm={readerIsGm}
        />
      )}
    </>
  );
}
