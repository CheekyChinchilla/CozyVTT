/**
 * Reading things off a caught error, without `any`.
 *
 * A `catch` binding is `unknown` under `strict` — anything can be thrown, so
 * TypeScript refuses to assume otherwise. The codebase used to sidestep that
 * with `catch (err: any)` in 71 places, which turned every subsequent property
 * access into an unchecked one: `err.response.data.message` compiled whether or
 * not any of those existed, and a typo in the chain failed silently at runtime
 * instead of loudly at build time.
 *
 * These accessors narrow properly and return `undefined` when the shape is not
 * there.
 *
 * ---------------------------------------------------------------------------
 * They deliberately do **not** take a fallback argument.
 * ---------------------------------------------------------------------------
 * Call sites use both `||` and `??` against these values, and the two differ
 * when the server sends an empty string — `?? 'Failed to save'` keeps the empty
 * message, `|| 'Failed to save'` replaces it. Folding the fallback in here would
 * silently pick one and change what some users see. Returning `undefined` lets
 * every call site keep the operator it already had.
 *
 * One deliberate narrowing: a value is only returned when it is actually of the
 * expected primitive type. If a server ever sent a non-string `message`, the old
 * code passed it straight to the UI (where an object would throw during render);
 * this yields `undefined` and the call site's fallback instead.
 */

import type { AssetUse, AssetUseKind, DeletionBlocker } from '@/types';

/** An axios-shaped error body, as this API returns it. */
interface ApiErrorBody {
  message?: unknown;
  error?: unknown;
  code?: unknown;
  validationErrors?: unknown;
  campaigns?: unknown;
  usage?: unknown;
  omitted?: unknown;
}

function errorResponse(err: unknown): { status?: unknown; data?: ApiErrorBody } | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const response = (err as { response?: unknown }).response;
  if (!response || typeof response !== 'object') return undefined;
  return response as { status?: unknown; data?: ApiErrorBody };
}

/** Thrown for a change that is saved where the server has nothing to answer it with: the thing has gone since, is not the sender's to see any more, or could not be read. */
export class SavedAndNotSent extends Error {}

/** Thrown for a download that stopped before all of it had arrived, which no answer says: the server ended it, or the connection was lost. */
export class DownloadCutOff extends Error {}

/**
 * Whether the web proxy in front of CozyVTT refused what was sent for its
 * size: it answers with a page of its own, before the server has seen
 * anything. CozyVTT's own refusal has a message with the limit in it.
 */
export function isTooLargeForProxy(err: unknown): boolean {
  const response = errorResponse(err);
  return response?.status === 413 && typeof response.data?.message !== 'string';
}

/** Said of what a proxy refused for its size: the same again is refused again. */
const TOO_LARGE_FOR_PROXY = 'That is larger than this server takes. Send something smaller, or ask its administrator to raise the limit.';

/** `err.response.data.message` when it is a string, or ours where a proxy refused the size and sent none, or what SavedAndNotSent or DownloadCutOff says. */
export function apiErrorMessage(err: unknown): string | undefined {
  if (err instanceof SavedAndNotSent || err instanceof DownloadCutOff) return err.message;
  const message = errorResponse(err)?.data?.message;
  if (isTooLargeForProxy(err)) return TOO_LARGE_FOR_PROXY;
  return typeof message === 'string' ? message : undefined;
}

/**
 * `err.response.data.error` when it is a string.
 *
 * A second field rather than an alias for `message`: some endpoints send one and
 * some the other, and a few call sites check `error` first and fall back to
 * `message`, so they cannot be collapsed without changing which one wins.
 */
export function apiErrorText(err: unknown): string | undefined {
  const text = errorResponse(err)?.data?.error;
  return typeof text === 'string' ? text : undefined;
}

/** `err.response.status` when it is a number — used to branch on 401/403/409. */
export function apiErrorStatus(err: unknown): number | undefined {
  const status = errorResponse(err)?.status;
  return typeof status === 'number' ? status : undefined;
}

/**
 * `err.response.data.code` when it is a string.
 *
 * The backend sends a machine-readable code alongside the wording on responses
 * a client has to act on, so routing on it cannot break when the message is
 * reworded. `PASSWORD_CHANGE_REQUIRED`, `UVTT_IMPORT_NEEDS_CONFIRMATION` and
 * `ASSET_IN_USE` are the ones in use.
 */
export function apiErrorCode(err: unknown): string | undefined {
  const code = errorResponse(err)?.data?.code;
  return typeof code === 'string' ? code : undefined;
}

/**
 * Whether the server refused because nobody is signed in any more. A wrong
 * password or code is answered 401 too, on the calls whose 401 is the form's
 * to show (`skipAuthRedirect`).
 */
export function signInHasEnded(err: unknown): boolean {
  return apiErrorStatus(err) === 401 && ['NOT_SIGNED_IN', 'SIGN_IN_EXPIRED'].includes(apiErrorCode(err) ?? '');
}

/** One entry from the backend's Zod validation report. */
export interface ApiValidationIssue {
  path: string;
  message: string;
  /** Zod's issue code, e.g. `invalid_type`. Present on the backend's report. */
  code?: string;
}

/**
 * `err.response.data.validationErrors` when it is an array.
 *
 * Entries are coerced to strings for display; the backend builds them from Zod
 * issues (`{ path, message, code }`), but this is the one error field whose
 * shape is assembled per route, so it is treated as untrusted.
 */
