import { useSyncExternalStore } from 'react';
import { leavePageToLoad } from '@/services/pageLeave';
import { onSignInEnded, signInHasEnded } from '@/services/signInEnded';
import { signInPath } from '@/utils/returnTo';

/**
 * The way to sign in from a page that stayed as the sign-in ended: a **Sign
 * in** button to go beside the refusal, or with `notice` a line of its own that
 * says so. Nothing while signed in.
 *
 * It asks first where the page holds something that leaving would lose, and
 * the sign-in comes back to a page that needs one.
 */
export default function SignInAgain({ notice = false }: { notice?: boolean }) {
  const ended = useSyncExternalStore(onSignInEnded, signInHasEnded);
  if (!ended) return null;
  const button = (
    <button
      type="button"
      onClick={() => leavePageToLoad(signInPath(`${window.location.pathname}${window.location.search}`))}
      className="notice-target font-medium underline"
    >
      Sign in
    </button>
  );
  if (!notice) return <>{' '}{button}</>;
  return (
    <p role="alert" className="mb-4 rounded-lg border border-danger/30 bg-danger/10 p-3 text-sm text-danger-ink">
      You&apos;ve been signed out. What is on this page stays until you leave it. {button}
    </p>
  );
}
