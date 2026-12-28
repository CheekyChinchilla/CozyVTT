/**
 * How people sign in to this instance: the stored settings with any
 * environment variable that overrides them, and what follows from the two.
 *
 * An environment variable that is set (and valid) wins over the stored value,
 * and the Admin Panel shows its field as read-only. An empty one counts as not
 * set, since the compose file passes every variable on.
 */

import { prisma } from '../config/database';
import type { Prisma, SignInSettings as Row } from '@prisma/client';
import { changeThatWaits } from './changeThatWaits';
import { holdToPassword, type ConfirmedAccount } from './confirmIdentity';
import { holdToAdmin } from './platformAdmins';
import { signInFields } from '../validators/signInSettings';
import { seal, unseal } from '../utils/sealed';
import { publicUrl } from '../utils/publicUrl';
import logger from '../utils/logger';

type Field = keyof typeof signInFields;
/** The settings in force, without the client secret. */
export type SignInSettings = Pick<Row, Field>;

const FIELDS = Object.keys(signInFields) as Field[];

/** The environment variable that overrides each field. */
const VARIABLES: Record<Field | 'clientSecret', string> = {
  passwordSignIn: 'ALLOW_PASSWORD_AUTHENTICATION',
  openidEnabled: 'OIDC_ENABLED',
  issuerUrl: 'OIDC_ISSUER_URL',
  tokenIssuer: 'OIDC_TOKEN_ISSUER',
  authorizationEndpoint: 'OIDC_AUTHORIZATION_ENDPOINT',
  tokenEndpoint: 'OIDC_TOKEN_ENDPOINT',
  userinfoEndpoint: 'OIDC_USERINFO_ENDPOINT',
  jwksUri: 'OIDC_JWKS_URI',
  clientId: 'OIDC_CLIENT_ID',
  clientSecret: 'OIDC_CLIENT_SECRET',
  groupsClaim: 'OIDC_GROUPS_CLAIM',
  adminGroup: 'OIDC_ADMIN_GROUP',
  userGroup: 'OIDC_USER_GROUP',
  permissionsClaim: 'OIDC_PERMISSIONS_CLAIM',
  matchBy: 'OIDC_MATCH_BY',
  autoRegister: 'OIDC_AUTO_REGISTER',
  autoLaunch: 'OIDC_AUTO_LAUNCH',
  skipTwoFactor: 'OIDC_SKIP_TWO_FACTOR',
  buttonText: 'OIDC_BUTTON_TEXT',
};

export type PinnableField = keyof typeof VARIABLES;

const fromEnvironment = (env: NodeJS.ProcessEnv) =>
  Object.fromEntries(Object.entries(VARIABLES).map(([field, name]) => [field, env[name]])) as Record<PinnableField, string | undefined>;

/** Values already warned about, so a bad one is logged once and not on every page view. */
const warned = new Set<string>();

/** Text from the environment as the field's own type: a flag, or text. */
function typed(raw: string): unknown[] {
  const value = raw.trim();
  const lower = value.toLowerCase();
  const asFlag = lower === 'true' || lower === 'false' ? [lower === 'true'] : [];
  return [...asFlag, value];
}

/** The valid overrides in the environment. */
function pinnedValues(env: NodeJS.ProcessEnv): Partial<SignInSettings> {
  const raw = fromEnvironment(env);
  const pinned: Record<string, unknown> = {};
  for (const field of FIELDS) {
    const value = raw[field];
    if (value === undefined || value.trim() === '') continue;
    const results = typed(value).map((candidate) => signInFields[field].safeParse(candidate));
    const parsed = results.find((result) => result.success);
    if (parsed) {
      pinned[field] = parsed.data;
    } else if (!warned.has(`${field}=${value}`)) {
      warned.add(`${field}=${value}`);
      // The reason the value as text was refused; it never repeats the value.
      const reason = results.at(-1)?.error?.issues[0]?.message;
      logger.warn(`The environment variable ${VARIABLES[field]} is not valid and is ignored${reason ? `: ${reason}` : ''}`);
    }
  }
  return pinned as Partial<SignInSettings>;
}

/** The fields the environment sets, which the Admin Panel cannot change. */
export function pinnedFields(env: NodeJS.ProcessEnv = process.env): PinnableField[] {
  const fields = Object.keys(pinnedValues(env)) as Field[];
  return fromEnvironment(env).clientSecret?.trim() ? [...fields, 'clientSecret'] : fields;
}

const SECRET_PURPOSE = 'openid-client-secret';

