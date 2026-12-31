// ============================================
// Whether a member may act on the map a socket event names, asked before the
// event waits for that map.
// ============================================

import type { Prisma } from '@prisma/client';
import { prisma } from '../config/database';
import { canReadMap } from '../services/permissions';
import { gaveUp, turnThatIsWaitedFor } from '../services/changeThatWaits';
import { MAP_TURN_LIMITS, mapChangesWaiting, withMapsLocked, type MapChange } from '../utils/mapTokens';
import { SERIALIZABLE_ATTEMPTS } from '../utils/serializable';
import { createTurnQueue, TurnNotInTime, TURN_KEPT, WAITING_AT_MOST } from '../utils/turnQueue';
import { within } from '../utils/within';
import { askSignInOf, type AuthenticatedFields, type AuthenticatedSocket } from './auth';

/** Who names a map: the campaign, the user and the role their connection has. */
export type MapMember = { campaignId: string } & Pick<AuthenticatedFields, 'userId' | 'role'> & {
  /**
   * Whether they are signed in still, which roleNow asks in the change's
   * transaction. A request's throws what it is answered instead (senderOf in
   * services/gmNow.ts). Null where it is asked elsewhere.
   */
  isSignedIn: ((db: Prisma.TransactionClient) => Promise<boolean>) | null;
};

/**
 * Who sent a live event, as the connection is when it comes: `campaignId` and
 * `role` are read from it before the handler waits, and this is called there
 * too, since how long the event has waited is counted from here
 * (askedBeforeTheWait.test.ts).
 */
export const sentOn = (socket: AuthenticatedSocket, { campaignId, role }: { campaignId: string; role: string | undefined }): MapMember => ({
  campaignId, userId: socket.userId, role, isSignedIn: askSignInOf(socket),
});

/** Why a member's event changed nothing. */
export interface EventRefusal { refused: string }

/** The answer to an event that names a map withMapLockedFor turns away: the one a map that does not exist has. */
export const NOT_THEIR_MAP: EventRefusal = { refused: 'Map not found' };

/** Whether a map is one of this member's campaign that they may read now: the GM any, anyone else the one the table is on (canReadMap). */
export async function mayActOnMap(mapId: string, { campaignId, role }: Pick<MapMember, 'campaignId' | 'role'>): Promise<boolean> {
  const map = await prisma.map.findUnique({ where: { id: mapId, campaignId }, select: { campaign: { select: { currentMapId: true } } } });
  return map !== null && canReadMap(role, mapId, map.campaign.currentMapId);
}

/** What each role may do, least first. */
const ROLES_BY_REACH: readonly (string | undefined)[] = ['SPECTATOR', 'PLAYER', 'GM'];

/**
 * The role a member's event is judged by, asked under the lock of what it
 * changes: `role`, the one it was sent with, or the one their membership says
 * now where that may do less. The seat may have been handed over, or the
 * member taken out (undefined), while the event waited. One who may do more by
 * now is judged as they were when they sent it. One who has signed out
 * meanwhile (undefined too) may do nothing.
 */
export async function roleNow(tx: Prisma.TransactionClient, { campaignId, userId, role, isSignedIn }: MapMember): Promise<string | undefined> {
  if (userId === undefined || (isSignedIn !== null && !(await isSignedIn(tx)))) return undefined;
  const membership = await tx.campaignMembership.findUnique({ where: { userId_campaignId: { userId, campaignId } }, select: { role: true } });
  if (!membership) return undefined;
  return ROLES_BY_REACH.indexOf(membership.role) < ROLES_BY_REACH.indexOf(role) ? membership.role : role;
}

/** What an event is answered on a connection that is in no campaign, and what one is whose sender has left it, been taken out or signed out while it waited. */
export const NOT_IN_CAMPAIGN = 'Not authenticated to a campaign';

/** The refusal of a sender whose role is `role` by now: `refusal`, or that they are not in the campaign any more. */
export const refusalFor = (role: string | undefined, refusal: string): string => (role === undefined ? NOT_IN_CAMPAIGN : refusal);

/**
 * The role a connection has in a campaign now, undefined once it has left it
 * or joined another. A handler asks this where it answers the connection after
 * a wait: what `socket.role` says by then may be of another campaign
 * (askedBeforeTheWait.test.ts).
 */
// Asks the connection itself: this is the question, answered in one step.
export function roleIn(socket: Pick<AuthenticatedFields, 'campaignId' | 'role'>, campaignId: string): string | undefined {
  return socket.campaignId === campaignId ? socket.role : undefined;
}

/**
 * How many times a change is judged again where what it was judged by is not
 * so any more once it is to be made, as a transaction refused for overlapping
 * another is run again (utils/serializable.ts). Someone changing it back and
 * forth would otherwise keep the change going round.
 */
export const JUDGED_AGAIN_AT_MOST = SERIALIZABLE_ATTEMPTS;

/**
 * The role an event sent as `sent` is judged by after a wait, where nothing
 * is locked: roleNow, asked of the database only where the connection says
 * something has changed.
 */
export async function roleSince(socket: AuthenticatedSocket, sent: MapMember): Promise<string | undefined> {
  if (sent.isSignedIn !== null && !(await sent.isSignedIn(prisma))) return undefined;
  return roleIn(socket, sent.campaignId) === sent.role ? sent.role : roleNow(prisma, sent);
}

