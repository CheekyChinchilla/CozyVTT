/**
 * Talking to the OpenID Connect provider: its discovery document, the code
 * exchange, the ID token and the userinfo answer.
 *
 * Whatever goes wrong is an OpenIdProviderError. Its message is for the
 * server's log, since it can name the provider's hosts; the person signing in
 * is told only that the provider could not be used.
 */

import crypto from 'crypto';
import { createRemoteJWKSet, errors, jwtVerify, type JWTPayload } from 'jose';
import type { SignInConfig, SignInSettings } from '../signInSettings';
import { openidRedirectUri } from '../signInSettings';
import { OPENED_BY, addressRefusal } from '../../utils/providerAddress';
import logger from '../../utils/logger';

export class OpenIdProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OpenIdProviderError';
  }
}

export type Claims = JWTPayload & Record<string, unknown>;

const REQUEST_TIMEOUT_MS = 10_000;
/** Far more than any answer a provider gives. */
const MAX_ANSWER_BYTES = 1024 * 1024;
/** How far the provider's clock and ours may differ. */
const CLOCK_TOLERANCE_SECONDS = 30;

/**
 * Signatures made with the provider's private key, which its published keys
 * check. Never HS256, whose key would be the client secret.
 */
const SIGNATURES = ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512', 'ES256', 'ES384', 'ES512', 'EdDSA', 'Ed25519'];

/** The answer's text, refused past the ceiling without being read on. */
async function answerText(res: globalThis.Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_ANSWER_BYTES) throw new Error('the answer is too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** A request whose answer must be a JSON object. `what` names it in the log. */
async function providerJson(what: string, url: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  let status: number;
  let text: string;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS), ...init });
    status = res.status;
    text = await answerText(res);
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : '';
    throw new OpenIdProviderError(`${what}: no usable answer: ${error instanceof Error ? error.message : 'unknown error'}${cause}`);
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new OpenIdProviderError(`${what}: answered ${status} with something that is not JSON`);
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new OpenIdProviderError(`${what}: answered ${status} with JSON that is not an object`);
  }
  const answer = body as Record<string, unknown>;
  if (status < 200 || status > 299) {
    // `error` is a short code such as invalid_client, which says what to fix.
    const code = typeof answer.error === 'string' ? `: ${answer.error.slice(0, 100)}` : '';
    throw new OpenIdProviderError(`${what}: answered ${status}${code}`);
  }
  return answer;
}

// ── Discovery ──

const WELL_KNOWN = '/.well-known/openid-configuration';
const DISCOVERY_TTL_MS = 10 * 60 * 1000;
const discovered = new Map<string, { at: number; document: Record<string, unknown> }>();

/** The provider's discovery document, kept for ten minutes unless `fresh`. */
export async function discover(issuerUrl: string, fresh = false): Promise<Record<string, unknown>> {
  const base = issuerUrl.replace(/\/+$/, '');
  const url = base.endsWith(WELL_KNOWN) ? base : `${base}${WELL_KNOWN}`;
  const kept = discovered.get(url);
  if (!fresh && kept && Date.now() - kept.at < DISCOVERY_TTL_MS) return kept.document;
  const refusal = addressRefusal(url, OPENED_BY.issuerUrl);
  if (refusal) throw new OpenIdProviderError(`discovery document: the issuer URL ${refusal}`);
  const document = await providerJson('discovery document', url);
  undiscovered.clear();
  discovered.clear(); // one provider at a time
  discovered.set(url, { at: Date.now(), document });
  return document;
}

/** Issuer URLs that gave no discovery document, and when, so a sign-in does not wait on one each time. */
const undiscovered = new Map<string, number>();

/**
 * The discovery document when there is one to read, for what it says beyond
 * the endpoints; null when the issuer URL gives none, which is not asked again
 * for ten minutes.
 */
async function discoveredOrNull(issuerUrl: string): Promise<Record<string, unknown> | null> {
  const failedAt = undiscovered.get(issuerUrl);
  if (failedAt !== undefined && Date.now() - failedAt < DISCOVERY_TTL_MS) return null;
  try {
    const document = await discover(issuerUrl);
    undiscovered.delete(issuerUrl);
    return document;
  } catch {
    undiscovered.clear(); // one provider at a time
    undiscovered.set(issuerUrl, Date.now());
    return null;
  }
}

/** The endpoints a discovery document names, by the settings that hold them. */
export function endpointsIn(document: Record<string, unknown>) {
  const text = (key: string) => (typeof document[key] === 'string' ? document[key] : '');
  return {
    tokenIssuer: text('issuer'),
    authorizationEndpoint: text('authorization_endpoint'),
    tokenEndpoint: text('token_endpoint'),
    userinfoEndpoint: text('userinfo_endpoint'),
    jwksUri: text('jwks_uri'),
  };
}

