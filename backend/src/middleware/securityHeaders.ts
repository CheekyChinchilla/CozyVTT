/**
 * The security headers of everything the backend answers, which in the
 * production stack is /api and /socket.io.
 *
 * One step for both: app.ts mounts it in front of every route, and
 * websocket/index.ts gives it the requests Socket.io answers itself. The
 * policy is read once, when this file loads; the socket sources of
 * connect-src are the one part worked out for each request.
 *
 * The app page is served by the frontend container, so its policy lives in
 * frontend/security-headers.conf. The two describe the same application and
 * should be changed together; the page's is the wider of the two, because it
 * also covers the page's stylesheets, fonts and frames.
 */

import type { IncomingMessage, ServerResponse } from 'http';
import helmet from 'helmet';

/**
 * `ws://` and `wss://` for the request's own host on any port, or nothing for
 * a malformed one. Any port: the bundled proxy passes the host without the
 * port the browser used, so naming one would miss an instance on 8160.
 */
function socketSources(host: string | undefined): string {
  const name = /^([A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?$/.exec(host ?? '')?.[1];
  return name ? `ws://${name}:* wss://${name}:*` : '';
}

const setSecurityHeaders = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"], // Required for Framer Motion / Tailwind inline styles
      imgSrc: ["'self'", 'data:', 'blob:'],    // Canvas exports and base64 avatars
      // The live table's socket on this host only. A bare ws: or wss:
      // allowed any host, and 'self' alone does not match ws: and wss: in
      // every supported browser, so the host is named; a Host header that
      // is not a plain host and port adds nothing. As in
      // frontend/security-headers.conf.
      connectSrc: ["'self'", (req) => socketSources(req.headers?.host)],
      mediaSrc: ["'self'"],                     // Audio playback
      fontSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      frameAncestors: ["'none'"],               // Equivalent to X-Frame-Options: DENY
    },
  },
  crossOriginEmbedderPolicy: false, // Disabled: audio/canvas require cross-origin resource access
});

/**
 * Sets the headers and calls `next`, before it returns. A function of its own
 * name: helmet's has none, and the tests that hold the order of the
 * middleware find this step by it.
 */
export function securityHeaders(req: IncomingMessage, res: ServerResponse, next: (err?: unknown) => void): void {
  setSecurityHeaders(req, res, next);
}