/** What an event is answered whose sender has WAITING_AT_MOST waiting before it. */
export const TOO_MANY_WAITING: EventRefusal = { refused: 'You have too many requests waiting already. This one was not made: try again in a moment.' };

/** What an event is answered whose sender's turn did not come in the time it could wait, or that the server has no room for (messagesUnderWay.ts). */
export const TURN_DID_NOT_COME: EventRefusal = { refused: 'The server is busy with other requests, so this one was not made. Try again in a moment.' };

/** A turn, or that refusal once it has waited too long for it. */
async function turnOrRefused(turn: Promise<() => void>): Promise<(() => void) | EventRefusal> {
  try {
    return await turn;
  } catch (error) {
    if (error instanceof TurnNotInTime) return TURN_DID_NOT_COME;
    throw error;
  }
}

/** What becomes of an event whose sender has gone meanwhile, and hears no answer. */
const SENDER_GONE: EventRefusal = { refused: NOT_IN_CAMPAIGN };

/** Whether what a member's event came to is that it was refused. */
export const isRefused = (answer: unknown): answer is EventRefusal => typeof answer === 'object' && answer !== null && 'refused' in answer;

/** Members whose events have a map's sight worked out, by their id. */
const working = createTurnQueue();

/**
 * Work for a member's event that reads a whole map and works out what somebody
 * sees of it with the thread given back now and then (givingWay): one at a
 * time for each member. It keeps the map until it is done, and a member may
 * send dozens of such events a second: refused, with nothing done, past
 * WAITING_AT_MOST of them. `isGone` is whether nobody is there any more to
 * hear what the work is for: it is not begun then. A change is made all the
 * same, so whoever makes one gives none.
 */
export async function oneForMember<T>(userId: string | undefined, work: () => Promise<T>, isGone = () => false): Promise<T | EventRefusal> {
  const line = userId ?? '';
  if (working.waitingFor(line) >= WAITING_AT_MOST) return TOO_MANY_WAITING;
  const release = await turnOrRefused(working.turnFor(line));
  if (isRefused(release)) return release;
  const overdue = setTimeout(release, TURN_KEPT.atMostMs);
  try {
    return isGone() ? SENDER_GONE : await work();
  } finally {
    clearTimeout(overdue);
    release();
  }
}

/**
 * The line for the question of whose map it is, for each map as one campaign's
 * members name it. Events sent together ask it one after another, so they go
 * on to the map's own line in the order they came. A member of another
 * campaign waits in a line of their own campaign's, and holds up nobody here.
 */
const asking = createTurnQueue();

/** How withMapLockedFor makes a change. */
export interface MemberChange<T> extends Omit<MapChange<T>, 'holdToSender'> {
  /** For an event only the GM may send: what any other member is answered, a GM who is not one any more by the time the change is made included. */
  gmOnly?: string;
}

/** Thrown in a change of a member who may not make it any more, with what they are answered. It undoes the change. */
class NotTheirsToMake extends Error {}

/**
 * withMapsLocked, for the one map a member's event names. A map that is not
 * theirs to act on is refused as one that does not exist is, before the event
 * joins the map's line: a member of any campaign can name any map, and one
 * that waited there held up the table it belongs to. `fn` asks that again
 * under the lock, and is given the member's role as it is by then (roleNow).
 * That is asked once more when `fn` is done: one who may not make the change
 * by then is refused, and one it was judged of as another role is told that it
 * was not made, and may send it again as who they are.
 */
export async function withMapLockedFor<T>(
  mapId: string,
  member: MapMember,
  fn: (tx: Prisma.TransactionClient, role: string | undefined) => Promise<T>,
  { gmOnly, ...change }: MemberChange<T> = {},
): Promise<T | EventRefusal> {
  const until = Date.now() + MAP_TURN_LIMITS.waitMs;
  const isGm = member.role === 'GM';
  const next = await turnThatIsWaitedFor(member.userId, asking, `${member.campaignId}:${mapId}`, until, { room: mapChangesWaiting, goesAhead: isGm });
  let judgedAs: string | undefined;
  const holdToSender = async (tx: Prisma.TransactionClient): Promise<void> => {
    const role = await roleNow(tx, member);
    if (role === undefined) throw new NotTheirsToMake(NOT_IN_CAMPAIGN);
    if (gmOnly !== undefined && role !== 'GM') throw new NotTheirsToMake(gmOnly);
    if (judgedAs !== undefined && role !== judgedAs) throw gaveUp('Its sender\'s role was changed while it was made');
    judgedAs = role;
  };
  let changing: Promise<T>;
  try {
    if (!(await within(MAP_TURN_LIMITS.tellMs, 'Asking whose map it is', mayActOnMap(mapId, member)))) return NOT_THEIR_MAP;
    // Takes its place in the map's line as it is called, before the next event asks.
    changing = withMapsLocked([mapId], (tx) => fn(tx, judgedAs), { sender: member.userId, isGm, until, ...change, holdToSender });
  } finally {
    next();
  }
  return changing.catch((error: unknown) => {
    if (error instanceof NotTheirsToMake) return { refused: error.message };
    throw error;
  });
}