type Endpoints = ReturnType<typeof endpointsIn>;
type OpenedEndpoint = Exclude<keyof typeof OPENED_BY, 'issuerUrl'>;

/**
 * The first of `at` this server will not use, with why ("must be ...",
 * utils/providerAddress); null when it may use them all. The token issuer is
 * a name in the tokens and is never opened.
 */
export function refusedEndpoint(at: Endpoints): { name: OpenedEndpoint; refusal: string } | null {
  const names: OpenedEndpoint[] = ['authorizationEndpoint', 'tokenEndpoint', 'userinfoEndpoint', 'jwksUri'];
  for (const name of names) {
    const refusal = addressRefusal(at[name], OPENED_BY[name]);
    if (refusal) return { name, refusal };
  }
  return null;
}

/**
 * The endpoints to use: those set by hand, and the discovery document's for
 * the rest, with that document when it was read (null when every endpoint is
 * set by hand; identityFor then asks for it alone). However an endpoint got
 * here (saved before, pinned, discovered), one this server refuses
 * (refusedEndpoint) is never used.
 */
async function resolved(settings: SignInSettings): Promise<{ at: Endpoints; document: Record<string, unknown> | null }> {
  const { tokenIssuer, authorizationEndpoint, tokenEndpoint, userinfoEndpoint, jwksUri } = settings;
  const set: Endpoints = { tokenIssuer, authorizationEndpoint, tokenEndpoint, userinfoEndpoint, jwksUri };
  const names = Object.keys(set) as (keyof Endpoints)[];
  let document: Record<string, unknown> | null = null;
  if (names.some((name) => set[name] === '')) {
    const needed = names.filter((name) => name !== 'userinfoEndpoint');
    try {
      document = await discover(settings.issuerUrl);
    } catch (error) {
      // Only userinfo is missing, and it is optional.
      if (!needed.every((name) => set[name] !== '')) throw error;
    }
    if (document) {
      const found = endpointsIn(document);
      for (const name of names) set[name] ||= found[name];
      const missing = needed.filter((name) => set[name] === '');
      if (missing.length > 0) throw new OpenIdProviderError(`discovery document: it does not name ${missing.join(', ')}`);
    }
  }
  const refused = refusedEndpoint(set);
  if (refused) throw new OpenIdProviderError(`${refused.name}: ${set[refused.name]} cannot be used: it ${refused.refusal}`);
  return { at: set, document };
}

/** The endpoints to use (see resolved). */
export async function endpoints(settings: SignInSettings): Promise<Endpoints> {
  return (await resolved(settings)).at;
}

/**
 * How the token request carries the client secret. HTTP Basic is the
 * default of OAuth 2.0 (RFC 6749 section 2.3.1), so it is used unless the
 * discovery document lists the methods the provider takes and that list has
 * the request body but not Basic. With no discovery document, Basic. The
 * document is asked even when every endpoint is set by hand, as Autopopulate
 * leaves them.
 */
export function clientAuthMethod(document: Record<string, unknown> | null): 'client_secret_basic' | 'client_secret_post' {
  const listed = document?.token_endpoint_auth_methods_supported;
  if (!Array.isArray(listed) || listed.includes('client_secret_basic')) return 'client_secret_basic';
  return listed.includes('client_secret_post') ? 'client_secret_post' : 'client_secret_basic';
}

/** A value as application/x-www-form-urlencoded writes it, which Basic needs of the client ID and secret first. */
const formEncoded = (value: string) => new URLSearchParams([['v', value]]).toString().slice('v='.length);

/** The token request's Authorization header for HTTP Basic. */
export function basicAuthorization(clientId: string, clientSecret: string): string {
  return `Basic ${Buffer.from(`${formEncoded(clientId)}:${formEncoded(clientSecret)}`, 'utf8').toString('base64')}`;
}

// ── Starting ──

export const randomText = () => crypto.randomBytes(32).toString('base64url');

/**
 * The scopes that bring the groups and permissions claims. Providers that map
 * claims to scopes do it by the claim's name; others refuse a scope they do not
 * know, so one the discovery document leaves out of its list is not asked for.
 */
async function claimScopes({ groupsClaim, permissionsClaim, issuerUrl }: SignInSettings): Promise<string[]> {
  const wanted = [...(groupsClaim ? ['groups', groupsClaim] : []), ...(permissionsClaim ? [permissionsClaim] : [])];
  if (wanted.length === 0) return [];
  const known = await discover(issuerUrl).then((document) => document.scopes_supported, () => undefined);
  return Array.isArray(known) ? wanted.filter((scope) => known.includes(scope)) : wanted;
}

