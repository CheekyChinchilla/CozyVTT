/**
 * The sign-in settings an administrator saves, field by field. An environment
 * variable that overrides a field is held to the same rule
 * (services/signInSettings).
 */

import { z } from 'zod';
import { OPENED_BY, plainHttpAdvice, type AddressUse } from '../utils/providerAddress';

export const MATCH_BY = ['none', 'email'] as const;

const text = (max: number) =>
  z.string({ error: 'must be text' }).trim().max(max, { error: `must be ${max} characters or fewer` });

function isWebAddress(value: string): boolean {
  const url = URL.parse(value);
  return url !== null && (url.protocol === 'https:' || url.protocol === 'http:') && url.username === '' && url.password === '';
}

/** A provider address, which in production is https:// unless `use` excuses its host (utils/providerAddress). */
const address = (use: AddressUse) =>
  text(2048).superRefine((value, ctx) => {
    if (value === '') return;
    if (!isWebAddress(value)) {
      ctx.addIssue({ code: 'custom', message: 'must be an http:// or https:// address' });
      return;
    }
    const advice = plainHttpAdvice(value, use);
    if (advice) ctx.addIssue({ code: 'custom', message: `must be an https:// address. ${advice}` });
  });

const flag = z.boolean({ error: 'must be true or false' });

export const signInFields = {
  passwordSignIn: flag,

  openidEnabled: flag,
  issuerUrl: address(OPENED_BY.issuerUrl),
  tokenIssuer: text(2048),
  authorizationEndpoint: address(OPENED_BY.authorizationEndpoint),
  tokenEndpoint: address(OPENED_BY.tokenEndpoint),
  userinfoEndpoint: address(OPENED_BY.userinfoEndpoint),
  jwksUri: address(OPENED_BY.jwksUri),
  clientId: text(512),

  groupsClaim: text(200),
  adminGroup: text(200),
  userGroup: text(200),
  permissionsClaim: text(200),

  matchBy: z.enum(MATCH_BY, { error: `must be one of: ${MATCH_BY.join(', ')}` }),
  autoRegister: flag,
  autoLaunch: flag,
  skipTwoFactor: flag,
  buttonText: text(100),
};

/**
 * A save: only the fields to change. `clientSecret` sets a new secret, or
 * removes the stored one when null. `currentPassword` confirms who is saving.
 */
export const UpdateSignInSettingsSchema = z
  .strictObject({
    ...signInFields,
    clientSecret: text(4096).min(1, { error: 'must not be empty' }).nullable(),
    currentPassword: text(1024),
  })
  .partial();

export const DiscoverSchema = z.object({ issuerUrl: address(OPENED_BY.issuerUrl).min(1, { error: 'is required' }) });

/** Connecting one's own account to the provider. */
export const ConnectProviderSchema = z.object({ currentPassword: z.string().max(1024).optional() });
