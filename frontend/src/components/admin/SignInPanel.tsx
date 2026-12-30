// ============================================
// Sign-in Panel
//
// How people sign in to this instance: with a password, through an OpenID
// Connect provider, or both. Sends only what changed, with the administrator's
// password.
// ============================================

import { useEffect, useId, useState } from 'react';
import { Loader2, LogIn } from 'lucide-react';
import { api } from '@/services/api';
import { apiErrorMessage } from '@/utils/errors';
import { saidByNotice } from '@/utils/signedOut';
import ErrorLine from '@/components/common/ErrorLine';
import SignInAgain from '@/components/common/SignInAgain';
import Button from '@/components/ui/Button';
import KeptWhileSignedOut from '@/components/common/KeptWhileSignedOut';
import Field from '@/components/ui/Field';
import { Input } from '@/components/ui/Input';
import CurrentPasswordInput from '@/components/profile/CurrentPasswordInput';
import CurrentPasswordLabel from '@/components/profile/CurrentPasswordLabel';
import type { AdminSignIn, SignInSettings } from '@/types';
import { SIGN_IN_TEXT_LIMITS } from '@/constants/signInLimits';
import { fieldInWords } from '@/utils/rules/fieldInWords';

type Key = keyof SignInSettings;
type TextKey = { [K in Key]: SignInSettings[K] extends string ? K : never }[Key] & keyof typeof SIGN_IN_TEXT_LIMITS;
type FlagKey = { [K in Key]: SignInSettings[K] extends boolean ? K : never }[Key];

const PINNED = 'Set by an environment variable.';

/** What the panel calls each setting. */
const LABELS: Record<Key | 'clientSecret' | 'currentPassword', string> = {
  passwordSignIn: 'Password sign-in',
  openidEnabled: 'OpenID Connect',
  issuerUrl: 'Issuer URL',
  clientId: 'Client ID',
  clientSecret: 'Client secret',
  buttonText: 'Button text',
  tokenIssuer: 'Token issuer',
  authorizationEndpoint: 'Authorization endpoint',
  tokenEndpoint: 'Token endpoint',
  userinfoEndpoint: 'Userinfo endpoint',
  jwksUri: 'JWKS URI',
  autoRegister: 'Make accounts',
  matchBy: 'Link existing accounts by email',
  skipTwoFactor: 'Leave two-factor authentication to the provider',
  autoLaunch: 'Skip the CozyVTT sign-in page',
  groupsClaim: 'Name of the groups list',
  adminGroup: 'Administrators\' group',
  userGroup: 'Users\' group',
  permissionsClaim: 'Name of the permissions list',
  currentPassword: 'Current password',
};

/** The settings in the Endpoints section, which Autopopulate opens when it fills one. */
const ENDPOINT_KEYS: Key[] = ['tokenIssuer', 'authorizationEndpoint', 'tokenEndpoint', 'userinfoEndpoint', 'jwksUri'];

/** A refusal that begins with a setting as the server names it, said by the setting's label. */
function byLabel(message: string): string {
  for (const [key, label] of Object.entries(LABELS)) {
    const named = fieldInWords(key);
    if (message.startsWith(`${named} `)) return `${label}${message.slice(named.length)}`;
  }
  return message;
}

