/**
 * The sign-in settings an administrator saves, field by field. An environment
 * variable that overrides a field is held to the same rule
 * (services/signInSettings).
 */

import { z } from 'zod';
import { OPENED_BY, addressRefusal } from '../utils/providerAddress';
import { PASSWORD_MAX_LENGTH } from './accountLimits';
import { SIGN_IN_TEXT_LIMITS } from './signInLimits';

export const MATCH_BY = ['none', 'email'] as const;

const text = (max: number) =>
  z.string({ error: 'must be text' }).trim().max(max, { error: `must be ${max} characters or fewer` });

/** A provider address, which `addressRefusal` (utils/providerAddress) judges for who opens it. */
const address = (field: keyof typeof OPENED_BY & keyof typeof SIGN_IN_TEXT_LIMITS) =>
  text(SIGN_IN_TEXT_LIMITS[field]).superRefine((value, ctx) => {
    const refusal = addressRefusal(value, OPENED_BY[field]);
    if (refusal) ctx.addIssue({ code: 'custom', message: refusal });
  });

const flag = z.boolean({ error: 'must be true or false' });

export const signInFields = {
  passwordSignIn: flag,

  openidEnabled: flag,
  issuerUrl: address('issuerUrl'),
  tokenIssuer: text(SIGN_IN_TEXT_LIMITS.tokenIssuer),
  authorizationEndpoint: address('authorizationEndpoint'),
  tokenEndpoint: address('tokenEndpoint'),
  userinfoEndpoint: address('userinfoEndpoint'),
  jwksUri: address('jwksUri'),
  clientId: text(SIGN_IN_TEXT_LIMITS.clientId),

  groupsClaim: text(SIGN_IN_TEXT_LIMITS.groupsClaim),
  adminGroup: text(SIGN_IN_TEXT_LIMITS.adminGroup),
  userGroup: text(SIGN_IN_TEXT_LIMITS.userGroup),
  permissionsClaim: text(SIGN_IN_TEXT_LIMITS.permissionsClaim),

  matchBy: z.enum(MATCH_BY, { error: `must be one of: ${MATCH_BY.join(', ')}` }),
  autoRegister: flag,
  autoLaunch: flag,
  skipTwoFactor: flag,
  buttonText: text(SIGN_IN_TEXT_LIMITS.buttonText),
};

/**
 * A save: only the fields to change. `clientSecret` sets a new secret, or
 * removes the stored one when null. `currentPassword` confirms who is saving.
 */
export const UpdateSignInSettingsSchema = z
  .strictObject({
    ...signInFields,
    clientSecret: text(SIGN_IN_TEXT_LIMITS.clientSecret).min(1, { error: 'must not be empty' }).nullable(),
    // As typed: a password may begin or end with a space.
    currentPassword: z.string({ error: 'must be text' }).max(PASSWORD_MAX_LENGTH, { error: `must be ${PASSWORD_MAX_LENGTH} characters or fewer` }),
  })
  .partial();

export const DiscoverSchema = z.object({ issuerUrl: address('issuerUrl').min(1, { error: 'is required' }) });

/** Connecting one's own account to the provider. */
export const ConnectProviderSchema = z.object({ currentPassword: z.string().max(PASSWORD_MAX_LENGTH).optional() });
