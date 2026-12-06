// ============================================
// Confirmed Page
// Where the tab that signed in again at the provider ends up. It tells the tab
// that asked (CurrentPasswordInput) and closes, where the browser lets it.
// ============================================

import { useEffect } from 'react';
import { useLocation } from 'react-router';
import { announceIdentityConfirmed } from '@/services/identityConfirmed';
import { openidErrorFrom } from '@/services/openidErrors';

export default function ConfirmedPage() {
  const error = openidErrorFrom(useLocation().search);
  useEffect(() => {
    announceIdentityConfirmed(error === null);
    if (error === null) window.close();
  }, [error]);

  return (
    <div className="min-h-page flex items-center justify-center bg-linear-to-br/srgb from-soft-cream via-parchment to-warm-amber/20 px-4">
      <main id="main-content" className="glass-panel max-w-md w-full p-8 text-center space-y-2">
        <h1 className="text-2xl font-bold text-brand-ink font-heading">{error ? 'Not Confirmed' : 'Confirmed'}</h1>
        <p role={error ? 'alert' : 'status'} className="text-sm text-warm-gray">
          {error ?? 'Close this tab and go on where you were.'}
        </p>
      </main>
    </div>
  );
}
