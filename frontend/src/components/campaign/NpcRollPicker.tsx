/**
 * NpcRollPicker
 * GM-only floating modal that surfaces an NPC token's rollable options
 * (ability checks, saves, skills, attacks, damage) plus a free-form custom
 * roll input. Mirrors CharacterRollPicker for player-controlled tokens.
 * Drawn on the body (components/ui/FloatingLayer.tsx), where the panel
 * dividers cannot take the presses on it. On the compact layout it is a
 * full-height sheet (compact/BottomSheet.tsx) with rows a finger can press,
 * which closes itself: the popover's placing and closers are off there.
 */

import React, { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { Dices, X, ChevronDown } from 'lucide-react';
import type { Token } from '@/types';
import type { RollOption, CharacterRolls } from '@/utils/characterRolls';
import { noNpcRolls } from '@/utils/npcRolls';
import { creatureRollEntry, creatureRollModes, creatureRolls } from '@/game-systems/creatureRolls';
import { statBlockReading } from '@/game-systems/statBlockSystem';
import { STANDARD_ROLL_MODE_LABELS } from '@/game-systems/entry';
import { useInstalledSystems } from '@/hooks/useInstalledSystems';
import CustomRollFooter from './CustomRollFooter';
import FloatingLayer from '@/components/ui/FloatingLayer';
import { flipOntoScreen } from '@/components/ui/menu';
import { menuOpened, menuShown, whenMenuOpens } from '@/components/ui/openMenus';
import { useCompactLayout } from '@/contexts/LayoutContext';
import { BottomSheet } from '@/components/campaign/compact/BottomSheet';
import { tokenPublicName } from '@/utils/tokenDisplayName';
import { applyRollModeWith, ROLL_MODES, type RollMode } from '@/utils/rollModes';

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
   * with the creature rather than with whoever pressed the button.
   */
  onRoll: (expression: string, purpose: string, characterName?: string) => void;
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
  return (
    <div>
      <div className="px-3 py-1 text-xs font-semibold uppercase tracking-wider text-warm-gray bg-parchment/40 wrap-anywhere">
        {title}
      </div>
      {rolls.map((opt, i) => (
        <button
          key={i}
          onClick={() => onRoll(opt)}
          className={rollRow(compact)}
        >
          <Dices className="w-3 h-3 text-brand-ink shrink-0" />
          <span className="flex-1 min-w-0 wrap-anywhere">{opt.label}</span>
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
  const pickerRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  const [mode, setMode] = useState<RollMode>('normal');
  const [modeOpen, setModeOpen] = useState(false);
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
  const rolls: CharacterRolls = useMemo(
    () => (token.statBlock ? creatureRolls(reading, token.statBlock) : noNpcRolls()),
    [token.statBlock, reading]
  );

  const modes = creatureRollModes(reading);
  const modeLabels = modes ?? STANDARD_ROLL_MODE_LABELS;

  const hasAnyRolls =
    rolls.abilities.length > 0 ||
    rolls.skills.length > 0 ||
    rolls.savingThrows.length > 0 ||
    rolls.combat.length > 0 ||
    (rolls.groups ?? []).some((group) => group.rolls.length > 0);

  // Position picker, flipping if needed
  useEffect(() => {
    if (compact || !pickerRef.current) return;
    const rect = pickerRef.current.getBoundingClientRect();
    setPos(flipOntoScreen({ x: anchorX, y: anchorY }, rect, { width: window.innerWidth, height: window.innerHeight }));
  }, [anchorX, anchorY, hasAnyRolls, compact]);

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
  }, [onClose, compact]);

  // Close on Escape, which is used up: the map hears keys after this and
  // would otherwise also put its tool away on the same press.
  useEffect(() => {
    if (compact) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose, compact]);

  const handleRollOption = (opt: RollOption) => {
    const { expression, purpose } = opt.supportsAdvantage
      ? applyRollModeWith(opt.expression, opt.purpose, mode, modes)
      : opt;
    onRoll(expression, purpose, tokenPublicName(token));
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
              onClick={() => setModeOpen((o) => !o)}
              className={`w-full flex items-center justify-between px-2 py-1.5 rounded-sm border border-moss-green/30 bg-paper/60 text-sm text-ink-secondary hover:bg-paper/80 transition-colors${compact ? ' min-h-11' : ''}`}
            >
              <span className={mode !== 'normal' ? 'text-warning-ink font-medium' : ''}>
                {modeLabels[mode]}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-warm-gray" />
            </button>
            {modeOpen && (
              <div className="absolute left-0 right-0 mt-1 bg-paper border border-ink-muted/20 rounded-lg shadow-lg z-10">
                {ROLL_MODES.map((m) => (
                  <button
                    key={m}
                    onClick={() => { setMode(m); setModeOpen(false); }}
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

      {/* Content */}
      <div className={`flex-1 min-h-0 overflow-y-auto${compact ? ' overscroll-contain' : ''}`}>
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
            <Section title={creatureRollEntry(reading).abilitiesTitle} rolls={rolls.abilities} onRoll={handleRollOption} compact={compact} />
            <Section title="Saving Throws" rolls={rolls.savingThrows} onRoll={handleRollOption} compact={compact} />
            <Section title="Skills"        rolls={rolls.skills}       onRoll={handleRollOption} compact={compact} />
            <Section title="Combat"        rolls={rolls.combat}       onRoll={handleRollOption} compact={compact} />
            {/* Always empty for a creature — a stat block has no pool to spend —
                but listed so the two pickers show the same categories. */}
            <Section title="Hit Dice"      rolls={rolls.hitDice}      onRoll={handleRollOption} compact={compact} />
            {/* An installed package's creature rolls, under its sections' titles, which are drawn as text. */}
            {(rolls.groups ?? []).map((group, index) => (
              <Section key={index} title={group.title} rolls={group.rolls} onRoll={handleRollOption} compact={compact} />
            ))}
          </div>
        )}
      </div>

      <CustomRollFooter
        compact={compact}
        onRoll={(expression, purpose) => { onRoll(expression, purpose, tokenPublicName(token)); onClose(); }}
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
        className="fixed z-60 bg-soft-cream border-2 border-moss-green/30 rounded-lg shadow-2xl overflow-hidden flex flex-col"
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
            <span className="text-sm font-semibold text-stone-gray truncate">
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
