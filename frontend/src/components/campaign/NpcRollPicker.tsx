/**
 * NpcRollPicker
 * GM-only floating modal that surfaces an NPC token's rollable options
 * (ability checks, saves, skills, attacks, damage) plus a free-form custom
 * roll input. Mirrors CharacterRollPicker for player-controlled tokens.
 * Drawn on the body (components/ui/FloatingLayer.tsx), where the panel
 * dividers cannot take the presses on it. On the compact layout it is a
 * full-height sheet (compact/BottomSheet.tsx) with rows a finger can press,
 * which closes itself: the popover's placing and closers are off there.
 * On a computer it is a dialog named for the token, which takes the
 * keyboard's focus as it opens and gives it back as it closes.
 *
 * A creature of an installed package whose listed rolls read a number that
 * goes back after a roll, such as "Extra dice", has a control for each such
 * number above the rolls (RollNumberControl), as a character's picker has:
 * it starts at the stat block's number, the rolls listed and the roll made
 * read the number shown, and once a roll that read it is made it goes back
 * to the stat block's number. The change is held here alone and nothing is
 * written (useCreatureRollNumbers). Left alone, the picker rolls as it did.
 */

import React, { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Dices, X, ChevronDown } from 'lucide-react';
import type { Token } from '@/types';
import type { RollOption, CharacterRolls } from '@/utils/characterRolls';
import { noNpcRolls } from '@/utils/npcRolls';
import { creatureRollModes, creatureRollSections, creatureRolls } from '@/game-systems/creatureRolls';
import { statBlockReading } from '@/game-systems/statBlockSystem';
import { STANDARD_ROLL_MODE_LABELS } from '@/game-systems/entry';
import { useInstalledSystems } from '@/hooks/useInstalledSystems';
import CustomRollFooter from './CustomRollFooter';
import { lastingKeys, useFocusKeptInDialog } from './rollRows';
import FloatingLayer from '@/components/ui/FloatingLayer';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { flipOntoScreen } from '@/components/ui/menu';
import { menuOpened, menuShown, whenMenuOpens } from '@/components/ui/openMenus';
import { useCompactLayout } from '@/contexts/LayoutContext';
import { BottomSheet } from '@/components/campaign/compact/BottomSheet';
import { tokenPublicName } from '@/utils/tokenDisplayName';
import { applyRollModeWith, ROLL_MODES, type RollMode } from '@/utils/rollModes';
import { creatureSheetDefinition } from '@/utils/rules/packageCreatures';
import { RollNumberControl } from '@/components/character-sheets/package/RollNumberControl';
import { useRollNumbersOffered } from '@/components/character-sheets/package/rollNumbers';
import { isSheetObject, ownKeys } from '@/components/character-sheets/package/sheetValues';
import { useCreatureRollNumbers } from './npc-stat-blocks/useCreatureRollNumbers';
import { useSmallMenu } from '@/hooks/useSmallMenu';

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface NpcRollPickerProps {
  token: Token;
  /**
   * The campaign's game system as the campaign holds it. The stat block is
   * read as game-systems/statBlockSystem.ts says (statBlockReading): as the
   * system its label names, as this one where it names none and CozyVTT
   * ships it, and as 5E's otherwise; what it offers to roll, and in which
   * roll modes, is asked of game-systems/creatureRolls.ts with that.
   */
  gameSystem: string | null;
  /**
   * Called with the expression, purpose, and the token's name. The name used to
   * be prefixed onto the purpose because the roll had nowhere else to carry it;
   * it now travels as the roll's subject instead, so the panel heads the entry
   * with the creature rather than with whoever pressed the button. Resolves
   * true for a roll the table made, after which a number the roll read that
   * goes back after a roll is back at the stat block's.
   */
  onRoll: (expression: string, purpose: string, characterName?: string) => void | Promise<boolean>;
  onClose: () => void;
  anchorX: number;
  anchorY: number;
}

// ---------------------------------------------------------------------------
// Section
// ---------------------------------------------------------------------------

