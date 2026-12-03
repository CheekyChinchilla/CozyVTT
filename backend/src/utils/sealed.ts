/**
 * Text encrypted under SESSION_SECRET: the OpenID Connect client secret in the
 * database, and the cookie that carries a sign-in to the provider and back.
 *
 * AES-256-GCM, with a key of its own for each purpose, so a value sealed for
 * one is never accepted for another. Anything that does not open (altered, cut
 * short, or sealed under a SESSION_SECRET since replaced) is null.
 */

import crypto from 'crypto';
import { signingSecret } from '../config/sessionSecret';

const IV_BYTES = 12;
const TAG_BYTES = 16;

function keyFor(purpose: string): Buffer {
  return Buffer.from(crypto.hkdfSync('sha256', signingSecret(process.env.SESSION_SECRET), '', `cozyvtt:${purpose}`, 32));
}

export function seal(purpose: string, text: string): string {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFor(purpose), iv, { authTagLength: TAG_BYTES });
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

export function unseal(purpose: string, sealed: string): string | null {
  const bytes = Buffer.from(sealed, 'base64url');
  if (bytes.length < IV_BYTES + TAG_BYTES) return null;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyFor(purpose), bytes.subarray(0, IV_BYTES), { authTagLength: TAG_BYTES });
    decipher.setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
    return Buffer.concat([decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
