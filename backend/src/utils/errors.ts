/**
 * Reading things off a caught error, without `any`.
 *
 * A `catch` binding is `unknown` under `strict` — anything can be thrown, so
 * TypeScript refuses to assume otherwise. The backend used to sidestep that with
 * `catch (err: any)`, which made every subsequent property access unchecked.
 *
 * These accessors narrow properly and return `undefined` when the shape is not
 * there, so a caller decides what to do about it rather than reading a silent
 * `undefined` off an unchecked object.
 *
 * They deliberately do **not** take a fallback argument: call sites use both
 * `||` and `??` against these values, and those differ on an empty string.
 * Returning `undefined` lets each keep the operator it already had.
 */

/** `err.message` when the thrown value is a real Error, or carries a string message. */
export function errorMessage(err: unknown): string | undefined {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object') {
    const message = (err as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return undefined;
}

/**
 * `err.code` when it is a string.
 *
 * Node's filesystem errors (`ENOENT`, `EACCES`) and Prisma's known request
 * errors (`P2002` for a unique-constraint violation) both report this way, and
 * both are branched on in the routes.
 */
export function errorCode(err: unknown): string | undefined {
  if (err && typeof err === 'object') {
    const code = (err as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return undefined;
}

/**
 * Whether `error` is the database's refusal of a lock wait that ran past
 * lock_timeout (SQLSTATE 55P03), or of a wait it ended as a deadlock
 * (40P01): either way something being saved held a row or a map, nothing
 * the transaction wrote stays, and it can be asked again. A change of a
 * game system package and every stat block write that holds to one answer
 * it as the package being busy (GAME_SYSTEM_BUSY in
 * services/gameSystemAccess.ts).
 */
export function lockWaitRanOut(error: unknown): boolean {
  const seen = new Set<unknown>();
  const look = (value: unknown, depth: number): boolean => {
    if (depth > 6 || typeof value !== 'object' || value === null || seen.has(value)) return false;
    seen.add(value);
    const fields = value as Record<string, unknown>;
    if (['55P03', '40P01', 'P2034'].some((code) => fields.code === code || fields.originalCode === code)) return true;
    if (typeof fields.message === 'string' && /\b55P03\b|\b40P01\b|lock timeout|deadlock detected/i.test(fields.message)) return true;
    return look(fields.meta, depth + 1) || look(fields.cause, depth + 1) || look(fields.driverAdapterError, depth + 1);
  };
  return look(error, 0);
}

/** What a query or a transaction fails with that had no connection to the database in the time it could wait for one (config/sharedPool.ts): there were none free, and it was not asked. */
export class NoConnectionInTime extends Error {}

/** What the pool itself says of a connection not had in time, and the database client of a transaction that could not begin for want of one. */
const NO_CONNECTION_IN_TIME = /^timeout exceeded when trying to connect$|^Connection terminated due to connection timeout$|Unable to start a transaction in the given time/;

/** Whether `error` says that there was no connection to the database in time. */
export function noConnectionInTime(error: unknown): boolean {
  if (error instanceof NoConnectionInTime) return true;
  const message = errorMessage(error);
  return message !== undefined && NO_CONNECTION_IN_TIME.test(message);
}

/**
 * The constraint a Prisma foreign key failure (`P2003`) names, or undefined
 * for any other error. Prisma 7's PostgreSQL adapter reports it as
 * `meta.driverAdapterError.cause.constraint.index`; Prisma's own engine put
 * it in `meta.field_name`, followed by " (index)".
 */
export function foreignKeyConstraint(err: unknown): string | undefined {
  if (errorCode(err) !== 'P2003') return undefined;
  const meta: unknown = (err as { meta?: unknown }).meta;
  if (!meta || typeof meta !== 'object') return undefined;
  const cause: unknown = (meta as { driverAdapterError?: { cause?: unknown } }).driverAdapterError?.cause;
  const index: unknown = cause && typeof cause === 'object' ? (cause as { constraint?: { index?: unknown } }).constraint?.index : undefined;
  if (typeof index === 'string') return index;
  const field: unknown = (meta as { field_name?: unknown }).field_name;
  return typeof field === 'string' ? field.replace(/ \(index\)$/, '') : undefined;
}

/**
 * `err.stack` when present — for logging only.
 *
 * Duck-typed like `errorMessage` above rather than gated on `instanceof Error`.
 * Errors that have crossed a serialisation boundary, and those from libraries
 * with their own Error subclasses in a separate realm, carry a stack without
 * passing `instanceof` — and dropping a stack is exactly the wrong failure mode
 * for the one accessor that exists to help diagnose a problem.
 */
export function errorStack(err: unknown): string | undefined {
  if (err && typeof err === 'object') {
    const stack = (err as { stack?: unknown }).stack;
    if (typeof stack === 'string') return stack;
  }
  return undefined;
}

/**
 * `err.stderr` when present — what a failed `child_process` exec wrote.
 *
 * The admin backup/restore routes shell out to `pg_dump` and `psql`, and the
 * useful diagnostic is the tool's own stderr rather than the wrapper message
 * Node builds.
 */
export const errorStderr = (err: unknown): string | undefined => printed(err, 'stderr');

/** What a program that `err` came of had printed by its end; undefined where it was not run or nothing was read of it. */
export const errorStdout = (err: unknown): string | undefined => printed(err, 'stdout');

function printed(err: unknown, to: 'stdout' | 'stderr'): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const text = (err as { stdout?: unknown; stderr?: unknown })[to];
  return typeof text === 'string' ? text : undefined;
}

/** How a program that `err` came of ended: its exit code, or why it was not run or not read to its end, and the signal that ended it. */
export function programEnd(err: unknown): { code?: unknown; signal?: unknown } {
  if (!err || typeof err !== 'object') return {};
  const { code, signal } = err as { code?: unknown; signal?: unknown };
  return { code, signal };
}
