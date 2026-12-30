import session, { type SessionData } from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import type { Request } from 'express';
import { escapeIdentifier, Pool } from 'pg';
import { databaseConnectionSettings } from './prismaClient';
import { endSessionWithoutAccount } from '../services/sessionStore';
import logger from '../utils/logger';
import { rememberMeMaxAge } from './sessionDurations';
import { sessionOptions } from './sessionOptions';
import { sessionSecretProblem, sessionSecretWarning, signingSecret } from './sessionSecret';

export { rememberMeMaxAge };

/**
 * Sessions in PostgreSQL, none of which is there again once it was ended. The
 * library's own `set` makes a row where there is none by that id. A request
 * that changed its session stores it as it is answered, and a sign-in stores
 * its own a second time then, so one that was ended meanwhile, by signing out,
 * a new password or the account's deletion, came back. Here a row is made the
 * first time a new session is stored, and after that only changed, where it
 * still is.
 */
class PgSession extends connectPgSimple(session) {
  /** The sessions of the requests under way that have a row or had one: read from it, or stored once. */
  readonly #stored = new WeakSet<SessionData>();

  /** A session as a request gets it, read from its row. */
  override createSession(req: Request, sess: SessionData): session.Session & SessionData {
    const read = super.createSession(req, sess);
    this.#stored.add(read);
    return read;
  }

  override set(sid: string, sess: SessionData, done?: (err?: unknown) => void): void {
    this.#write(sid, sess).then(() => done?.(), (error: unknown) => done?.(error));
  }

  async #write(sid: string, sess: SessionData): Promise<void> {
    if (this.#stored.has(sess)) {
      // Nothing changed means it was ended, and it stays so.
      await sessionPool.query(CHANGE_SESSION, [sess, Math.ceil(endOf(sess) / 1000), sid]);
      return;
    }
    await new Promise<void>((resolve, reject) => {
      super.set(sid, sess, (error?: unknown) => (error ? reject(error) : resolve()));
    });
    this.#stored.add(sess);
    // An account deleted before this was stored has ended its sessions already.
    if (sess.userId) await endSessionWithoutAccount(sid, sess.userId);
  }
}

// PostgreSQL connection pool for session storage. Exported so a clean
// shutdown can close it. Built from the settings the app's own connection
// uses (config/prismaClient.ts): pg ignores `?schema=` in DATABASE_URL, and a
// pool given the raw address kept sign-ins in public.session while the
// queries that end them (services/sessionStore.ts) read the named schema. The
// store names the schema too, and the pool is sized by `connection_limit`.
const databaseUrl = process.env.DATABASE_URL;
const { pool: poolSettings, schema: sessionSchema } = databaseUrl
  ? databaseConnectionSettings(databaseUrl)
  : { pool: {}, schema: 'public' };

export const sessionPool = new Pool(poolSettings);

const CHANGE_SESSION = `UPDATE ${escapeIdentifier(sessionSchema)}.session SET sess = $1, expire = to_timestamp($2) WHERE sid = $3`;

/** When a session ends if nothing more is asked with it, as the store's library has it: when its cookie does, or in a day. */
const endOf = ({ cookie: { expires } }: SessionData): number => (expires ? new Date(expires).getTime() : Date.now() + 24 * 60 * 60 * 1000);

// node-postgres emits 'error' on the pool when an idle connection drops, as
// every one does when PostgreSQL stops or restarts. An 'error' event with no
// listener is thrown and would end the process. The pool opens a new
// connection for the next query, so the drop is only logged.
sessionPool.on('error', (err) => {
  logger.error('Session store lost a database connection', { err });
});

// SESSION_SECRET signs the session cookie. A production server stops here on
// a value anyone could guess: unset, an example value the example files or
// the guides show, or one too short to have been generated. The list and the
// rule are in config/sessionSecret.ts, where a test holds the guides to them.
const SESSION_SECRET = process.env.SESSION_SECRET;
const secretProblem = sessionSecretProblem(SESSION_SECRET);

if (secretProblem) {
  if (process.env.NODE_ENV === 'production') {
    logger.error(
      `[FATAL] SESSION_SECRET ${secretProblem}. ` +
        'Generate a strong secret with: openssl rand -hex 32'
    );
    process.exit(1);
  } else {
    logger.warn(sessionSecretWarning(secretProblem));
  }
}

// Session configuration: the behaviour and cookie in config/sessionOptions.ts,
// kept in PostgreSQL and signed with SESSION_SECRET.
export const sessionConfig: session.SessionOptions = {
  ...sessionOptions,
  store: new PgSession({
    pool: sessionPool,
    schemaName: sessionSchema,
    tableName: 'session',
    createTableIfMissing: true,
  }),
  secret: signingSecret(SESSION_SECRET),
};
