/** Why nothing done at the table now reaches it. */

import { isSignedOut } from '@/services/unsavedWork';

const SIGNED_OUT = 'You are signed out';
const CONNECTION_DOWN = 'The connection to the table is down';

/** Why nothing sent now reaches the table, once it is known that nothing does. */
export const offTableReason = (): string => (isSignedOut() ? SIGNED_OUT : CONNECTION_DOWN);