/** Where to send the browser to sign in. `again` asks for the credentials even if the person is signed in there. */
export async function authorizationUrl(
  config: SignInConfig,
  flow: { state: string; nonce: string; verifier: string },
  again: boolean,
): Promise<string> {
  const { settings } = config;
  const url = new URL((await endpoints(settings)).authorizationEndpoint);
  const scopes = new Set(['openid', 'email', 'profile', ...(await claimScopes(settings))]);
  const params: Record<string, string> = {
    response_type: 'code',
    client_id: settings.clientId,
    redirect_uri: openidRedirectUri(),
    scope: [...scopes].join(' '),
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: crypto.createHash('sha256').update(flow.verifier).digest('base64url'),
    code_challenge_method: 'S256',
    ...(again && { prompt: 'login', max_age: '0' }),
  };
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  return url.toString();
}

// ── Finishing ──

let keys: { uri: string; set: ReturnType<typeof createRemoteJWKSet> } | null = null;

/** The provider's signing keys. jose keeps them, and reads them again when a token names a new one. */
function signingKeys(uri: string) {
  if (keys?.uri !== uri) keys = { uri, set: createRemoteJWKSet(new URL(uri), { timeoutDuration: REQUEST_TIMEOUT_MS }) };
  return keys.set;
}

async function verifiedIdToken(idToken: string, clientId: string, nonce: string, at: Endpoints): Promise<Claims> {
  let claims: Claims;
  try {
    ({ payload: claims } = await jwtVerify<Claims>(idToken, signingKeys(at.jwksUri), {
      issuer: at.tokenIssuer,
      audience: clientId,
      algorithms: SIGNATURES,
      clockTolerance: CLOCK_TOLERANCE_SECONDS,
      requiredClaims: ['sub', 'exp', 'iat'],
    }));
  } catch (error) {
    const reason = error instanceof errors.JOSEError ? `${error.code}: ${error.message}` : 'its signing keys could not be read';
    throw new OpenIdProviderError(`ID token: ${reason}`);
  }
  if (typeof claims.sub !== 'string' || claims.sub === '') throw new OpenIdProviderError('ID token: it names nobody');
  if (claims.nonce !== nonce) throw new OpenIdProviderError('ID token: it is for another sign-in');
  // One issued for several clients must name this one as the one it was issued to.
  const several = Array.isArray(claims.aud) && claims.aud.length > 1;
  if (claims.azp === undefined ? several : claims.azp !== clientId) {
    throw new OpenIdProviderError('ID token: it was issued to another client');
  }
  return claims;
}

/**
 * The ID token's claims with what userinfo adds.
 *
 * Userinfo about another person is dropped. The ID token wins for everything
 * but groups and permissions, which some providers give only in userinfo. The
 * email and whether it is verified always come from the same answer, so an
 * address is never paired with the other's word for it.
 */
export function withUserinfo(claims: Claims, userinfo: Record<string, unknown>, settings: SignInSettings): Claims {
  if (userinfo.sub !== claims.sub) return claims;
  const merged: Claims = { ...userinfo, ...claims };
  for (const name of [settings.groupsClaim, settings.permissionsClaim]) {
    if (name && Object.hasOwn(userinfo, name)) merged[name] = userinfo[name];
  }
  const source: Record<string, unknown> = claims.email ? claims : userinfo;
  merged.email = source.email;
  merged.email_verified = source.email_verified;
  return merged;
}

export interface ProviderIdentity {
  issuer: string;
  subject: string;
  claims: Claims;
}

/** Exchange the code the provider sent back for who signed in. */
export async function identityFor(config: SignInConfig, code: string, flow: { nonce: string; verifier: string }): Promise<ProviderIdentity> {
  const { settings, clientSecret } = config;
  const { at, document } = await resolved(settings);
  // A client authenticates one way in each request: the header, or the body.
  const basic = clientAuthMethod(document ?? (await discoveredOrNull(settings.issuerUrl))) === 'client_secret_basic';
  const tokens = await providerJson('token endpoint', at.tokenEndpoint, {
    method: 'POST',
    // Never carried on to another address: it holds the client secret.
    redirect: 'error',
    headers: { Accept: 'application/json', ...(basic && { Authorization: basicAuthorization(settings.clientId, clientSecret) }) },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: openidRedirectUri(),
      ...(!basic && { client_id: settings.clientId, client_secret: clientSecret }),
      code_verifier: flow.verifier,
    }),
  });
  if (typeof tokens.id_token !== 'string') throw new OpenIdProviderError('token endpoint: it answered without an ID token');
  let claims = await verifiedIdToken(tokens.id_token, settings.clientId, flow.nonce, at);

  if (at.userinfoEndpoint && typeof tokens.access_token === 'string') {
    try {
      const userinfo = await providerJson('userinfo', at.userinfoEndpoint, { headers: { Authorization: `Bearer ${tokens.access_token}` } });
      claims = withUserinfo(claims, userinfo, settings);
    } catch (error) {
      // The ID token has already said who this is.
      logger.warn('The OpenID Connect provider gave no usable userinfo; signing in without it', { err: error });
    }
  }
  return { issuer: at.tokenIssuer, subject: claims.sub as string, claims };
}
