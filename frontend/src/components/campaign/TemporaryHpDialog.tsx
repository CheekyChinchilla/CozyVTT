// ============================================
// TemporaryHpDialog
//
// Temporary HP... on a token's menu and on a character's in the roster: how
// many to grant, then the rule for a creature that already has some
// (utils/rules/hitPoints). Temporary hit points never add together, so it
// keeps the ones it has or takes the new ones, and the dialog asks which:
// whoever grants them chooses, the GM for the table. The cursor goes to
// Take M, and both choices carry the question, so a screen reader says it.
// A grant the page finds no rule for (an installed package updated while
// the dialog was open, whose new definition has not come yet) keeps the
// dialog open with a line saying so, to try again.
// ============================================

import { useId, useState } from 'react';
import { ShieldPlus } from 'lucide-react';
import { Button, Modal } from '@/components/ui';
import { grantTemporaryHitPoints, MAX_TEMPORARY_HIT_POINTS } from '@/utils/rules/hitPoints';
import { hitPointRules } from '@/game-systems/hitPointRules';
import type { HitPointWords } from '@/game-systems/hitPointWords';

interface TemporaryHpDialogProps {
  /** Who gets them, as this viewer may name them. */
  name: string;
  /** The temporary hit points they have now. */
  current: number;
  /** The game system whose rule decides a second grant. */
  system: string | null | undefined;
  /**
   * What the hit points are called: the words of the menu that opened it
   * (tokenHitPointWords for a token, characterHitPointWords for a
   * character), so the window says what the menu said.
   */
  words: HitPointWords;
  /** Give them `temporary` temporary hit points in place of any they have. */
  onTake: (temporary: number) => void;
  onClose: () => void;
}

/** A whole number of hit points a grant may give, or null. */
function grantedAmount(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const amount = Number(trimmed);
  return amount >= 1 && amount <= MAX_TEMPORARY_HIT_POINTS ? amount : null;
}

// Not kept here: it is one number, sent as it is entered.
export default function TemporaryHpDialog({ name, current, system, words: openedWith, onTake, onClose }: TemporaryHpDialogProps) {
  const [text, setText] = useState('');
  const [choice, setChoice] = useState<{ keep: number; take: number } | null>(null);
  const [noRule, setNoRule] = useState(false);
  const inputId = useId();
  const questionId = useId();
  const granted = grantedAmount(text);
  // The word it opened with, though the package is updated while it is open.
  const [words] = useState(openedWith);

  const take = (temporary: number) => {
    onTake(temporary);
    onClose();
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (granted === null) return;
    const grant = grantTemporaryHitPoints(current, granted, hitPointRules(system));
    setNoRule(grant === null);
    if (!grant) return;
    if (grant.keep === null) take(grant.take);
    else setChoice({ keep: grant.keep, take: grant.take });
  };

  return (
    <Modal open onClose={onClose} title={`Temporary ${words.title}`} icon={ShieldPlus} size="sm">
      {choice ? (
        <div className="space-y-4">
          <p id={questionId} className="text-sm text-stone-gray">
            {name} already has {choice.keep} temporary {words.text}. These don't add together: keep the{' '}
            {choice.keep} they have, or take the {choice.take} new ones.
          </p>
          <div className="flex items-center justify-end gap-3">
            <Button type="button" variant="secondary" className="touch-target" aria-describedby={questionId} onClick={onClose}>
              Keep {choice.keep}
            </Button>
            <Button type="button" className="touch-target" aria-describedby={questionId} autoFocus onClick={() => take(choice.take)}>
              Take {choice.take}
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <div>
            <label htmlFor={inputId} className="block text-xs font-medium text-stone-gray mb-1.5">
              Temporary {words.text} for {name}
            </label>
            <input
              id={inputId}
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_TEMPORARY_HIT_POINTS}
              step={1}
              value={text}
              onChange={(e) => setText(e.target.value)}
              autoFocus
              className="input-cozy w-full text-sm pointer-coarse:min-h-11"
            />
            {current > 0 && (
              <p className="text-xs text-warm-gray mt-1">They have {current} now.</p>
            )}
            {noRule && (
              <p role="alert" className="text-xs text-danger-ink mt-1">This game system was just updated. Try again in a moment.</p>
            )}
          </div>
          <div className="flex items-center justify-end gap-3">
            <Button type="button" variant="secondary" className="touch-target" onClick={onClose}>Cancel</Button>
            <Button type="submit" className="touch-target" disabled={granted === null}>Grant</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