export function apiValidationIssues(err: unknown): ApiValidationIssue[] | undefined {
  const issues = errorResponse(err)?.data?.validationErrors;
  if (!Array.isArray(issues)) return undefined;
  return issues.map((issue) => {
    const record = issue && typeof issue === 'object' ? (issue as Record<string, unknown>) : {};
    return {
      path: typeof record.path === 'string' ? record.path : String(record.path ?? ''),
      message: typeof record.message === 'string' ? record.message : String(record.message ?? ''),
      ...(typeof record.code === 'string' ? { code: record.code } : {}),
    };
  });
}

/**
 * `err.response.data.campaigns` from a refused account deletion: the
 * campaigns its user runs, and who else is in each. Entries that are not
 * shaped like one are left out.
 */
export function apiDeletionBlockers(err: unknown): DeletionBlocker[] | undefined {
  const campaigns = errorResponse(err)?.data?.campaigns;
  if (!Array.isArray(campaigns)) return undefined;
  const text = (value: unknown): value is string => typeof value === 'string';
  const blockers: DeletionBlocker[] = [];
  for (const entry of campaigns) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    if (!text(record.id) || !text(record.name) || !Array.isArray(record.members)) continue;
    const members = record.members.flatMap((member: unknown) => {
      if (!member || typeof member !== 'object') return [];
      const m = member as Record<string, unknown>;
      return text(m.userId) && text(m.displayName) && text(m.role)
        ? [{ userId: m.userId, displayName: m.displayName, role: m.role }]
        : [];
    });
    blockers.push({ id: record.id, name: record.name, members });
  }
  return blockers;
}

const ASSET_USE_KINDS: readonly AssetUseKind[] = [
  'map', 'token', 'character', 'characterTemplate', 'creature', 'tokenTemplate', 'campaignSetting', 'vibePeriod', 'document',
];

/**
 * Where an asset is used, from the server's refusal to delete one that
 * something still names (`ASSET_IN_USE`). Undefined for any other error, so a
 * caller can tell this refusal from a failure. Entries that are not shaped
 * like a use are left out.
 */
export function apiAssetInUse(err: unknown): { usage: AssetUse[]; omitted: number } | undefined {
  if (apiErrorCode(err) !== 'ASSET_IN_USE') return undefined;
  const body = errorResponse(err)?.data;
  const usage: AssetUse[] = [];
  if (Array.isArray(body?.usage)) {
    for (const entry of body.usage) {
      if (!entry || typeof entry !== 'object') continue;
      const record = entry as Record<string, unknown>;
      if (record.kind === null) {
        usage.push({ kind: null, name: null, campaignId: null, campaignName: null, count: null });
        continue;
      }
      const kind = ASSET_USE_KINDS.find((k) => k === record.kind);
      if (!kind) continue;
      usage.push({
        kind,
        name: typeof record.name === 'string' ? record.name : null,
        campaignId: typeof record.campaignId === 'string' ? record.campaignId : null,
        campaignName: typeof record.campaignName === 'string' ? record.campaignName : null,
        count: typeof record.count === 'number' && record.count > 0 ? record.count : 1,
      });
    }
  }
  const omitted = typeof body?.omitted === 'number' && body.omitted > 0 ? body.omitted : 0;
  return { usage, omitted };
}

/** An error whose message is a sentence of ours, written for the person who will read it. */
export class SaidError extends Error {}

/**
 * What a caught error has to say to a person: the server's sentence, or our
 * own (`SaidError`). Undefined for any other, whose message is the browser's or
 * a library's ("Request failed with status code 401"): say what failed instead.
 */
export function messageFor(err: unknown): string | undefined {
  return apiErrorMessage(err) ?? (err instanceof SaidError ? err.message : undefined);
}

/** `err.message` when the thrown value is a real Error, or carries a string message. For the log alone; `messageFor` is for the screen. */
export function errorMessage(err: unknown): string | undefined {
  if (err instanceof Error) return err.message;
  if (err && typeof err === 'object') {
    const message = (err as { message?: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return undefined;
}

/** What a request fails with once the server has not answered it in the time it has (services/api.ts). */
export const NO_ANSWER_IN_TIME = 'The server did not answer in time. Check your connection, then try again.';

/** Those words where that is why it failed, for a form that has none of its own for it. */
export const noAnswerInTime = (err: unknown): string | undefined => (errorMessage(err) === NO_ANSWER_IN_TIME ? NO_ANSWER_IN_TIME : undefined);

/**
 * A line to log for a caught error: its status and the server's message, or
 * the error's own message. Never the error itself, since one the API client
 * throws carries the request it answered, body included (a password, a code),
 * and error lines are kept in production builds. An error that came with no
 * request (the page's own code threw it) keeps its stack, which holds none.
 */
export function errorSummary(err: unknown): string {
  const status = apiErrorStatus(err);
  const message = apiErrorMessage(err) ?? errorMessage(err) ?? 'Unknown error';
  if (status !== undefined) return `${status} ${message}`;
  const fromRequest = err !== null && typeof err === 'object' && ('config' in err || 'response' in err || 'request' in err);
  if (err instanceof Error && !fromRequest && err.stack) return err.stack.startsWith(`${err.name}: ${err.message}`) ? err.stack : `${message}\n${err.stack}`;
  return message;
}
