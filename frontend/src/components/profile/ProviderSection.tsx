// ============================================
// Sign-in Provider
//
// Embedded in ProfilePage > Security. Connects an account that has a password
// to its owner's account at the OpenID Connect provider, so either signs them
// in. Shows nothing without a provider, and says so where it cannot be told.
// ============================================

import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import { useLocation } from 'react-router';
import { CheckCircle } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import ErrorLine from '@/components/common/ErrorLine';
import LoadFailed from '@/components/common/LoadFailed';
import SignInAgain from '@/components/common/SignInAgain';
import CurrentPasswordInput from '@/components/profile/CurrentPasswordInput';
import CurrentPasswordLabel from '@/components/profile/CurrentPasswordLabel';
import Button from '@/components/ui/Button';
import KeptWhileSignedOut from '@/components/common/KeptWhileSignedOut';
import { api } from '@/services/api';
import { openidErrorFrom } from '@/services/openidErrors';
import { loadPage } from '@/services/pageLoad';
import { apiErrorMessage, errorSummary } from '@/utils/errors';
import { saidByNotice } from '@/utils/signedOut';

export default function ProviderSection() {
  const { user } = useAuth();
  const { search } = useLocation();
  const [offered, setOffered] = useState(false);
  const [notRead, setNotRead] = useState(false);
  const [password, setPassword] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState(() => openidErrorFrom(search));
  const passwordId = useId();

  const loadOptions = useCallback(async () => {
    try {
      setOffered((await api.getSignInOptions()).openid !== null);
      setNotRead(false);
    } catch (err) {
      console.error('Failed to read how this server signs people in:', errorSummary(err));
      setNotRead(true);
    }
  }, []);
  useEffect(() => {
    void loadOptions();
  }, [loadOptions]);

  if (notRead) return <LoadFailed onRetry={loadOptions}>Whether this server has a sign-in provider could not be read.</LoadFailed>;
  if (!offered) return null;

  const connect = async (e: FormEvent) => {
    e.preventDefault();
    setWorking(true);
    setError(null);
    try {
      loadPage(await api.connectProvider(password));
    } catch (err) {
      setWorking(false);
      if (saidByNotice(err)) return;
      setError(apiErrorMessage(err) || 'Failed to connect your sign-in provider. Try again.');
    }
  };

  return (
    <form onSubmit={(e) => void connect(e)} className="space-y-3 max-w-sm">
      <h3 className="text-sm font-semibold text-brand-ink">Sign-in provider</h3>
      <KeptWhileSignedOut typed={password !== ''} then="then come back and press Connect." />
      {error && <ErrorLine className="p-3 rounded-lg bg-danger/10 border border-danger/30 text-sm text-danger-ink">{error}<SignInAgain /></ErrorLine>}
      {user?.providerConnected ? (
        <p className="text-sm text-success-ink flex items-center gap-1.5">
          <CheckCircle className="w-4 h-4 shrink-0" aria-hidden="true" /> Connected. You can sign in with it or with your password.
        </p>
      ) : (
        <p className="text-sm text-warm-gray">Connect your account to sign in without your CozyVTT password.</p>
      )}
      <div>
        <CurrentPasswordLabel htmlFor={passwordId} className="block text-xs font-medium text-stone-gray mb-1">Current Password<span className="sr-only"> to connect your sign-in provider</span></CurrentPasswordLabel>
        <CurrentPasswordInput id={passwordId} value={password} onValue={setPassword} className="input-cozy w-full" disabled={working} />
      </div>
      <Button type="submit" variant="secondary" loading={working} disabled={password === ''} className="text-sm py-1.5 px-3">
        {user?.providerConnected ? 'Connect a different account' : 'Connect'}
      </Button>
    </form>
  );
}
