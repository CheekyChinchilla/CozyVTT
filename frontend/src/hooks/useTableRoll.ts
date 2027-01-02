// ============================================
// Rolling at the table from outside the Dice panel
// ============================================

import { useCallback } from 'react';
import { useToast } from '@/contexts/ToastContext';
import { useRollMessage } from '@/hooks/useRollMessage';
import { diceExpressionProblem } from '@/utils/diceExpression';
import { diceLogOnScreen } from '@/utils/diceLogOnScreen';
import { isNotSent } from '@/utils/offTable';
import { onlyCounts, successesWord } from '@/utils/storedRoll';
import type { DiceRolledEvent, DiceRollEvent } from '@/types';
import type socketClient from '@/services/socket';

/** How long a stored roll's result is waited for once the server has answered. */
const RESULT_WAIT_MS = 10_000;

/**
 * Hears the table's rolls from now on, and gives `say` the one stored under
 * the id `made` is told. Call it before the roll is sent: its result can
 * arrive before the server's answer, or after it. The page a roll is made on
 * gets it as `dice.rolled`, a secret one too.
 */
function hearResult(socket: typeof socketClient, say: (roll: DiceRolledEvent) => void) {
  const heard = new Map<string, DiceRolledEvent>();
  let madeId: string | null = null;
  let waiting: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(waiting);
    socket.off('dice.rolled', hear);
  };
  const sayOnceKnown = () => {
    const roll = madeId === null ? undefined : heard.get(madeId);
    if (!roll) return;
    stop();
    say(roll);
  };
  const hear = (roll: DiceRolledEvent) => {
    if (!roll.id) return;
    heard.set(roll.id, roll);
    sayOnceKnown();
  };
  socket.on('dice.rolled', hear);
  return {
    stop,
    made: (id: string) => {
      madeId = id;
      waiting = setTimeout(stop, RESULT_WAIT_MS);
      sayOnceKnown();
    },
  };
}

/**
 * Roll from a sheet, a roll picker, a stat block or the map's menus: sends
 * the roll and says in a message what became of it. Refused, or with no table
 * to roll on, the message says why. Made, it gives the roll's purpose, or its
 * expression where it has none, and its total, a roll that only counts
 * successes giving its count; that one is left out while the Dice log is in
 * sight, which shows it, and for a roll the Secret Roll window gives. Resolves true when the roll was made, so whatever it
 * pays for (a hit die) is spent only then. `socket` is the page's, or none
 * where there is no table (the Characters page).
 *
 * A roll the dice parser refuses is not sent: the server rolls by the same
 * parser and would refuse it for the same reason, which is said here. A
 * sheet hands it one when its damage is clicked and is not dice.
 */
export function useTableRoll(
  socket: typeof socketClient | null | undefined
): (roll: DiceRollEvent) => Promise<boolean> {
  const { showToast } = useToast();
  const giveResult = useRollMessage();
  // TODO(play): this sends a roll while the table is paused, and the server stores and broadcasts it, though the Dice tab keeps a paused player's roll on their screen; a paused table should treat every roll the same way.
  return useCallback(async (roll: DiceRollEvent) => {
    const refused = (reason: string) => {
      if (!isNotSent(reason)) showToast(`Roll not made: ${reason}`, 'error');
      return false;
    };
    const problem = diceExpressionProblem(roll.expression);
    if (problem !== null) return refused(problem);
    if (!socket) return refused('There is no table to roll at here.');

    const result = hearResult(socket, (rolled) => {
      if (diceLogOnScreen()) return;
      const total = onlyCounts(rolled.breakdown) ? successesWord(rolled.result) : String(rolled.result);
      giveResult(roll.purpose || roll.expression, total, rolled);
    });
    const answer = await socket.rollDice(roll);
    if (!answer.ok) {
      result.stop();
      return refused(answer.error);
    }
    result.made(answer.id);
    return true;
  }, [socket, showToast, giveResult]);
}
