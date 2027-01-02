import { NOTICE_MARK } from '@/utils/signedOut';
import { cn } from '@/utils/cn';

const MARK = { [NOTICE_MARK]: '' };

interface SignedOutNoticeProps {
  /** What is kept, and what waits for a sign-in. */
  kept?: string;
  /** What to do once signed in again, after "Sign in in a new tab, ". */
  then?: string;
  className?: string;
}

/**
 * Shown in an editor whose browser was signed out while it held unsaved
 * changes. The page has stayed where it is; signing in again in another tab
 * shares the session with this one, so Save then works.
 *
 * It stands on the paper wherever it is put, the dark panels over the map
 * included, so its words read there too.
 */
export default function SignedOutNotice({
  kept = "Your changes are still here, but they can't be saved until you sign in again.",
  then = 'then come back and press Save.',
  className,
}: SignedOutNoticeProps) {
  return (
    <div role="alert" {...MARK} className={cn('mb-4 bg-paper rounded-lg', className)}>
      <div className="bg-danger/10 border border-danger/30 rounded-lg p-4">
        <p className="text-sm text-danger-ink font-medium">You&apos;ve been signed out.</p>
        <p className="text-sm text-ink mt-1">
          {kept}{' '}
          <a href="/auth/login" target="_blank" rel="noopener noreferrer" className="notice-target font-medium underline">
            Sign in in a new tab
          </a>
          , {then}
        </p>
      </div>
    </div>
  );
}