interface SectionProps {
  title: string;
  rolls: RollOption[];
  onRoll: (option: RollOption) => void;
  /** Rows a finger can press, in the compact layout's sheet. */
  compact?: boolean;
}

/** A roll's row; in the compact layout's sheet, 44 px tall or more. */
const ROLL_ROW = 'w-full flex items-center gap-2 px-3 py-1.5 text-sm text-stone-gray hover:bg-moss-green/10 transition-colors text-left';
const rollRow = (compact: boolean) => `${ROLL_ROW}${compact ? ' min-h-11' : ''}`;

const Section: React.FC<SectionProps> = ({ title, rolls, onRoll, compact = false }) => {
  if (rolls.length === 0) return null;
  const keys = lastingKeys(rolls, (roll) => roll.key ?? roll.purpose);
  return (
    <div>
      <div className="px-3 py-1 text-xs font-semibold uppercase tracking-wider text-warm-gray bg-parchment/40 wrap-anywhere">
        {title}
      </div>
      {rolls.map((opt, i) => (
        <button
          key={keys[i]}
          onClick={() => onRoll(opt)}
          className={rollRow(compact)}
        >
          <Dices className="w-3 h-3 text-brand-ink shrink-0" />
          <span className="flex-1 min-w-0 wrap-anywhere ligatures-none">{opt.label}</span>
        </button>
      ))}
    </div>
  );
};

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

