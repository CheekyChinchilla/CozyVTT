/**
 * CharacterRollPicker
 * A small floating modal that lets a player pick a roll from their character sheet
 * via the right-click context menu on the Campaign Roster or a token on the map.
 *
 * Shows: Abilities (Characteristics for Horror d100) | Skills | Saving Throws | Combat,
 * or, for a character of an installed package, its sheet's rolls under the
 * titles of its sections, once the page holds the package's definition.
 * For d20 systems, and an installed package that allows advantage, also shows
 * a roll-mode selector: Normal / Advantage / Disadvantage (labelled Fortune /
 * Misfortune for Fantasy d20).
 *
 * A character of an installed package whose listed rolls read a number that
 * goes back after a roll, such as "Extra dice", has a control for each such
 * number above the rolls (RollNumberControl), for a reader the host says may
 * save the character: the rolls listed, their dice and the roll made read
 * the number shown, and it is saved to the character as it changes
 * (useRollNumbers). Left alone, the picker rolls as it did.
 *
 * While it is open it follows the character, as the sheet's window does: a
 * change made elsewhere, on the sheet in another window or by another
 * reader, shows in its rolls and its numbers as the table tells of it.
 *
 * Drawn on the body (components/ui/FloatingLayer.tsx), where the panel
 * dividers cannot take the presses on it. On the compact layout it is a
 * full-height sheet (compact/BottomSheet.tsx) with rows a finger can press,
 * which closes itself: the popover's placing and closers are off there.
 * On a computer it is a dialog named for the character, which takes the
 * keyboard's focus as it opens and gives it back as it closes.
 */

import React, { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Dices, X, ChevronDown } from 'lucide-react';
import { api } from '@/services/api';
import type { Character } from '@/types';
import {
  getCharacterRolls,
  type RollOption,
  type CharacterRolls,
} from '@/utils/characterRolls';
import { applyRollMode, getModeLabels, ROLL_MODES, systemSupportsAdvantage, type RollMode } from '@/utils/rollModes';
import { systemEntry } from '@/game-systems/registry';
import { characterInitiative } from '@/game-systems/initiativeRules';
import { useInstalledSystems } from '@/hooks/useInstalledSystems';
import { useInstalledSystem } from '@/hooks/useInstalledSystem';
import Button from '@/components/ui/Button';
import CustomRollFooter from './CustomRollFooter';
import { lastingKeys, useFocusKeptInDialog } from './rollRows';
import FloatingLayer from '@/components/ui/FloatingLayer';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { flipOntoScreen } from '@/components/ui/menu';
import { menuOpened, menuShown, whenMenuOpens } from '@/components/ui/openMenus';
import { useCompactLayout } from '@/contexts/LayoutContext';
import { useOptionalWebSocket } from '@/contexts/WebSocketContext';
import { errorSummary } from '@/utils/errors';
import { isAtLeastAsNew } from '@/utils/newestCopy';
import { BottomSheet } from '@/components/campaign/compact/BottomSheet';
import { reportReset, resetAfterRoll, type ResetOutcome } from '@/components/character-sheets/package/resetAfterRoll';
import { useRollNumbers } from '@/components/character-sheets/package/useRollNumbers';
import { useRollNumbersOffered } from '@/components/character-sheets/package/rollNumbers';
import { RollNumberControl } from '@/components/character-sheets/package/RollNumberControl';
import { packageCharacterRolls } from '@/components/character-sheets/package/rolls';
import { ownKeys } from '@/components/character-sheets/package/sheetValues';
import { useSmallMenu } from '@/hooks/useSmallMenu';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface CharacterRollPickerProps {
  /** The character whose rolls to display. Pass the full Character object OR just a characterId string. */
  character?: Character;
  /** If character is not supplied, fetch by ID */
  characterId?: string;
  /**
   * Called with the final dice expression, purpose, and the name of the
   * character the roll is for, when the player clicks a roll button.
   *
   * The name comes from here rather than from each caller because this is the
   * component that already holds the character; three call sites looking it up
   * for themselves is how the roll menu got its ownership check wrong.
   *
   * Resolves whether the roll was made, when the host can tell, so a hit die
   * is spent only for a roll that was, and a package's number that goes
   * back after a roll is set back only once it resolves true.
   *
   * `secret` is given, as true, for a roll that must go to the GM alone
   * wherever the picker was opened: a roll of a part of a package's sheet
   * for the GM. The host sends it so (secretRoll in utils/secretRolls.ts).
   */
  onRoll: (expression: string, purpose: string, characterName?: string, secret?: boolean) => void | Promise<boolean>;
  /**
   * The name to file rolls under in place of the character's. The dice log
   * goes to the whole table, so a picker opened from an obscured token passes
   * the name everyone may see; opened for the character, leave it out.
   */
  publicName?: string;
  /**
   * Called when the chosen roll spends a hit die, with the position of the
   * pool. The roll itself still goes through `onRoll`; this is the decrement.
   */
  onSpendHitDie?: (index: number) => void;
  /**
   * Roll initiative for the token this picker was opened from, sending the
   * result to the initiative tracker rather than only to the dice log.
   *
   * Omitted when initiative is not on offer — the token is not in the
   * initiative order, or this viewer is not allowed to roll for it — in which
   * case the section is not rendered at all. Whether a roll is permitted is
   * decided by the server; this only controls what is shown.
   */
  onRollInitiative?: () => void;
  /**
   * Whether the reader is the GM of the character's campaign, from the
   * campaign role: an installed package's parts for the GM alone are then
   * listed as the sheet draws them for the GM, the worked-out ones too. It
   * decides only what is listed; the server decides what the sheet holds.
   */
  readerIsGm?: boolean;
  /**
   * Whether the reader may save the character, by the host's permission
   * rule for editing it (canEditCharacter in services/permissions.ts), asked
   * of the character once it is held. A roll that read a package's number
   * that goes back after a roll sets it back with a save, and such a number
   * is changed above the rolls with a save, so only where this says yes;
   * left out, nothing is set back and no number is offered. The server
   * checks the save as it checks any.
   */
  readerMaySave?: (character: Pick<Character, 'userId'>) => boolean;
  onClose: () => void;
  /** Position (from mouse event) — picker will flip if it would overflow viewport */
  anchorX: number;
  anchorY: number;
}