async function storedRow(db: Prisma.TransactionClient = prisma): Promise<Row> {
  const row = await db.signInSettings.findUnique({ where: { id: 1 } });
  if (row) return row;
  // Two requests may both be the first: the one that comes second adds nothing.
  await db.signInSettings.createMany({ data: { id: 1 }, skipDuplicates: true });
  return db.signInSettings.findUniqueOrThrow({ where: { id: 1 } });
}

function clientSecretOf(row: Row): string {
  const pinned = fromEnvironment(process.env).clientSecret?.trim();
  if (pinned) return pinned;
  if (row.clientSecret === '') return '';
  const secret = unseal(SECRET_PURPOSE, row.clientSecret);
  if (secret === null) {
    const key = `secret:${row.clientSecret}`;
    if (!warned.has(key)) {
      warned.add(key);
      logger.warn('The stored OpenID Connect client secret cannot be read, because SESSION_SECRET has changed since it was saved. Enter it again in Admin > Settings.');
    }
    return '';
  }
  return secret;
}

export interface SignInConfig {
  settings: SignInSettings;
  clientSecret: string;
  /** Whether the provider's settings are complete and turned on. */
  openidReady: boolean;
  /**
   * Whether a password signs anyone in. Always, while the provider cannot:
   * a half-configured provider must never leave the instance with no way in.
   */
  passwordSignIn: boolean;
  /** When an administrator last changed any of this. */
  changedAt: Date;
}

/** What is in force when `row` is what the database holds. */
function configOf(row: Row): SignInConfig {
  const settings = Object.fromEntries(FIELDS.map((field) => [field, row[field]])) as SignInSettings;
  Object.assign(settings, pinnedValues(process.env));
  const clientSecret = clientSecretOf(row);
  const openidReady = settings.openidEnabled && settings.issuerUrl !== '' && settings.clientId !== '' && clientSecret !== '';
  return {
    settings,
    clientSecret,
    openidReady,
    passwordSignIn: settings.passwordSignIn || !openidReady,
    changedAt: row.updatedAt,
  };
}

export async function getSignInConfig(): Promise<SignInConfig> {
  return configOf(await storedRow());
}

/**
 * What someone who may not change their own email address is told. Profile
 * shows it in place of Change Email (frontend ChangeEmailForm.tsx), and
 * keepInStep.test.ts holds the two copies to one sentence.
 */
export const OWN_EMAIL_HELD_BY_PROVIDER = 'Your email address identifies you to the sign-in provider. Ask an administrator to change it.';

/**
 * Whether someone may change their own email address. While accounts are
 * linked to the provider by email, an address decides who signs in to what,
 * so only an administrator moves one. PUT /api/users/:id refuses by this, and
 * the signed-in user's own account says it as `emailChangeAllowed`.
 */
export function ownEmailChangeAllowed(isAdmin: boolean, signIn: SignInConfig): boolean {
  return isAdmin || !(signIn.openidReady && signIn.settings.matchBy === 'email');
}

/** A change to the stored settings: the fields to set, and the secret as typed (null removes it). */
export type SignInChanges = Partial<SignInSettings> & { clientSecret?: string | null };

function asStored({ clientSecret, ...rest }: SignInChanges): Prisma.SignInSettingsUpdateInput {
  return {
    ...rest,
    ...(clientSecret !== undefined && { clientSecret: clientSecret === null ? '' : seal(SECRET_PURPOSE, clientSecret) }),
  };
}

/** What would be in force after `changes`. Nothing is written. */
export async function previewSignInConfig(changes: SignInChanges): Promise<SignInConfig> {
  return configOf({ ...(await storedRow()), ...asStored(changes) } as Row);
}

/**
 * Store a change of them, if the administrator who confirmed it still has the
 * password they gave (holdToPassword) and still is one (holdToAdmin); a save
 * that changes nothing asks for neither. No limit on the wait for their own
 * row: nothing else writes it, and this does in a moment.
 */
export async function saveSignInSettings(changes: SignInChanges, confirmed?: ConfirmedAccount): Promise<SignInConfig> {
  await storedRow();
  const save = (db: Prisma.TransactionClient) => db.signInSettings.update({ where: { id: 1 }, data: asStored(changes) });
  if (!confirmed) return configOf(await save(prisma));
  return configOf(await changeThatWaits(confirmed.id, async (tx) => {
    await holdToPassword(tx, confirmed);
    await holdToAdmin(tx, confirmed.id);
    return save(tx);
  }));
}

/** The address the provider sends people back to, to be registered with it. */
export function openidRedirectUri(): string {
  return `${publicUrl()}/api/auth/openid/callback`;
}