export default function NpcRollPicker({
  token,
  gameSystem,
  onRoll,
  onClose,
  anchorX,
  anchorY,
}: NpcRollPickerProps) {
  const compact = useCompactLayout();
  // On a computer it is a dialog to the focus trap, which puts the focus on
  // its first control as it opens, keeps Tab inside it, closes it on Escape
  // (used up there, so the map does not also put its tool away on the same
  // press) and gives the focus back to the control that opened it. The
  // compact layout's sheet has its own.
  const pickerRef = useFocusTrap(!compact, onClose);
  // Its token is the page's, and a number changed here puts rolls in and out of reach, so its list can change while
  // it is open: each row keeps its roll (lastingKeys), and the focus a row that goes held stays in the dialog.
  const noteFocus = useFocusKeptInDialog(pickerRef, !compact);
  const titleId = useId();
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  const [mode, setMode] = useState<RollMode>('normal');
  const [modeOpen, setModeOpen] = useState(false);
  const modeMenuId = useId();
  const modeMenuRef = useRef<HTMLDivElement>(null);
  const modeButtonRef = useRef<HTMLButtonElement>(null);
  useSmallMenu({ open: modeOpen, menuRef: modeMenuRef, openerRef: modeButtonRef, onClose: () => setModeOpen(false) });
  // Drawn again when the page comes to hold an installed package's
  // definition, which its creature's rolls and roll modes wait for.
  const installed = useInstalledSystems();

  // The stat block's system decides what can be rolled from it, not just
  // how the buttons are labelled: a Horror d100 creature rolls 1d100
  // against its characteristics and skills.
  const reading = useMemo(
    () => statBlockReading(gameSystem, token.statBlock),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- installed is the version of the installed game systems the registry answers from: the stat block is read again when the page comes to hold the creature's package
    [gameSystem, token.statBlock, installed]
  );
  // A package creature's numbers that go back after a roll, changed here for the rolls below and written nowhere.
  const creature = useMemo(() => (reading.kind === 'package' ? creatureSheetDefinition(reading.entry.definition) : null), [reading]);
  // What a screen reader is told a button changed, inside the dialog, which hides the rest of the page from it.
  const [said, setSaid] = useState('');
  const { data: shownValues, numbers, rolled } = useCreatureRollNumbers({ definition: creature, values: token.statBlock?.values, say: setSaid });
  const rolls: CharacterRolls = useMemo(
    () => {
      if (!token.statBlock) return noNpcRolls();
      // A number changed here is read as it is shown.
      if (shownValues === token.statBlock.values || !isSheetObject(shownValues)) return creatureRolls(reading, token.statBlock);
      return creatureRolls(reading, { ...token.statBlock, values: { ...shownValues } });
    },
    [token.statBlock, reading, shownValues]
  );
  // The numbers offered: those that go back after a roll that a listed roll reads, in the order the package lists them.
  const offered = useRollNumbersOffered(creature, rolls, numbers);
  const shownStored = ownKeys(shownValues);

  const modes = creatureRollModes(reading);
  const modeLabels = modes ?? STANDARD_ROLL_MODE_LABELS;

  // The attacks and actions first (game-systems/creatureRolls.ts).
  const sections = creatureRollSections(reading, rolls);
  const sectionKeys = lastingKeys(sections, (section) => section.key ?? section.title);
  const hasAnyRolls = sections.length > 0;

  // Position picker, flipping if needed. Before it is painted, so it is
  // shown by the frame the focus trap focuses it in: a hidden control
  // cannot take the focus.
  useLayoutEffect(() => {
    if (compact || !pickerRef.current) return;
    const rect = pickerRef.current.getBoundingClientRect();
    setPos(flipOntoScreen({ x: anchorX, y: anchorY }, rect, { width: window.innerWidth, height: window.innerHeight }));
  }, [anchorX, anchorY, hasAnyRolls, compact, pickerRef]);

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
      ? applyRollModeWith(opt.expression, opt.purpose, mode, modes)
      : opt;
    const made = onRoll(expression, purpose, tokenPublicName(token));
    // A number the roll read that goes back after a roll is back at the stat block's once the table has made it,
    // where it still holds the number the roll read. The host takes the menu away as it closes, so nothing is
    // changed here before the answer, and a menu opened again starts from the stat block's number.
    const resets = opt.resets ?? [];
    if (resets.length > 0) {
      void Promise.resolve(made).then((ok) => {
        if (ok === true) rolled(resets, shownValues);
      });
    }
    onClose();
  };


  // Everything below the popover's header: the sheet on the compact layout
  // draws the same under its own.
  const body = (
    <>
      {/* Roll Mode Selector, where the system the stat block belongs to has modes */}
      {modes !== null && hasAnyRolls && (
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
      {offered.length > 0 && (
        <div className="shrink-0 px-3 py-2 border-b border-moss-green/10 bg-parchment/30 space-y-2">
          {offered.map((field) => (
            <RollNumberControl key={field.id} field={field} value={shownStored.get(field.id)} onChange={(next, by) => numbers?.change(field, next, by)} showLabel />
          ))}
          <p role="status" aria-live="polite" className="sr-only">{said}</p>
        </div>
      )}

      {/* Content */}
      <div className={`focus-inside flex-1 min-h-0 overflow-y-auto${compact ? ' overscroll-contain' : ''}`}>
        {!hasAnyRolls && (
          <div className="px-3 py-4 text-sm text-warm-gray text-center">
            {token.statBlock ? (
              <>
                Nothing on this stat block can be rolled.
                <br />
                <span className="text-xs">Add to it via Edit Token, or use a custom roll below.</span>
              </>
            ) : (
              <>
                No stat block on this token.
                <br />
                <span className="text-xs">Add one via Edit Token, or use a custom roll below.</span>
              </>
            )}
          </div>
        )}

        {hasAnyRolls && (
          <div className="divide-y divide-moss-green/10">
            {sections.map((section, index) => (
              <Section key={sectionKeys[index]} title={section.title} rolls={section.rolls} onRoll={handleRollOption} compact={compact} />
            ))}
          </div>
        )}
      </div>

      <CustomRollFooter
        key={token.id}
        compact={compact}
        onRoll={(expression, purpose) => onRoll(expression, purpose, tokenPublicName(token))}
        onRolled={onClose}
      />
    </>
  );

  if (compact) {
    return (
      <BottomSheet open title={`Roll for ${token.name}`} height="full" onClose={onClose}>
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
          minWidth:   260,
          maxWidth:   320,
          maxHeight:  560,
        }}
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between px-3 py-2 bg-moss-green/10 border-b border-moss-green/20">
          <div className="flex items-center gap-2">
            <Dices className="w-4 h-4 text-brand-ink" />
            <span id={titleId} className="text-sm font-semibold text-stone-gray truncate">
              Roll for {token.name}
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
