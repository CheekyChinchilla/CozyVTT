import { useUnsavedWorkGuard } from '@/hooks/useUnsavedWorkGuard';
import type { WorkHeld } from '@/services/unsavedWork';
import SignedOutNotice from './SignedOutNotice';

interface KeptWhileSignedOutProps extends Pick<WorkHeld, 'ofCampaign'> {
  /** Whether the form holds something typed or chosen that has not been sent. */
  typed: boolean;
  /** What is kept, and what waits for a sign-in. */
  kept?: string;
  /** What to do once signed in again, after "Sign in in a new tab, ". */
  then: string;
  className?: string;
}

/**
 * One line in a form that sends what is typed in it: while something is typed
 * the page stays where it is if the sign-in ends, and the notice here says
 * how to sign in again (hooks/useUnsavedWorkGuard). The form itself keeps its
 * boxes as they are when it is refused.
 *
 * `__tests__/typedWorkKept.test.ts` finds every file with a box to type in and
 * asks for this, the hook, or a reason to go without.
 */
export default function KeptWhileSignedOut({ typed, ofCampaign, ...notice }: KeptWhileSignedOutProps) {
  const signedOut = useUnsavedWorkGuard(typed, { ofCampaign });
  return signedOut ? <SignedOutNotice {...notice} /> : null;
}
