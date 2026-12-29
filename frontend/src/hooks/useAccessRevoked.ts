import { useCallback, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import socketClient from '@/services/socket';
import { useToast } from '@/contexts/ToastContext';
import { handleUnauthorized, hasUnsavedWork, onUnsavedWorkReleased } from '@/services/unsavedWork';
import { rememberSignInNotice } from '@/services/signInNotice';
import { loadPage } from '@/services/pageLoad';
import { markPageGone } from '@/services/gonePage';
import { endPress } from '@/services/passOver';
import { signInPath } from '@/utils/returnTo';
import { refreshAfterLeavingCampaign } from '@/hooks/queries';
import { onceOffTheEntry } from '@/components/campaign/compact/sheetHistory';
import type { AccessRevoked } from '@/types';

/** How long the notice of a removal, a leave or a deletion stays up. */
const NOTICE_MS = 10_000;

/**
 * Runs `leave` once nothing on the page is unsaved. An editor lets go only
 * after the server has stored its changes, or the person has discarded them.
 * Another may hold the page by the time its history entry is off, and is
 * waited for in turn. Returns the way to stop waiting.
 */
function onceNothingIsUnsaved(leave: () => void): () => void {
  let callOff: (() => void) | undefined;
  const stopHearing = onUnsavedWorkReleased(() => {
    callOff?.();
    callOff = onceOffTheEntry(() => {
      if (hasUnsavedWork()) return;
      stopHearing();
      leave();
    });
  });
  return () => {
    stopHearing();
    callOff?.();
  };
}

/**
 * What the campaign page does when the server says its connection may no
 * longer use the campaign (`campaign.access.revoked`).
 *
 * Removed from the campaign, left it, the campaign deleted, or not a member
 * of it (a page that reconnects after one of those, or the address of a
 * campaign the person is not in): say so and go to the dashboard. An ended
 * sign-in: go to the sign-in page, which shows the reason, and back to this
 * page after. Either way an editor holding unsaved
 * changes keeps the page where it is (services/unsavedWork): the removal is
 * said and the changes can still be saved, after which the page says it again
 * without them and goes, and a lost sign-in is shown in the editor, as any other lost
 * sign-in is.
 *
 * Whichever way the person then goes, Back does not lead to the campaign's
 * page again (services/gonePage).
 *
 * Returns the same handler, for the page's own Leave Campaign: the tab that
 * leaves is told by the server's answer and by its socket, in either order,
 * and a notice the page has acted on is not acted on again, so it is said
 * once.
 */
export function useAccessRevoked(): (revoked: AccessRevoked) => void {
  const navigate = useNavigate();
  const { showToast, dismissToast } = useToast();
  const queryClient = useQueryClient();
  const actedOn = useRef<string | null>(null);
  const stopWaiting = useRef<(() => void) | null>(null);
  /** The message that changes are still open, which is not true for longer than they are. */
  const stillOpen = useRef<string | null>(null);
  const noLongerOpen = useCallback(() => {
    if (stillOpen.current !== null) dismissToast(stillOpen.current);
    stillOpen.current = null;
  }, [dismissToast]);

  const onRevoked = useCallback((revoked: AccessRevoked) => {
    if (revoked.reason === 'signed-out') {
      handleUnauthorized(window.location.pathname, () => {
        rememberSignInNotice(revoked.message);
        loadPage(signInPath(`${window.location.pathname}${window.location.search}`));
      });
      return;
    }
    const notice = `${revoked.campaignId ?? ''}|${revoked.reason}`;
    if (actedOn.current === notice) return;
    actedOn.current = notice;
    markPageGone();
    // Taken off a page in use, the person goes to the dashboard. One that Back has
    // just come to, and is refused, is passed over (services/passOver).
    if (revoked.reason !== 'not-member') endPress();
    // The dashboard's lists are kept for 30 seconds: without this one fetched
    // just before would still show the campaign's card.
    refreshAfterLeavingCampaign(queryClient);
    const leave = () => {
      noLongerOpen();
      showToast(revoked.message, revoked.reason === 'left' ? 'success' : 'warning', NOTICE_MS);
      navigate('/dashboard', { replace: true });
    };
    stopWaiting.current?.();
    if (hasUnsavedWork()) {
      noLongerOpen();
      stillOpen.current = showToast(`${revoked.message} Your unsaved changes are still open: save them before you leave this page.`, 'warning', NOTICE_MS);
      stopWaiting.current = onceNothingIsUnsaved(leave);
      return;
    }
    leave();
  }, [navigate, showToast, noLongerOpen, queryClient]);

  // The person has left the page themselves.
  useEffect(() => () => {
    stopWaiting.current?.();
    noLongerOpen();
  }, [noLongerOpen]);

  useEffect(() => {
    socketClient.on('campaign.access.revoked', onRevoked);
    return () => socketClient.off('campaign.access.revoked', onRevoked);
  }, [onRevoked]);

  return onRevoked;
}