export default function SignInPanel() {
  const [data, setData] = useState<AdminSignIn | null>(null);
  const [draft, setDraft] = useState<Partial<SignInSettings>>({});
  const [clientSecret, setClientSecret] = useState('');
  const [password, setPassword] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  // What Autopopulate did, said beside its button: the fields it filled lie in
  // Endpoints, which is closed, so nothing on screen changed by itself.
  const [discovered, setDiscovered] = useState<{ filled: string } | { failed: string } | null>(null);
  const [endpointsOpen, setEndpointsOpen] = useState(false);
  const passwordId = useId();

  useEffect(() => {
    const load = async () => {
      try {
        setData(await api.getAdminSignIn());
      } catch (err) {
        setError(apiErrorMessage(err) || 'Failed to load the sign-in settings. Reload the page to try again.');
      }
    };
    void load();
  }, []);

  if (!data) return error ? <p role="alert" className="text-sm text-danger-ink">{error}</p> : <Loader2 className="w-5 h-5 animate-spin" aria-label="Loading" />;

  const form = { ...data.settings, ...draft };
  const pinned = (key: string) => data.pinned.includes(key);
  const set = (changes: Partial<SignInSettings>) => {
    setSaved(false);
    setDraft((prev) => ({ ...prev, ...changes }));
  };
  const changes = Object.fromEntries(Object.entries(draft).filter(([key, value]) => value !== data.settings[key as Key]));
  const passwordStaysOn = data.settings.passwordSignIn && !data.canTurnOffPasswordSignIn;
  const nothing = clientSecret === '' && Object.keys(changes).length === 0;

  const run = async (work: () => Promise<void>, failed: string) => {
    setWorking(true);
    setError('');
    setSaved(false);
    try {
      await work();
    } catch (err) {
      if (saidByNotice(err)) return;
      setError(byLabel(apiErrorMessage(err) ?? '') || failed);
    } finally {
      setWorking(false);
    }
  };

  const save = () => run(async () => {
    setData(await api.updateAdminSignIn({
      ...changes,
      ...(clientSecret !== '' && { clientSecret }),
      currentPassword: password,
    }));
    setDraft({});
    setClientSecret('');
    setPassword('');
    setDiscovered(null);
    setSaved(true);
  }, 'Failed to save the sign-in settings. Try again.');

  const autopopulate = async () => {
    setWorking(true);
    setDiscovered(null);
    try {
      const found = await api.discoverSignInProvider(form.issuerUrl);
      const changed = Object.fromEntries(
        Object.entries(found).filter(([key, value]) => !pinned(key) && value !== form[key as Key])
      ) as Partial<SignInSettings>;
      set(changed);
      const labels = (Object.keys(changed) as Key[]).map((key) => LABELS[key]);
      setDiscovered({ filled: labels.join(', ') });
      if (ENDPOINT_KEYS.some((key) => key in changed)) setEndpointsOpen(true);
    } catch (err) {
      if (saidByNotice(err)) return;
      setDiscovered({ failed: byLabel(apiErrorMessage(err) ?? '') || 'Failed to read the provider\'s settings. Try again.' });
    } finally {
      setWorking(false);
    }
  };

  const text = (key: TextKey, hint?: string, placeholder?: string) => (
    <Field label={LABELS[key]} hint={pinned(key) ? PINNED : hint}>
      {(props) => <Input {...props} maxLength={SIGN_IN_TEXT_LIMITS[key]} value={form[key]} placeholder={placeholder} disabled={pinned(key)} onChange={(e) => set({ [key]: e.target.value })} />}
    </Field>
  );
  const flag = (key: FlagKey, hint: string, locked = false) => (
    <label className="flex items-start gap-3 text-sm">
      <input type="checkbox" className="mt-1" checked={form[key]} disabled={locked || pinned(key)} onChange={(e) => set({ [key]: e.target.checked })} />
      <span>
        <span className="font-medium text-stone-gray">{LABELS[key]}</span>
        <span className="block text-xs text-warm-gray">{pinned(key) ? PINNED : hint}</span>
      </span>
    </label>
  );

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h3 className="text-sm font-semibold text-brand-ink flex items-center gap-2">
        <LogIn className="w-4 h-4" aria-hidden="true" /> Sign-in
      </h3>

      {flag(
        'passwordSignIn',
        passwordStaysOn
          ? `To turn this off, first ${data.openidReady ? '' : 'set up OpenID Connect below, '}connect your account in your profile, then sign out and back in through your provider, so you know it works.`
          : 'Let people sign in with an email address and password.',
        passwordStaysOn
      )}
      {flag('openidEnabled', 'Let people sign in through your own identity provider.')}

      {form.openidEnabled && (
        <>
          <fieldset className="space-y-4 border-t border-warm-gray/20 pt-4">
            <legend className="text-sm font-semibold text-brand-ink">Provider</legend>
            {text('issuerUrl', 'Or the whole address of its discovery document.', 'https://id.example.com')}
            <Button type="button" variant="secondary" busy={working} disabled={form.issuerUrl === ''} onClick={() => void autopopulate()}>Autopopulate</Button>
            {discovered && 'failed' in discovered && <p role="alert" className="text-sm text-danger-ink">{discovered.failed}</p>}
            {/* Always in the page, out of sight while empty, so that a screen reader reads what comes into it. */}
            <p role="status" className={discovered && 'filled' in discovered ? 'text-sm text-success-ink' : 'empty:no-room'}>
              {discovered && 'filled' in discovered && (discovered.filled === ''
                ? 'Your provider gave nothing that is not already filled in.'
                : `Filled in from your provider: ${discovered.filled}. Check them, then save to keep them.`)}
            </p>
            {text('clientId')}
            <Field label={LABELS.clientSecret} hint={pinned('clientSecret') ? PINNED : data.clientSecretSet ? 'Saved. Enter a new one to replace it.' : 'Stored encrypted.'}>
              {(props) => (
                <Input {...props} maxLength={SIGN_IN_TEXT_LIMITS.clientSecret} type="password" autoComplete="off" value={clientSecret} disabled={pinned('clientSecret')} onChange={(e) => setClientSecret(e.target.value)} />
              )}
            </Field>
            {text('buttonText', 'What the button on the sign-in page says.', 'Sign in with your provider')}
            <p className="text-sm text-stone-gray">
              Redirect URI, to register with the provider:{' '}
              <code className="font-mono text-xs break-all">{data.redirectUri}</code>
            </p>
            <details className="space-y-4" open={endpointsOpen} onToggle={(e) => setEndpointsOpen(e.currentTarget.open)}>
              <summary className="text-sm text-brand-ink cursor-pointer">Endpoints</summary>
              <p className="text-xs text-warm-gray">One left empty is read from the provider each time.</p>
              {text('tokenIssuer', 'The "iss" in the provider\'s tokens, when it differs from the issuer URL.')}
              {text('authorizationEndpoint')}
              {text('tokenEndpoint')}
              {text('userinfoEndpoint')}
              {text('jwksUri')}
            </details>
          </fieldset>

          <fieldset className="space-y-4 border-t border-warm-gray/20 pt-4">
            <legend className="text-sm font-semibold text-brand-ink">Accounts</legend>
            {flag('autoRegister', 'Someone without an account gets one at their first sign-in. Require Admin Approval still applies.')}
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={form.matchBy === 'email'}
                disabled={pinned('matchBy')}
                onChange={(e) => set({ matchBy: e.target.checked ? 'email' : 'none' })}
              />
              <span>
                <span className="font-medium text-stone-gray">{LABELS.matchBy}</span>
                <span className="block text-xs text-warm-gray">
                  {pinned('matchBy')
                    ? PINNED
                    : 'Only an address the provider says is verified. Without that, people can connect their own account in their profile. A linked account loses its password, two-factor settings and API keys, and people can no longer change their own address. Administrators\' accounts are never linked this way: administrators connect theirs in their profile.'}
                </span>
              </span>
            </label>
            {flag('skipTwoFactor', 'People it signs in are not asked for a CozyVTT code. Turn on only if the provider asks everyone it signs in for a second factor.')}
            {flag('autoLaunch',
              `People go directly to your provider to sign in. After Sign Out, that browser shows the CozyVTT page until someone signs in again, so signing out does not sign the same person straight back in. If you need the CozyVTT page, such as to use a password, open ${window.location.origin}/auth/login?autoLaunch=0`
            )}
            <details className="space-y-4" open={data.settings.groupsClaim !== '' || data.settings.permissionsClaim !== ''}>
              <summary className="text-sm text-brand-ink cursor-pointer">Use groups from your provider (optional)</summary>
              <p className="text-xs text-warm-gray">
                Most people can leave this empty and choose administrators and permissions in CozyVTT, under Users. It is for a provider where you already sort people into groups.
              </p>
              {text('groupsClaim', 'What your provider calls the list of someone\'s groups (the "groups claim"), usually: groups. Once you type it, two more boxes appear below it: Administrators\' group and Users\' group. Only people in one of those two groups can then sign in.')}
              {form.groupsClaim !== '' && (
                <>
                  {text('adminGroup', 'Everyone in this group is an administrator of CozyVTT. Left empty, groups make nobody an administrator.')}
                  {text('userGroup', 'Everyone in this group can sign in as an ordinary user.', 'user')}
                  <p className="text-xs text-warm-gray">At each sign-in the groups decide the role again, replacing one set by hand in Users.</p>
                </>
              )}
              {text('permissionsClaim', 'Only if you have set up your provider to say who may use API keys, manage global assets and edit templates (a "permissions claim"). Once set, anyone it says nothing about cannot sign in, except administrators.')}
            </details>
          </fieldset>
        </>
      )}

      {!nothing && (
        <div>
          <CurrentPasswordLabel htmlFor={passwordId} className="block text-sm font-semibold text-ink mb-2">Current password</CurrentPasswordLabel>
          <CurrentPasswordInput id={passwordId} value={password} onValue={setPassword} className="input-cozy w-full" disabled={working} />
        </div>
      )}
      <KeptWhileSignedOut typed={!nothing || password !== ''} then="then come back and press Save sign-in settings." />
      {error && <ErrorLine className="text-sm text-danger-ink has-[.notice-target]:py-3">{error}<SignInAgain /></ErrorLine>}
      <p role="status" className={saved ? 'text-sm text-success-ink' : 'empty:no-room'}>{saved && 'Sign-in settings saved.'}</p>
      <Button type="submit" busy={working} disabled={nothing || password === ''}>Save sign-in settings</Button>
    </form>
  );
}
