// ============================================
// The message that gives a roll's result to the person who made it, one at a
// time: a new one takes the place of the last, wherever each was rolled. Every
// other message stacks. Whether the roll needs one is its hook's to say
// (useTableRoll.ts).
// ============================================

import { useCallback } from 'react';
import { useToast } from '@/contexts/ToastContext';

/** How long the message stays. */
export const ROLL_MESSAGE_MS = 4000;

/** The last one given, by its id, gone by now or not. */
let last: string | undefined;

/** Gives `label: result`, marked as secret where the roll is. */
export function useRollMessage(): (label: string, result: string, secret?: boolean) => void {
  const { showToast, dismissToast } = useToast();
  return useCallback((label, result, secret) => {
    if (last) dismissToast(last);
    last = showToast(`${label}: ${result}${secret ? ' (secret)' : ''}`, 'info', ROLL_MESSAGE_MS);
  }, [showToast, dismissToast]);
}
