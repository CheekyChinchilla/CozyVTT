/**
 * The limits of an account: its display name, its bio, its password, the name
 * of an API key, and how many two-factor backup codes it is given; and the
 * name of the instance.
 *
 * The server applies them, and Profile, Sign Up, the Admin Panel and the setup
 * wizard hold their boxes to them. This file exists twice, as
 * backend/src/validators/accountLimits.ts and
 * frontend/src/constants/accountLimits.ts, and a test keeps the two copies
 * identical, so a page never refuses a name the server would take.
 */

/** The fewest characters a display name has, counted after cleaning. */
export const DISPLAY_NAME_MIN_LENGTH = 1;
/** The most characters a display name has. */
export const DISPLAY_NAME_MAX_LENGTH = 50;
/** The most characters a bio has. */
export const BIO_MAX_LENGTH = 500;
/** The most characters a password has. */
export const PASSWORD_MAX_LENGTH = 1024;
/** The most characters the name of an API key has. */
export const API_KEY_NAME_MAX_LENGTH = 100;
/** The most characters the name of the instance has. */
export const INSTANCE_NAME_MAX_LENGTH = 100;
/** How many single-use two-factor backup codes an account is given at a time. */
export const BACKUP_CODE_COUNT = 10;
