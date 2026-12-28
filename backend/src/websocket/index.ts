import { Server } from 'socket.io';
import { Server as HTTPServer, IncomingMessage, ServerResponse } from 'http';
import type { Request, Response } from 'express';
import session from 'express-session';
import { sessionConfig } from '../config/session';
import { registerEventHandlers } from './events';
import { setSocketInstance } from './utils';
import { hearErrorsWhileOpening } from './handshake';
import { startSignInSweep } from './signInSweep';
import logger from '../utils/logger';
import { socketAllowRequest } from '../middleware/originCheck';
import { securityHeaders } from '../middleware/securityHeaders';
import { MAX_SOCKET_MESSAGE_BYTES } from '../validators/mapLimits';

/**
 * WebSocket Infrastructure Setup
 * WebSocket Event Specification
 *
 * Initializes Socket.io with CORS configuration, session sharing with Express,
 * event handlers, and heartbeat/ping-pong for connection health.
 */

/**
 * Gives what Socket.io answers the headers Express's answers carry.
 *
 * Its HTTP answers get them ahead of Socket.io's own listener, because some
 * never reach its middleware: a CORS preflight, and the client script it
 * offers. Opening a WebSocket raises no request event, so that answer gets
 * them from the middleware. Refusing one is out of reach of both: Socket.io
 * writes fixed text straight to the connection.
 */
function sendSecurityHeaders(httpServer: HTTPServer, io: Server): void {
  httpServer.prependListener('request', (req: IncomingMessage, res: ServerResponse) => {
    if (!req.url?.startsWith(io.path())) return;
    securityHeaders(req, res, (err) => {
      if (err) logger.error('Could not set the security headers of a live table answer', { err });
    });
  });
  io.engine.use((req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void) => {
    // Only a WebSocket's answer is not a ServerResponse; an HTTP one has them.
    if (res instanceof ServerResponse) next();
    else securityHeaders(req, res, next);
  });
}

/**
 * Initialize Socket.io server
 * @param httpServer - HTTP server instance
 * @returns Socket.io server instance
 */
export function initializeWebSocket(httpServer: HTTPServer): Server {
  logger.info('Initializing WebSocket server...');

  // Create Socket.io server with configuration
  const io = new Server(httpServer, {
    cors: {
      origin: process.env.CORS_ORIGIN || 'http://localhost:3000',
      credentials: true, // Allow cookies (session authentication)
    },
    // Heartbeat configuration
    pingInterval: 25000, // Send ping every 25 seconds
    pingTimeout: 60000, // Disconnect if no pong within 60 seconds
    // Connection settings
    transports: ['websocket', 'polling'], // Prefer WebSocket, fallback to polling
    // The longest message read; the web client sends a longer fog operation
    // or explored-ground report in parts under it.
    maxHttpBufferSize: MAX_SOCKET_MESSAGE_BYTES,
    // A handshake a browser makes from another site is refused, as the API
    // refuses its requests: the socket acts as whoever is signed in.
    allowRequest: socketAllowRequest,
  });

  hearErrorsWhileOpening(httpServer);
  sendSecurityHeaders(httpServer, io);

  // Share Express session with Socket.io
  // This allows Socket.io to access the same session store
  const sessionMiddleware = session(sessionConfig);
  // Engine.io hands its middleware the raw Node request/response, while
  // express-session is typed for Express's subclasses of those. The casts are
  // the honest description of that mismatch: express-session only touches the
  // members `IncomingMessage`/`ServerResponse` already have (headers, cookies
  // it parses itself, `end`), which is why sharing the middleware works at all.
  io.engine.use((req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void) => {
    sessionMiddleware(req as Request, res as Response, next);
  });

  // Store the Socket.io instance for utility functions
  setSocketInstance(io);

  // Register event handlers
  registerEventHandlers(io);

  // Ends the connections whose sign-in has ended; stops when the server closes.
  startSignInSweep(io, httpServer);

  logger.info('WebSocket server initialized');
  logger.info(`WebSocket CORS origin: ${process.env.CORS_ORIGIN || 'http://localhost:3000'}`);

  return io;
}

export { Server } from 'socket.io';
