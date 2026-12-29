// ============================================
// Rolling at the table from outside the Dice panel
// ============================================

import { useCallback } from 'react';
import { useToast } from '@/contexts/ToastContext';
import { diceExpressionProblem } from '@/utils/diceExpression';
import { isNotSent } from '@/utils/offTable';
import type { DiceRollEvent } from '@/types';
import type socketClient from '@/services/socket';

/**
 * Roll from a sheet, a roll picker or the map's menus: sends the roll and,
 * when the server refuses it or there is no table to roll on, says why in a
 * message where it was made. These places used to send it and forget it.
 * Resolves true when the roll was made, so whatever it pays for (a hit die)
 * is spent only then; `onMade` is given the stored roll's id. `socket` is the page's, or none where there is no
 * table (the Characters page).
 *
 * A roll the dice parser refuses is not sent: the server rolls by the same
 * parser and would refuse it for the same reason, which is said here. A
 * sheet hands it one when its damage is clicked and is not dice.
 */
export function useTableRoll(
  socket: typeof socketClient | null | undefined
): (roll: DiceRollEvent, onMade?: (id: string) => void) => Promise<boolean> {
  const { showToast } = useToast();
  // TODO(play): this sends a roll while the table is paused, and the server stores and broadcasts it, though the Dice tab keeps a paused player's roll on their screen; a paused table should treat every roll the same way.
  return useCallback(async (roll: DiceRollEvent, onMade?: (id: string) => void) => {
    const problem = diceExpressionProblem(roll.expression);
    const answer = problem !== null
      ? { ok: false as const, error: problem }
      : socket ? await socket.rollDice(roll) : { ok: false as const, error: 'There is no table to roll at here.' };
    if (answer.ok) onMade?.(answer.id);
    else if (!isNotSent(answer.error)) showToast(`Roll not made: ${answer.error}`, 'error');
    return answer.ok;
  }, [socket, showToast]);
}
