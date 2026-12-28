/**
 * Asks before the page is left with something on it that is shown once: a new
 * API key, backup codes, a temporary password. The browser's Back, a reload
 * and the page's own way back would each lose it. It is told only whether the
 * secret is showing, never the secret.
 */

import ConfirmDialog from '@/components/common/ConfirmDialog';
import { useLeaveQuestion } from '@/hooks/useLeaveQuestion';

interface ShownOnceGuardProps {
  /** Whether the secret is on the page and not yet said to be saved. */
  showing: boolean;
  /** What it is, as the question names it. */
  what: 'the API key' | 'your backup codes' | 'the temporary password';
}

export default function ShownOnceGuard({ showing, what }: ShownOnceGuardProps) {
  const leaving = useLeaveQuestion(showing);
  return (
    <ConfirmDialog
      isOpen={leaving.asking}
      title={`Leave without ${what}?`}
      message={`Once you leave this page, ${what} will not be shown again. Make sure you have saved a copy first.`}
      confirmLabel="Leave"
      cancelLabel="Stay"
      variant="warning"
      onConfirm={() => leaving.answer(true)}
      onCancel={() => leaving.answer(false)}
    />
  );
}
