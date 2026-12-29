/**
 * An OpenID Connect provider for the tests: a real HTTP server with a
 * discovery document, keys, a token endpoint that checks the client secret
 * (by HTTP Basic or in the body, or only one of them when told to) and the
 * PKCE verifier, and userinfo.
 */

import crypto from 'crypto';
import http from 'http';
import type { AddressInfo } from 'net';
import { SignJWT, UnsecuredJWT, exportJWK, generateKeyPair, type CryptoKey, type JWK } from 'jose';

export const CLIENT_ID = 'cozy-table';
export const CLIENT_SECRET = 'a-client-secret-for-tests';

export interface Person {
  sub: string;
  [claim: string]: unknown;
}

export interface TestProvider {
  issuer: string;
  /** The scopes its discovery document lists; left out of it when undefined. */
  scopes?: string[];
  /** Replaces entries of its discovery document, after the right ones are set. */
  discovery?: Record<string, unknown>;
  /** The client secret its token endpoint expects. */
  clientSecret: string;
  /** How its token endpoint requires the client secret: in the Authorization header, in the body, or either when undefined. */
  tokenAuth?: 'basic' | 'post';
  /** How the last code exchange sent the client secret. */
  sentAuth?: 'basic' | 'post' | 'both' | 'none';
  /** How many times its signing keys were read. */
  keysRead: number;
  /** Sign with a new key, under a new key id, published beside the old one. */
  rotateKey(): Promise<void>;
  /** What the next code exchange answers: who signs in, and anything to get wrong. */
  next: {
    person: Person;
    userinfo?: Record<string, unknown>;
    /** Replaces claims of the ID token, after the right ones are set. */
    override?: Record<string, unknown>;
    /** Signs with the client secret, as a forger without the provider's key would. */
    forged?: boolean;
    /** Not signed at all (`alg: none`). */
    unsigned?: boolean;
    /** Signs with a key it has never published, under a key id it has never used. */
    unpublished?: boolean;
    /** Answers the exchange with this instead of JSON. */
    page?: string;
    /** Done before the exchange is answered. */
    meanwhile?: () => Promise<unknown>;
  };
  /** Take the sign-in the browser was sent here for, and answer the code it goes back with. */
  authorize(location: string): { code: string; state: string; url: URL };
  close(): Promise<void>;
}

/** A value as application/x-www-form-urlencoded decodes it: `+` is a space. */
const formDecoded = (value: string) => new URLSearchParams(`v=${value}`).get('v') ?? '';

/** The client id and secret of an HTTP Basic header, decoded as RFC 6749 section 2.3.1 has them encoded. */
function basicCredentials(header: string | undefined): { id: string; secret: string } | null {
  if (!header?.startsWith('Basic ')) return null;
  const text = Buffer.from(header.slice('Basic '.length), 'base64').toString('utf8');
  const colon = text.indexOf(':');
  return colon < 0 ? null : { id: formDecoded(text.slice(0, colon)), secret: formDecoded(text.slice(colon + 1)) };
}

export async function startOpenidProvider(): Promise<TestProvider> {
  const newKey = async (kid: string): Promise<{ kid: string; privateKey: CryptoKey; jwk: JWK }> => {
    const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
    return { kid, privateKey, jwk: { ...(await exportJWK(publicKey)), kid, alg: 'RS256', use: 'sig' } };
  };
  let signing = await newKey('key-1');
  const published: JWK[] = [signing.jwk];
  const stranger = await newKey('key-never-published');
  const codes = new Map<string, { nonce: string; challenge: string }>();

  const server = http.createServer(async (req, res) => {
    const json = (status: number, body: unknown) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    const { issuer, next } = provider;
    if (req.url === '/.well-known/openid-configuration') {
      return json(200, {
        issuer,
        scopes_supported: provider.scopes,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        userinfo_endpoint: `${issuer}/userinfo`,
        jwks_uri: `${issuer}/keys`,
        ...provider.discovery,
      });
    }
    if (req.url === '/keys') {
      provider.keysRead += 1;
      return json(200, { keys: published });
    }
    if (req.url === '/userinfo') return json(200, next.userinfo ?? { sub: next.person.sub });
    if (req.url !== '/token') return res.writeHead(404).end('<html>Not here</html>');

    await next.meanwhile?.();
    if (next.page !== undefined) return res.writeHead(502).end(next.page);
    let body = '';
    for await (const chunk of req) body += String(chunk);
    const sent = new URLSearchParams(body);
    const started = codes.get(sent.get('code') ?? '');
    codes.delete(sent.get('code') ?? '');
    const verified = crypto.createHash('sha256').update(sent.get('code_verifier') ?? '').digest('base64url');
    if (!started || verified !== started.challenge) return json(400, { error: 'invalid_grant' });
    const basic = basicCredentials(req.headers.authorization);
    const posted = sent.get('client_secret');
    provider.sentAuth = basic && posted !== null ? 'both' : basic ? 'basic' : posted !== null ? 'post' : 'none';
    // A client authenticates one way in each request (RFC 6749 section 2.3).
    if (provider.sentAuth === 'both') return json(400, { error: 'invalid_request' });
    if (provider.tokenAuth && provider.sentAuth !== provider.tokenAuth) return json(401, { error: 'invalid_client' });
    const client = basic ?? { id: sent.get('client_id'), secret: posted };
    if (client.id !== CLIENT_ID || client.secret !== provider.clientSecret) return json(401, { error: 'invalid_client' });

    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: issuer, aud: CLIENT_ID, iat: now, exp: now + 300, nonce: started.nonce, ...next.person, ...next.override };
    const key = next.unpublished ? stranger : signing;
    const token = next.unsigned
      ? new UnsecuredJWT(claims).encode()
      : next.forged
        ? await new SignJWT(claims).setProtectedHeader({ alg: 'HS256', kid: signing.kid }).sign(new TextEncoder().encode(CLIENT_SECRET.repeat(2)))
        : await new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: key.kid }).sign(key.privateKey);
    return json(200, { id_token: token, access_token: 'access', token_type: 'Bearer' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const provider: TestProvider = {
    issuer: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    next: { person: { sub: 'nobody' } },
    clientSecret: CLIENT_SECRET,
    keysRead: 0,
    async rotateKey() {
      signing = await newKey(`key-${published.length + 1}`);
      published.unshift(signing.jwk);
    },
    authorize(location) {
      const url = new URL(location);
      const code = crypto.randomUUID();
      codes.set(code, { nonce: url.searchParams.get('nonce') ?? '', challenge: url.searchParams.get('code_challenge') ?? '' });
      return { code, state: url.searchParams.get('state') ?? '', url };
    },
    close: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
  return provider;
}
