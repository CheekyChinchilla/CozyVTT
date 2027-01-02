// ============================================
// Current Password Input
//
// Asks the signed-in person to confirm a change. An account the sign-in
// provider signs in has no password: it gets a link instead, which opens the
// provider in a new tab to sign in again, so the form being filled in stays
// as it is. The tab ends on ConfirmedPage, which tells this one.
// ============================================

import { useEffect, useRef, useState, type InputHTMLAttributes } from 'react';
import { CheckCircle, ExternalLink } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { CONFIRMED_WITH_PROVIDER, onIdentityConfirmed } from '@/services/identityConfirmed';

interface Props extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'onChange' | 'value'> {
  value: string;
  onValue: (value: string) => void;
}

// Not kept here: the form it is a part of keeps it.
export default function CurrentPasswordInput({ value, onValue, ...input }: Props) {
  const { user } = useAuth();
  const byProvider = user?.hasPassword === false;
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState(false);

  const tell = useRef(onValue);
  useEffect(() => {
    tell.current = onValue;
  });
  useEffect(() => {
    if (!waiting) return undefined;
    return onIdentityConfirmed((confirmed) => {
      setFailed(!confirmed);
      if (!confirmed) return;
      setWaiting(false);
      // Stands in for the password in the form; the server knows who confirmed.
      tell.current(CONFIRMED_WITH_PROVIDER);
    });
  }, [waiting]);

  if (!byProvider) {
    return <input autoComplete="current-password" {...input} type="password" value={value} onChange={(e) => onValue(e.target.value)} />;
  }
  return (
    <div className="text-sm space-y-1">
      <a
        id={input.id}
        href="/api/auth/openid/confirm?next=/auth/confirmed"
        target="_blank"
        rel="noreferrer"
        onClick={() => {
          setFailed(false);
          setWaiting(true);
        }}
        className="inline-flex items-center gap-1.5 text-brand-ink underline"
      >
        <ExternalLink className="w-4 h-4" aria-hidden="true" /> Sign in again to confirm it is you
      </a>
      <p role="status" className="text-xs text-warm-gray">
        {value === CONFIRMED_WITH_PROVIDER && (
          <span className="inline-flex items-center gap-1 text-success-ink">
            <CheckCircle className="w-3.5 h-3.5" aria-hidden="true" /> Confirmed for one change in the next five minutes.
          </span>
        )}
        {failed && value !== CONFIRMED_WITH_PROVIDER && 'Not confirmed. The other tab says why. Use the link to try again.'}
      </p>
    </div>
  );
}
