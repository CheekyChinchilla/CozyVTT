import { useEffect, useLayoutEffect } from 'react';
import { holdUnsavedWork, type WorkHeld } from '@/services/unsavedWork';
import { askWhetherSignedInAgain, keepSessionAlive, SESSION_KEEPALIVE_MS } from '@/services/sessionKeepAlive';
import { useSignedOut } from './useSignedOut';

/**
 * While an editor has unsaved changes, keeps the session from running out
 * and keeps the page where it is if it is lost anyway, so the changes are not
 * taken with it (see services/unsavedWork). Answers whether the browser has
 * been signed out meanwhile, which the editor then says. Whoever signs in again in another tab and comes
 * back is found to be signed in as the page is shown.
 */
export function useUnsavedWorkGuard(hasUnsavedChanges: boolean, { ofCampaign = false }: Pick<WorkHeld, 'ofCampaign'> = {}): boolean {
  const signedOut = useSignedOut();

  // As the first change is drawn, before anything can close the editor.
  useLayoutEffect(() => {
    if (!hasUnsavedChanges) return undefined;
    const release = holdUnsavedWork({ ofCampaign, hasNotice: true });
    // At once as well: the sheet may have sat open for most of the hour.
    void keepSessionAlive();
    const intervalId = setInterval(() => void keepSessionAlive(), SESSION_KEEPALIVE_MS);
    return () => {
      clearInterval(intervalId);
      release();
    };
  }, [hasUnsavedChanges, ofCampaign]);

  useEffect(() => {
    if (!signedOut || !hasUnsavedChanges) return undefined;
    const ask = () => {
      if (document.visibilityState === 'visible') void askWhetherSignedInAgain();
    };
    window.addEventListener('focus', ask);
    document.addEventListener('visibilitychange', ask);
    return () => {
      window.removeEventListener('focus', ask);
      document.removeEventListener('visibilitychange', ask);
    };
  }, [signedOut, hasUnsavedChanges]);

  return signedOut && hasUnsavedChanges;
}
