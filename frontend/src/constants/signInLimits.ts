/**
 * The longest each text of the sign-in settings may be.
 *
 * The server refuses more, and the boxes on the Admin Panel stop at them.
 * This file exists twice, as backend/src/validators/signInLimits.ts and
 * frontend/src/constants/signInLimits.ts, and a test keeps the two copies
 * identical.
 */

const ADDRESS = 2048;
const CLAIM_OR_GROUP = 200;

export const SIGN_IN_TEXT_LIMITS = {
  issuerUrl: ADDRESS,
  tokenIssuer: ADDRESS,
  authorizationEndpoint: ADDRESS,
  tokenEndpoint: ADDRESS,
  userinfoEndpoint: ADDRESS,
  jwksUri: ADDRESS,
  clientId: 512,
  clientSecret: 4096,
  groupsClaim: CLAIM_OR_GROUP,
  adminGroup: CLAIM_OR_GROUP,
  userGroup: CLAIM_OR_GROUP,
  permissionsClaim: CLAIM_OR_GROUP,
  buttonText: 100,
} as const;
