// ============================================
// Opening a connection to the live table
// ============================================

import type { Server as HTTPServer } from 'http';
import type { Duplex } from 'stream';
import logger from '../utils/logger';

/**
 * Listen for the errors of a connection that asks to be a WebSocket, from when
 * it asks. Node stops listening as it hands one over, and Socket.io begins
 * once it has decided on it, after the session is read. An error nobody
 * listens for ends the process: one reset by its sender in between did.
 */
export function hearErrorsWhileOpening(httpServer: HTTPServer): void {
  httpServer.prependListener('upgrade', (_req, connection: Duplex) => {
    connection.on('error', (err) => { logger.debug('ws connection failed', { err }); });
  });
}