// ---------------------------------------------------------------------------
// Category section
// ---------------------------------------------------------------------------

interface SectionProps {
  title: string;
  rolls: RollOption[];
  mode: RollMode;
  onRoll: (option: RollOption) => void;
  /** Rows a finger can press, in the compact layout's sheet. */
  compact?: boolean;
}

/** A roll's row; in the compact layout's sheet, 44 px tall or more. */
const ROLL_ROW = 'w-full flex items-center gap-2 px-3 py-1.5 text-sm text-stone-gray hover:bg-moss-green/10 transition-colors text-left';
const rollRow = (compact: boolean) => `${ROLL_ROW}${compact ? ' min-h-11' : ''}`;

const Section: React.FC<SectionProps> = ({ title, rolls, mode: _mode, onRoll, compact = false }) => {
  if (rolls.length === 0) return null;
  const keys = lastingKeys(rolls, (roll) => roll.key ?? roll.purpose);

  return (
    <div>
      {/* A package's section title or roll name can be one long word: it wraps in the row. */}
      <div className="px-3 py-1 text-xs font-semibold uppercase tracking-wider text-warm-gray bg-parchment/40 wrap-break-word">
        {title}
      </div>
      {rolls.map((opt, i) => (
        <button
          key={keys[i]}
          onClick={() => onRoll(opt)}
          className={rollRow(compact)}
        >
          <Dices className="w-3 h-3 text-brand-ink shrink-0" />
          <span className="flex-1 min-w-0 wrap-break-word ligatures-none">{opt.label}</span>
        </button>
      ))}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

/** What the picker says while an installed package's rolls wait for its definition. */
const DEFINITION_LOADING = 'Loading game system…';
/** What it says when the definition could not be fetched or read. */
const DEFINITION_FAILED = "This game system could not be loaded, so its rolls can't be listed.";
/** What it says when the server has no definition of it for this user. */
const DEFINITION_MISSING = "This game system isn't available here, so its rolls can't be listed.";

/**
 * The line in place of an installed package's rolls while the page fetches
 * its definition (useInstalledSystem, which shares the campaign page's
 * fetch): loading, and once the fetch has failed, why, with **Try again**
 * where trying again could help. The custom roll below still works.
 */
function DefinitionPending({ id }: { id: string }) {
  const { definitionError, definitionMissing, retryDefinition } = useInstalledSystem(id);
  if (!definitionError && !definitionMissing) {
    return (
      <div role="status" className="flex items-center justify-center py-8 text-warm-gray text-sm">
        {DEFINITION_LOADING}
      </div>
    );
  }
  return (
    <div role="alert" className="px-3 py-6 space-y-3 text-sm text-center">
      <p className="text-danger-ink wrap-anywhere">{definitionError ? DEFINITION_FAILED : DEFINITION_MISSING}</p>
      {definitionError && (
        <Button type="button" variant="secondary" size="sm" onClick={retryDefinition}>
          Try again
        </Button>
      )}
    </div>
  );
}

export default function CharacterRollPicker({
  character: initialCharacter,
  characterId,
  onRoll,
  publicName,
  onSpendHitDie,
  onRollInitiative,
  readerIsGm = false,
  readerMaySave,
  onClose,
  anchorX,
  anchorY,
}: CharacterRollPickerProps) {
  const compact = useCompactLayout();
  // Drawn again when the installed game systems the page holds change: a
  // package character's rolls, roll modes and initiative wait for its
  // package's definition, which can arrive while the picker is open.
  const installed = useInstalledSystems();
  // On a computer it is a dialog to the focus trap, which puts the focus on
  // its first control as it opens, keeps Tab inside it, closes it on Escape
  // (used up there, so the map does not also put its tool away on the same
  // press) and gives the focus back to the control that opened it. The
  // compact layout's sheet has its own.
  const pickerRef = useFocusTrap(!compact, onClose);
  const titleId = useId();
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  const [fetched, setFetched] = useState<Character | null>(initialCharacter ?? null);
  const [loading, setLoading] = useState(!initialCharacter);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<RollMode>('normal');
  const [modeOpen, setModeOpen] = useState(false);
  const modeMenuId = useId();
  const modeMenuRef = useRef<HTMLDivElement>(null);
  const modeButtonRef = useRef<HTMLButtonElement>(null);
  useSmallMenu({ open: modeOpen, menuRef: modeMenuRef, openerRef: modeButtonRef, onClose: () => setModeOpen(false) });
  // The character as a change made here was saved.
  const [saved, setSaved] = useState<Character | null>(null);
  // The character as the table last told of it while the picker is open.
  const [live, setLive] = useState<Character | null>(null);
  // What a screen reader is told a button changed, inside the dialog, which hides the rest of the page from it.
  const [said, setSaid] = useState('');

  // Fetch character if not provided
  useEffect(() => {
    if (initialCharacter) {
      setLoading(false);
      return;
    }
    if (!characterId) { setError('No character provided'); setLoading(false); return; }

    api.getCharacter(characterId)
      .then(({ character: c }) => setFetched(c))
      .catch(() => setError('Failed to load character data. Reload the page to try again.'))
      .finally(() => setLoading(false));
  }, [initialCharacter, characterId]);

  // The character passed in or fetched, as a change made here saved it, or as the table told of it, whichever is
  // newest: what every roll, its dice and the numbers offered read. A live update carries no owner, so the one
  // loaded is kept.
  const given = initialCharacter ?? fetched;
  const followed = given?.id ?? characterId;
  const newest = [saved, live].reduce<Character | null>((best, each) => (each !== null && each.id === followed && (best === null || isAtLeastAsNew(each, best)) ? each : best), given);
  const owner = given?.user;
  const character = useMemo(() => (newest === null || newest.user !== undefined || owner === undefined ? newest : { ...newest, user: owner }), [newest, owner]);

  // While it is open the picker follows its character, as the sheet's window does: a sheet changed elsewhere, in
  // another window or by another reader, is taken from `character.updated`, and when hit points change at the table
  // it reads the character again. The same event sent without a sheet, to a campaign that merely holds a token for
  // the character, is not one to read. It writes nothing. Of the copies heard, the newer by `updatedAt` is kept, and
  // only a copy of the character it follows: a read that answers once it follows another is dropped.
  const socket = useOptionalWebSocket()?.socket;
  useEffect(() => {
    if (!socket || followed === undefined) return;
    let following = true;
    const take = (heard: Character) => {
      if (!following || heard.id !== followed) return;
      setLive((held) => (held === null || held.id !== heard.id || isAtLeastAsNew(heard, held) ? heard : held));
    };
    const handleCharacterUpdate = (data: { characterId: string; character?: Character }) => {
      if (data.characterId === followed && data.character) take(data.character);
    };
    const handleHpUpdate = (data: { characterId: string }) => {
      if (data.characterId !== followed) return;
      api.getCharacter(followed)
        .then(({ character: fresh }) => take(fresh))
        .catch((failure: unknown) => console.error('Error loading the character again after an HP change:', errorSummary(failure)));
    };
    socket.on('character.updated', handleCharacterUpdate);
    socket.on('character.hp.updated', handleHpUpdate);
    return () => {
      following = false;
      socket.off('character.updated', handleCharacterUpdate);
      socket.off('character.hp.updated', handleHpUpdate);
    };
  }, [socket, followed]);

  // An installed package's numbers that go back after a roll, changed above the rolls where the reader may save the character.
  const held = systemEntry(character?.gameSystem ?? null);
  const heldPackage = held.kind === 'package' && held.definition !== null ? { id: held.id, checksum: held.checksum, definition: held.definition } : null;
  const readerSaves = character !== null && readerMaySave?.(character) === true;
  // The picker closes as it rolls, so the page says a failure (RollResetNotices).
  const heard = (outcome: ResetOutcome) => {
    if (outcome.kind === 'saved') setSaved(outcome.character);
    else reportReset(outcome);
  };
  const { data: shownData, numbers } = useRollNumbers({ character, entry: heldPackage, readerIsGm, onOutcome: readerSaves ? heard : undefined, say: setSaid });
  const heldSheet = held.kind === 'package' ? held.sheet : null;
  const rolls = useMemo<CharacterRolls | null>(
    () => {
      if (!character) return null;
      // A number changed here and not yet saved is read as it is shown.
      if (shownData !== character.data && heldPackage !== null && heldSheet !== null) return packageCharacterRolls(heldPackage.definition, heldSheet, shownData, readerIsGm);
      return getCharacterRolls(character.gameSystem, character.data, readerIsGm);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- installed is the version of the installed game systems the registry answers from: the rolls are read again when the page comes to hold the character's package
    [character, shownData, readerIsGm, installed],
  );

  // The numbers offered: those that go back after a roll that a listed roll reads, in the order the package lists
  // them. One stays offered while the picker is open, so the roll a number puts out of reach can be brought back.
  const offered = useRollNumbersOffered(heldPackage?.definition ?? null, rolls, numbers);
  const shownValues = ownKeys(shownData);
  const groupKeys = lastingKeys(rolls?.groups ?? [], (group) => group.key ?? group.title);

  // A roll that goes while the picker is open takes its row with it; the focus it held stays in the dialog.
  const noteFocus = useFocusKeptInDialog(pickerRef, !compact);

  // Position picker, flipping if needed. Before it is painted, so it is
  // shown by the frame the focus trap focuses it in: a hidden control
  // cannot take the focus.
  useLayoutEffect(() => {
    if (compact || !pickerRef.current) return;
    const rect = pickerRef.current.getBoundingClientRect();
    setPos(flipOntoScreen({ x: anchorX, y: anchorY }, rect, { width: window.innerWidth, height: window.innerHeight }));
  }, [rolls, anchorX, anchorY, compact, pickerRef]);

  // A menu on the screen while it is open, so the tap on the map that
  // closes it is not the first of a double tap to ping. Its opening closes
  // any other menu, and another's opening closes it, from after its own: a
  // long-press that opens one brings no mousedown here (openMenus.ts).
  useEffect(() => {
    menuOpened();
    return menuShown();
  }, []);
  const closeOnOtherMenu = useEffectEvent(() => onClose());
  useEffect(() => whenMenuOpens(() => closeOnOtherMenu()), []);

  // Close on click outside
  useEffect(() => {
    if (compact) return;
    const handler = (e: MouseEvent) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [pickerRef, onClose, compact]);

  const handleRollOption = (opt: RollOption) => {
    const { expression, purpose } = opt.supportsAdvantage
      ? applyRollMode(opt.expression, opt.purpose, mode, character?.gameSystem ?? null)
      : opt;

    const name = publicName ?? character?.name;
    const made = opt.secret === true ? onRoll(expression, purpose, name, true) : onRoll(expression, purpose, name);
    // Spent once the roll is made: a refused roll used to take the die
    // anyway. After the roll, so a failure to decrement cannot swallow it.
    const hitDiceIndex = opt.hitDiceIndex;
    if (hitDiceIndex !== undefined) {
      void Promise.resolve(made).then((ok) => {
        if (ok !== false) onSpendHitDie?.(hitDiceIndex);
      });
    }
    // A number that goes back after a roll is set back once the table has
    // made the roll, and only then: the host resolves true for a roll made.
    // Only for a reader the host says may save the character. The picker
    // closes now, so the page says how it went (RollResetNotices).
    // The roll read the sheet as it is shown, with a number changed here and not yet saved.
    const resets = opt.resets ?? [];
    if (resets.length > 0 && character !== null && readerSaves && heldPackage !== null) {
      const read = { id: character.id, data: shownData };
      void Promise.resolve(made).then(async (ok) => {
        if (ok === true) reportReset(await resetAfterRoll({ character: read, entry: heldPackage, resets, readerIsGm }));
      });
    }
    onClose();
  };

  const gameSystem = character?.gameSystem ?? null;
  const hasAdvantage = systemSupportsAdvantage(gameSystem);
  const modeLabels = getModeLabels(gameSystem);

  // What initiative means for this character, purely so the entry can describe
  // itself ("1d20+3", or "DEX 65" for a system that does not roll). The server
  // works the same thing out from the same shared rules when the roll is
  // actually made — this never decides the outcome. An installed package's
  // answer waits for its definition.
  const initiative = characterInitiative(gameSystem, character?.data);

  const characterName = character?.name ?? 'Character';
  // An installed package's rolls wait for its definition, which the
  // campaign page fetches (useCampaignSystem); the picker is drawn again
  // when it comes.
  const entry = systemEntry(gameSystem);
  const awaitingDefinition = entry.kind === 'package' && entry.definition === null;
  const hasAnyRolls = rolls && (
    rolls.abilities.length > 0 ||
    rolls.skills.length > 0 ||
    rolls.savingThrows.length > 0 ||
    rolls.combat.length > 0 ||
    (rolls.groups ?? []).some((group) => group.rolls.length > 0)
  );

  // Everything below the popover's header: the sheet on the compact layout
  // draws the same under its own.
  const body = (
    <>
      {/* Roll Mode Selector (d20 systems, and a package that allows advantage) */}
      {hasAdvantage && !loading && hasAnyRolls && (
        <div className="shrink-0 px-3 py-2 border-b border-moss-green/10 bg-parchment/30">
          <div className="text-xs text-warm-gray mb-1">Roll mode</div>
          <div className="relative">
            <button
              ref={modeButtonRef}
              onClick={() => setModeOpen((o) => !o)}
              aria-label={`Roll mode: ${modeLabels[mode]}`}
              aria-expanded={modeOpen}
              aria-controls={modeMenuId}
              className={`w-full flex items-center justify-between px-2 py-1.5 rounded-sm border border-moss-green/30 bg-paper/60 text-sm text-ink-secondary hover:bg-paper/80 transition-colors${compact ? ' min-h-11' : ''}`}
            >
              <span className={mode !== 'normal' ? 'text-warning-ink font-medium' : ''}>
                {modeLabels[mode]}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-warm-gray" />
            </button>
            {modeOpen && (
              <div ref={modeMenuRef} id={modeMenuId} className="focus-inside absolute left-0 right-0 mt-1 bg-paper border border-ink-muted/20 rounded-lg shadow-lg z-10">
                {ROLL_MODES.map((m) => (
                  <button
                    key={m}
                    onClick={() => { setMode(m); setModeOpen(false); }}
                    aria-pressed={mode === m}
                    className={`w-full text-left px-3 py-2 text-sm hover:bg-moss-green/10 transition-colors first:rounded-t-lg last:rounded-b-lg${compact ? ' min-h-11' : ''} ${
                      mode === m ? 'font-semibold text-brand-ink' : 'text-stone-gray'
                    }`}
                  >
                    {modeLabels[m]}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Numbers that go back after a roll, changed here for the rolls below; styled as Roll mode. */}
      {!loading && offered.length > 0 && (
        <div className="shrink-0 px-3 py-2 border-b border-moss-green/10 bg-parchment/30 space-y-2">
          {offered.map((field) => (
            <RollNumberControl key={field.id} field={field} value={shownValues.get(field.id)} onChange={(next, by) => numbers?.change(field, next, by)} failures={numbers?.failures(field)} showLabel />
          ))}
          <p role="status" aria-live="polite" className="sr-only">{said}</p>
        </div>
      )}

      {/* Content */}
      <div className={`focus-inside flex-1 min-h-0 overflow-y-auto${compact ? ' overscroll-contain' : ''}`}>
        {loading && (
          <div className="flex items-center justify-center py-8 text-warm-gray text-sm">
            Loading rolls…
          </div>
        )}

        {error && (
          <div role="alert" className="px-3 py-4 text-sm text-danger-ink text-center">{error}</div>
        )}

        {/* Initiative — offered only while this token is in the initiative
            order, and only to someone allowed to roll for it. Kept outside the
            block below so it still shows for a character whose sheet has
            nothing else rollable on it: being in a fight does not depend on
            having filled the sheet in. */}
        {!loading && !error && onRollInitiative && (
          <div className="border-b border-moss-green/10">
            <div className="px-3 py-1 text-xs font-semibold uppercase tracking-wider text-warm-gray bg-parchment/40">
              Initiative
            </div>
            <button
              onClick={() => { onRollInitiative(); onClose(); }}
              className={rollRow(compact)}
            >
              <Dices className="w-3 h-3 text-brand-ink shrink-0" />
              {/* The wording follows the system. Horror d100 ranks
                  combatants by Dexterity with no die involved, and a package
                  may take a field's number, so offering to "roll" would
                  promise something that does not happen. */}
              <span className="flex-1">
                {initiative?.kind === 'fixed' ? 'Set Initiative' : 'Roll Initiative'}
              </span>
              {initiative && (
                <span className="text-xs text-warm-gray shrink-0 ligatures-none">{initiative.label}</span>
              )}
            </button>
          </div>
        )}

        {!loading && !error && !hasAnyRolls && awaitingDefinition && gameSystem !== null && <DefinitionPending id={gameSystem} />}

        {!loading && !error && !hasAnyRolls && !awaitingDefinition && (
          <div className="px-3 py-6 text-sm text-warm-gray text-center">
            No rollable stats found for this character.
            <br />
            <span className="text-xs">Make sure the character sheet is filled in.</span>
          </div>
        )}

        {!loading && !error && rolls && (
          <div className="divide-y divide-moss-green/10">
            {/* Headed as the sheet names them: a Horror d100 sheet has characteristics. */}
            <Section title={entry.abilitiesTitle} rolls={rolls.abilities} mode={mode} onRoll={handleRollOption} compact={compact} />
            <Section title="Skills" rolls={rolls.skills} mode={mode} onRoll={handleRollOption} compact={compact} />
            {rolls.savingThrows.length > 0 && (
              <Section title="Saving Throws" rolls={rolls.savingThrows} mode={mode} onRoll={handleRollOption} compact={compact} />
            )}
            <Section title="Combat" rolls={rolls.combat} mode={mode} onRoll={handleRollOption} compact={compact} />
            <Section title="Hit Dice" rolls={rolls.hitDice} mode={mode} onRoll={handleRollOption} compact={compact} />
            {/* An installed package's rolls, under its sections' titles, which are drawn as text. */}
            {(rolls.groups ?? []).map((group, index) => (
              <Section key={groupKeys[index]} title={group.title} rolls={group.rolls} mode={mode} onRoll={handleRollOption} compact={compact} />
            ))}
          </div>
        )}
      </div>

      {/* Not everything a character rolls comes off the sheet. Pinned below the
          list rather than inside it, so it is reachable without scrolling past
          a long skill list — the same place the creature picker keeps it.

          Only shown once the character has loaded: the roll is filed under
          their name, and there is nothing to file it under until then. */}
      {!loading && !error && character && (
        <CustomRollFooter
          key={character.id}
          compact={compact}
          onRoll={(expression, purpose) => onRoll(expression, purpose, publicName ?? character.name)}
          onRolled={onClose}
        />
      )}
    </>
  );

  if (compact) {
    return (
      <BottomSheet open title={`Roll for ${characterName}`} height="full" onClose={onClose}>
        <div className="flex h-full min-h-0 flex-col">{body}</div>
      </BottomSheet>
    );
  }

  return (
    <FloatingLayer>
      <div
        ref={pickerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onFocus={noteFocus}
        className="fixed z-60 bg-soft-cream border-2 border-moss-green/30 rounded-lg shadow-2xl overflow-hidden flex flex-col focus:outline-hidden"
        style={{
          left:       pos ? pos.x : anchorX,
          top:        pos ? pos.y : anchorY,
          visibility: pos ? 'visible' : 'hidden',
          minWidth:   240,
          maxWidth:   300,
          maxHeight:  520,
        }}
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between px-3 py-2 bg-moss-green/10 border-b border-moss-green/20">
          <div className="flex items-center gap-2">
            <Dices className="w-4 h-4 text-brand-ink" />
            <span id={titleId} className="text-sm font-semibold text-stone-gray truncate">
              Roll for {characterName}
            </span>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="p-0.5 touch-target inline-flex items-center justify-center rounded-sm hover:bg-moss-green/10 transition-colors">
            <X className="w-4 h-4 text-warm-gray" aria-hidden="true" />
          </button>
        </div>

        {body}
      </div>
    </FloatingLayer>
  );
}
