/**
 * Why nothing done now reaches the table, and what a person is told of
 * something that was not sent.
 *
 * Every part of the table puts back what it drew for it and leaves the
 * telling to one place (TableRefusals), so it is said once however much was
 * tried. Where the answer has a place of its own, as in chat and the Dice
 * panel, it is said there.
 */

import { isSignedOut } from '@/services/unsavedWork';

const SIGNED_OUT = 'You are signed out';
const CONNECTION_DOWN = 'The connection to the table is down';

/** Why nothing sent now reaches the table, once it is known that nothing does. */
export const offTableReason = (): string => (isSignedOut() ? SIGNED_OUT : CONNECTION_DOWN);

const NOT_SENT_SIGNED_OUT = `${SIGNED_OUT}, so that was not sent. Sign in again, then do it again.`;
const NOT_SENT_CONNECTION_DOWN = `${CONNECTION_DOWN}, so that was not sent. Do it again once it is back.`;

/** What a person is told of something they did that was not sent. */
export const notSentWords = (): string => (isSignedOut() ? NOT_SENT_SIGNED_OUT : NOT_SENT_CONNECTION_DOWN);

/** Whether a refusal says that nothing was sent, which TableRefusals has told already. */
export const isNotSent = (refusal: string): boolean => refusal === NOT_SENT_SIGNED_OUT || refusal === NOT_SENT_CONNECTION_DOWN;

/** How long it stays on the screen, in milliseconds: two sentences, with the eyes on the map. */
export const NOT_SENT_SHOWN_MS = 10_000;
