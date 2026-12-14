/**
 * What the page says about numbers a roll set back where no window of the
 * character stays open to say it: a roll from the roll picker, which closes
 * as it rolls (resetAfterRoll's `reportReset`). A screen reader hears what
 * was set back ("Extra dice set back to 0"), and a failure is a short
 * notice. Drawn once, on every page.
 */

import { useEffect, useState } from 'react';
import { useToast } from '@/contexts/ToastContext';
import { onResetReported } from './resetAfterRoll';

export function RollResetNotices() {
  const { showToast } = useToast();
  const [said, setSaid] = useState('');
  useEffect(() => onResetReported((outcome) => {
    if (outcome.kind === 'saved') setSaid(outcome.said);
    else if (outcome.kind === 'failed') showToast(outcome.message, 'error');
  }), [showToast]);
  return <p role="status" aria-live="polite" className="sr-only">{said}</p>;
}

export default RollResetNotices;
