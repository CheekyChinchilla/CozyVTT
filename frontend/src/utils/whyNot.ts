/**
 * Why something at the table cannot be done now, as the person is told it.
 *
 * Several things can stand in the way at once, and a reason that is not the
 * one to see to sends them the wrong way: while the session is over, whose a
 * token is does not matter. So every part of the table asks here, and is
 * given the first of these that holds: they only watch, which no session
 * changes; the session is paused or has ended; nothing reaches the table; it
 * is not theirs; it is the GM's to allow.
 */

import type { ConnectionStatus } from '@/contexts/WebSocketContext';
import { canDraw, DRAW_SETTING_REFUSAL, drawRefusal, moveRefusal, type DrawingCampaign } from './drawingRules';
import { offTableReason } from './offTable';

/** What the reasons are found from. */
export interface AtTable {
  role: string | null | undefined;
  /** The session's state, where the campaign is known. */
  session: string | undefined;
  /** Why nothing reaches the table, or null while it does (whyOffTable). */
  offTable: string | null;
}

const DOWN: ReadonlySet<ConnectionStatus> = new Set(['disconnected', 'connecting', 'error']);

/** Why nothing reaches the table, or null while it does. */
export const whyOffTable = (status: ConnectionStatus, signedOut: boolean): string | null =>
  signedOut || DOWN.has(status) ? offTableReason() : null;

export const NOT_YOURS_TO_MOVE = 'Not yours to move';

/** Why this token cannot be moved now, or null where it can. `controls` is whether it is theirs. */
export function whyNotMove({ role, session, offTable }: AtTable, controls: boolean): string | null {
  return (session === undefined ? null : moveRefusal(role ?? undefined, session)) ?? offTable ?? (role === 'GM' || controls ? null : NOT_YOURS_TO_MOVE);
}

/** Why nothing can be drawn now, or null where it can. */
export function whyNotDraw({ role, session, offTable }: AtTable, campaign: Pick<DrawingCampaign, 'playersMayDraw'>): string | null {
  const now = { status: session ?? 'INACTIVE', playersMayDraw: campaign.playersMayDraw };
  if (canDraw(role ?? undefined, now)) return offTable;
  const refusal = drawRefusal(role ?? undefined, now);
  return refusal === DRAW_SETTING_REFUSAL ? offTable ?? refusal : refusal;
}

/** Why the ruler measures nothing, or null where it can: the GM's starts at any point, anyone else's at their own token. */
export function whyNotMeasure(role: AtTable['role'], hasStart: boolean): string | null {
  if (hasStart || role === 'GM') return null;
  return role === 'SPECTATOR' ? 'The ruler measures from your own token, and spectators have none' : 'Place your character token on the map to use the ruler';
}

/** Why the dice cannot be rolled at the table now, or null where they can. A pause keeps a player's roll on their own screen, which is not a refusal. */
export const whyNotRoll = ({ role, offTable }: Pick<AtTable, 'role' | 'offTable'>): string | null =>
  role === 'SPECTATOR' ? 'Spectators watch the dice; they cannot roll.' : offTable;
