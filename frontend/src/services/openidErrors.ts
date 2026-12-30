/**
 * Why a sign-in through the provider did not finish. The server sends a code in
 * the address (`?openid_error=`) and only these sentences are ever shown, since
 * anyone can make such a link.
 */

const SENTENCES = new Map(Object.entries({
  cancelled: 'The sign-in was cancelled or refused at your sign-in provider.',
  connected_elsewhere: 'That account at your sign-in provider already signs in to another account here.',
  email_taken: 'An account here already uses your email address. If it is yours, sign in with your password, then connect your sign-in provider in your profile.',
  expired: 'That sign-in could not be finished. It took too long, was started in another browser, or your account here changed meanwhile. Please try again.',
  no_account: 'Your sign-in provider is not connected to an account here. If you have one, sign in with your password, then connect the provider in your profile. If not, ask an administrator for an account.',
  no_email: 'Your sign-in provider did not give a verified email address, which a new account here needs.',
  no_group: 'Your account at the sign-in provider is not in a group that may sign in here.',
  no_permissions: 'Your sign-in provider did not say what you may do here. Ask an administrator.',
  not_confirmed: 'Your sign-in provider did not confirm it was you. Sign out at the provider and try again, or ask an administrator if this keeps happening.',
  off: 'Signing in through a provider is not set up on this server.',
  pending: 'Your account is waiting for an administrator to approve it.',
  provider: 'Your sign-in provider could not be used. Try again, or ask an administrator to check the server log.',
  restoring: 'The instance is being restored from a backup. Try again in a minute; everyone signs in again once it has finished.',
}));

/** The sentence for the code in `search` (a location's query string), or null when it has none. */
export function openidErrorFrom(search: string): string | null {
  const code = new URLSearchParams(search).get('openid_error');
  return code === null ? null : (SENTENCES.get(code) ?? 'The sign-in did not finish. Please try again.');
}
