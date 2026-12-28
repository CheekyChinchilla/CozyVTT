/**
 * Request body parsing.
 *
 * Lives here rather than inline in `server.ts` because the integration-test app
 * has to parse bodies exactly the way the real server does. It did not: the test
 * harness used `express.json()` at its 100kb default while the server allowed
 * more, so no test could reach the code paths a large request takes, and a
 * body-size defect shipped without a single test noticing.
 */

import express from 'express';
import { parseJsonExactly } from '../utils/jsonExact';

/**
 * Express defaults to 100kb, which is smaller than the largest thing the app
 * legitimately accepts. A personal note is capped at 100,000 *characters*, and
 * characters are not bytes: accented text, em-dashes and curly quotes take two
 * or three bytes each in UTF-8, so a note well inside its own limit was refused
 * by the parser — at about 70,000 characters of European text. The writer saw
 * "An unexpected error occurred" and their autosave quietly stopped.
 *
 * 1 MB covers 100,000 characters even at four bytes each, with room for the rest
 * of the body. This is a backstop against absurd payloads, not the real limit:
 * what keeps the notes table from filling up is the validator's character cap.
 */
export const MAX_REQUEST_BODY_BYTES = 1024 * 1024;

/**
 * How long a JSON body may take to arrive, all of it: what has come of it is
 * kept meanwhile, and counted as under way (middleware/changesUnderWay.ts). The
 * bundled nginx sends one on once it has all of it; a megabyte in a minute is
 * 140 kbit/s, for a server that is reached without it. An upload is no JSON,
 * and has the server's hour (config/httpServer.ts).
 */
export const BODY_ARRIVES = { withinMs: 60_000 };

/**
 * An empty object as the body of a request that sent no JSON.
 *
 * Express 4's parser left `{}` there; Express 5's leaves `undefined`. Many
 * handlers take their fields straight off `req.body`, and would throw on a
 * POST or PUT with no body where they answer 400 saying what is missing.
 */
export const emptyBodyWhenNone: express.RequestHandler = (req, _res, next) => {
  if (req.body === undefined) req.body = {};
  next();
};

/** The text of each JSON body that holds a backslash, kept to be read again. */
const textToReread = new WeakMap<express.Request, string>();

/**
 * Keeps the text of a JSON body that holds a backslash, which any key
 * written with an escape does. A body in a character set this decoder
 * does not know (UTF-32) is left as express.json read it; no client sends
 * one.
 */
function keepTextWithBackslash(req: express.Request, _res: unknown, body: Buffer, encoding: string): void {
  if (!body.includes(0x5c)) return;
  let text: string;
  try {
    text = new TextDecoder(encoding || 'utf-8').decode(body);
  } catch {
    return;
  }
  textToReread.set(req, text);
}

/**
 * Reads again, with every key as it is written (utils/jsonExact.ts), a
 * body express.json parsed with Node's JSON.parse, which in some Node
 * versions misreads a key written with an escape (see that file). Only a
 * body that holds a backslash.
 */
export const bodyKeysReadExactly: express.RequestHandler = (req, _res, next) => {
  const text = textToReread.get(req);
  if (text !== undefined) {
    textToReread.delete(req);
    req.body = parseJsonExactly(text);
  }
  next();
};

const parseJson = express.json({ limit: MAX_REQUEST_BODY_BYTES, verify: keepTextWithBackslash });

/** Reads a JSON body, and answers 408 for one that has not arrived in time (BODY_ARRIVES), whose connection ends with that. */
const readJson: express.RequestHandler = (req, res, next) => {
  let isLate = false;
  const late = setTimeout(() => {
    isLate = true;
    res.set('Connection', 'close').status(408).json({
      error: 'Request Timeout',
      message: 'The request took too long to arrive, so nothing was done with it. Try again.',
    });
  }, BODY_ARRIVES.withinMs);
  parseJson(req, res, (err?: unknown) => {
    clearTimeout(late);
    // The parser fails as the connection ends, once this has been answered.
    if (!isLate) next(err);
  });
};

/**
 * The body parsers, in the order they must be mounted. JSON only: the web
 * client sends nothing else, and a plain HTML form (urlencoded) is the one
 * body another site can post without asking first.
 */
export function bodyParsers(): express.RequestHandler[] {
  return [readJson, bodyKeysReadExactly, emptyBodyWhenNone];
}
