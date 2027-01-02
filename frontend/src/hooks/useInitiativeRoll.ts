// ============================================
// Rolling a token's initiative, from the map's Roll... and the tracker
//
// The server works out what is rolled, or whether anything is: some systems
// set a number with no dice. It answers with no acknowledgement. The person
// who rolled hears the dice as `dice.rolled`, where any were thrown, then the
// new order as `initiative.state`; or an `error`, and no order.
// ============================================

import { useCallback } from 'react';
import { useRollMessage } from '@/hooks/useRollMessage';
import { useGameStore } from '@/stores/gameStore';
import { diceLogOnScreen, initiativeOnScreen } from '@/utils/diceLogOnScreen';
import { tokenDisplayName } from '@/utils/tokenDisplayName';
import type { CombatantEntry, CombatState, DiceRolledEvent, InitiativeRollEvent } from '@/types';
import type socketClient from '@/services/socket';

/** How long the roll's answer is waited for. */
const ANSWER_WAIT_MS = 10_000;
/** How long the new order is given to be drawn, before asking whether it can be seen. */
const DRAWN_MS = 100;
/**
 * How long an order that gives the token the number it had, with no dice
 * heard, waits for them: it may be another change's, sent before the roll was
 * made, or a number set again with no dice.
 */
const SAME_NUMBER_WAIT_MS = 1000;

/**
 * Rolls a token's initiative, and gives its name and its number in a message
 * unless the person who rolled can see it: in the initiative order, in the
 * Dice log where dice were thrown, or in the Secret Roll window. A refusal is
 * said by whoever listens for the server's errors. `userId` is that person's.
 */
export function useInitiativeRoll(socket: typeof socketClient | null | undefined, userId: string | undefined): (roll: InitiativeRollEvent) => void {
  const giveResult = useRollMessage();
  return useCallback((roll) => {
    const before = useGameStore.getState().combat.combatants.find((c) => c.tokenId === roll.tokenId)?.initiative ?? null;
    if (!socket?.emitInitiativeRoll(roll)) return;

    const own: DiceRolledEvent[] = [];
    let settling: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      clearTimeout(settling);
      clearTimeout(waiting);
      socket.off('dice.rolled', hearDice);
      socket.off('initiative.state', hearOrder);
      socket.off('error', stop);
    };
    const waiting = setTimeout(stop, ANSWER_WAIT_MS);
    /** The dice behind a number of the order. They name no token, and one of the same name may be rolled for at once. */
    const diceOf = (initiative: number) => own.find((dice) => dice.result === initiative);
    const hearDice = (dice: DiceRolledEvent) => {
      if (dice.userId === userId && dice.purpose?.endsWith(' Initiative')) own.push(dice);
    };
    const settle = (entry: CombatantEntry, initiative: number) => {
      stop();
      const dice = diceOf(initiative);
      if (initiativeOnScreen(roll.tokenId) || (dice && diceLogOnScreen())) return;
      giveResult(`${tokenDisplayName(entry)} Initiative`, String(initiative), dice);
    };
    const hearOrder = ({ combatants }: CombatState) => {
      const entry = combatants.find((c) => c.tokenId === roll.tokenId);
      if (!entry || entry.initiative === null) return;
      const { initiative } = entry;
      clearTimeout(settling);
      settling = setTimeout(() => settle(entry, initiative), initiative !== before || diceOf(initiative) ? DRAWN_MS : SAME_NUMBER_WAIT_MS);
    };
    socket.on('dice.rolled', hearDice);
    socket.on('initiative.state', hearOrder);
    socket.on('error', stop);
  }, [socket, userId, giveResult]);
}
