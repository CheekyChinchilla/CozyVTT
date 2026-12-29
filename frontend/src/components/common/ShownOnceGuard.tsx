/**
 * Asks before something on the page that is shown once is lost: a new API
 * key, backup codes, a temporary password. The browser's Back, a reload and
 * the page's own way back would each lose it, and so would a button of the
 * page that closes what it is shown in, which goes through `before`. So would
 * leaving while the server still makes it, which it does whether or not the
 * page is there for the answer. It is told only whether the secret is being
 * made or showing, never the secret.
 *
 * While one shows, a request refused because the sign-in is over leaves the
 * page where it is, as it does over an editor's unsaved changes. The next
 * one refused after the secret is put away goes to sign in.
 */

import { useEffect, useState, type ReactNode } from 'react';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import { useLeaveQuestion } from '@/hooks/useLeaveQuestion';
import { holdUnsavedWork } from '@/services/unsavedWork';

interface ShownOnceGuardProps {
  /** Whether the secret is on the page and not yet said to be saved. */
  showing: boolean;
  /** Whether the server has been asked for one and has not answered. */
  making?: boolean;
  /** What it is, as the question names it. */
  what: 'the API key' | 'your backup codes' | 'the temporary password';
}

interface ShownOnce {
  /** Does `then`, which takes the secret off the page: at once with none showing, otherwise after a yes. */
  before: (then: () => void) => void;
  /** The question. Render it always. */
  question: ReactNode;
}

export function useShownOnce({ showing, making = false, what }: ShownOnceGuardProps): ShownOnce {
  const leaving = useLeaveQuestion(showing || making);
  useEffect(() => (showing ? holdUnsavedWork() : undefined), [showing]);
  // The button's work, while the question it raised is up.
  const [pressed, setPressed] = useState<(() => void) | null>(null);

  const before = (then: () => void) => {
    if (showing) setPressed(() => then);
    else then();
  };

  const question = (
    <ConfirmDialog
      isOpen={leaving.asking || pressed !== null}
      title={`Leave without ${what}?`}
      message={showing
        ? `If you go on, ${what} will not be shown again. Make sure you have saved a copy first.`
        : `The server is still making ${what}. If you go on now, you will not see ${what === 'your backup codes' ? 'them' : 'it'}. Stay until it has answered, and save a copy.`}
      confirmLabel="Leave"
      cancelLabel="Stay"
      variant="warning"
      onConfirm={() => {
        setPressed(null);
        if (leaving.asking) leaving.answer(true);
        else pressed?.();
      }}
      onCancel={() => {
        setPressed(null);
        leaving.answer(false);
      }}
    />
  );

  return { before, question };
}

/** The question alone, where only leaving the page loses the secret. */
export default function ShownOnceGuard(props: ShownOnceGuardProps) {
  return useShownOnce(props).question;
}
