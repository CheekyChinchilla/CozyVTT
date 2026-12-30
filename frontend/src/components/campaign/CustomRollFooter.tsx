import { useEffect, useRef, useState, KeyboardEvent } from 'react';
import { Plus } from 'lucide-react';
import KeptWhileSignedOut from '@/components/common/KeptWhileSignedOut';
import { diceExpressionProblem } from '@/utils/diceExpression';
import { MAX_EXPRESSION_LENGTH } from '@/utils/dice-parser';
import { MAX_ROLL_PURPOSE_LENGTH } from '@/constants/diceLimits';
import { isSignedOut } from '@/services/signInEnded';
import socketClient from '@/services/socket';

interface CustomRollFooterProps {
  /**
   * Called with a validated expression and the label to file the roll under.
   *
   * The caller decides *who* the roll is for — a token's name, a character's —
   * so this stays the same control in both pickers. Resolves whether the
   * table made the roll, where it says.
   */
  onRoll: (expression: string, purpose: string) => void | Promise<boolean>;
  /** The roll was made: the menu closes. Refused, it stays, with what was typed. */
  onRolled?: () => void;
  /** Boxes and Roll a finger can press, 44 px tall, in the compact layout's picker sheets. */
  compact?: boolean;
}

/**
 * A free-form roll, pinned below whatever list a picker is showing.
 *
 * Not everything a table rolls comes off a sheet or a stat block: a falling
 * rock, a GM's improvised save, a homebrew effect. The creature picker had
 * this and the character picker did not, so a player's only route was the
 * dice panel on another tab — which files the roll under their own name
 * rather than their character's.
 */
export default function CustomRollFooter({ onRoll, onRolled, compact = false }: CustomRollFooterProps) {
  const tall = compact ? ' min-h-11' : '';
  const [expression, setExpression] = useState('');
  const [label, setLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [rolling, setRolling] = useState(false);
  // An answer that comes once the menu is gone closes nothing opened since.
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => { shown.current = false; };
  }, []);

  const submit = () => {
    if (rolling) return;
    const expr = expression.trim();
    if (!expr) { setError('Enter a dice expression'); return; }
    const problem = diceExpressionProblem(expr);
    if (problem) { setError(problem); return; }
    // Not sent, for the reason the notice above gives.
    if (isSignedOut() && !socketClient.isAtTable()) return;
    const made = onRoll(expr, label.trim() || 'Custom Roll');
    if (!made) {
      onRolled?.();
      return;
    }
    setRolling(true);
    void made.then((ok) => {
      if (!shown.current) return;
      setRolling(false);
      if (ok) onRolled?.();
    });
  };

  const onEnter = (e: KeyboardEvent<HTMLInputElement>) => {
    // Enter while an input method is composing confirms the candidate.
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) submit();
  };

  return (
    <div className="shrink-0 border-t border-moss-green/20 bg-parchment/30 px-3 py-2 space-y-1.5">
      <div className="text-xs font-semibold uppercase tracking-wider text-warm-gray">
        Custom Roll
      </div>
      <KeptWhileSignedOut
        className="mb-0"
        typed={expression.trim() !== '' || label.trim() !== ''}
        ofCampaign
        kept="What you typed is still here, but it can't be rolled until you sign in again."
        then="then come back and press Roll."
      />
      <div className="flex gap-1.5">
        {/* TODO(ui): the two boxes have placeholders and no labels, so a screen reader names neither once one is typed in; each needs a label (aria-label or a visible one). */}
        <input
          type="text"
          value={expression}
          maxLength={MAX_EXPRESSION_LENGTH}
          onChange={(e) => { setExpression(e.target.value); setError(null); }}
          onKeyDown={onEnter}
          placeholder="e.g. 2d6+3"
          className={`input-cozy ligatures-none flex-1 text-xs py-1${tall}`}
        />
        <button
          onClick={submit}
          aria-disabled={rolling}
          className={`flex items-center gap-1 px-2 py-1 text-xs rounded-cozy bg-moss-green/10 text-brand-ink border border-moss-green/30 hover:bg-moss-green/15 transition-colors${tall}`}
          title="Roll"
        >
          <Plus className="w-3 h-3" /> Roll
        </button>
      </div>
      <input
        type="text"
        value={label}
        maxLength={MAX_ROLL_PURPOSE_LENGTH}
        onChange={(e) => setLabel(e.target.value)}
        onKeyDown={onEnter}
        placeholder="Label (optional, e.g. Fireball Damage)"
        className={`input-cozy w-full text-xs py-1${tall}`}
      />
      {error && <div role="alert" className="text-[10px] text-danger-ink ligatures-none">{error}</div>}
    </div>
  );
}
