import { useCallback, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import socketClient from '@/services/socket';
import { useToast } from '@/contexts/ToastContext';
import { handleUnauthorized, hasUnsavedWork, onUnsavedWorkReleased } from '@/services/unsavedWork';
import { rememberSignInNotice } from '@/services/signInNotice';
import { loadPage } from '@/services/pageLoad';
import { signInPath } from '@/utils/returnTo';
import { refreshAfterLeavingCampaign } from '@/hooks/queries';
import { onSheetEntry } from '@/components/campaign/compact/sheetHistory';
import type { AccessRevoked } from '@/types';

/** How long the notice of a removal, a leave or a deletion stays up. */
const NOTICE_MS = 10_000;

/** How often, and how many times, a page about to leave looks whether its history entry has come off. */
const LEAVE_CHECK_MS = 50;
const LEAVE_CHECKS = 10;

/**
 * Runs `leave` once nothing on the page is unsaved. An editor lets go only
 * after the server has stored its changes, or the person has discarded them.
 * The history entry it held comes off a moment later (compact/sheetHistory),
 * and that Back would undo a move made before it: a page still on such an
 * entry is given that moment, and leaves anyway when a window that holds
 * nothing keeps it. Returns the way to stop waiting.
 */
function onceNothingIsUnsaved(leave: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = (checksLeft: number) => {
    if (hasUnsavedWork()) return;
    if (onSheetEntry() && checksLeft > 0) {
      timer = setTimeout(look, LEAVE_CHECK_MS, checksLeft - 1);
      return;
    }
    stop();
    leave();
  };
  const stopHearing = onUnsavedWorkReleased(() => {
    clearTimeout(timer);
    timer = setTimeout(look, LEAVE_CHECK_MS, LEAVE_CHECKS);
  });
  const stop = () => {
    stopHearing();
    clearTimeout(timer);
  };
  return stop;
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
 * and goes, and a lost sign-in is shown in the editor, as any other lost
 * sign-in is.
 *
 * Returns the same handler, for the page's own Leave Campaign: the tab that
 * leaves is told by the server's answer and by its socket, in either order,
 * and a notice the page has acted on is not acted on again, so it is said
 * once.
 */
export function useAccessRevoked(): (revoked: AccessRevoked) => void {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const actedOn = useRef<string | null>(null);
  const stopWaiting = useRef<(() => void) | null>(null);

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
    // The dashboard's lists are kept for 30 seconds: without this one fetched
    // just before would still show the campaign's card.
    refreshAfterLeavingCampaign(queryClient);
    const leave = () => {
      showToast(revoked.message, revoked.reason === 'left' ? 'success' : 'warning', NOTICE_MS);
      navigate('/dashboard', { replace: true });
    };
    stopWaiting.current?.();
    if (hasUnsavedWork()) {
      showToast(`${revoked.message} Your unsaved changes are still open: save them before you leave this page.`, 'warning', NOTICE_MS);
      stopWaiting.current = onceNothingIsUnsaved(leave);
      return;
    }
    leave();
  }, [navigate, showToast, queryClient]);

  // The person has left the page themselves.
  useEffect(() => () => stopWaiting.current?.(), []);

  useEffect(() => {
    socketClient.on('campaign.access.revoked', onRevoked);
    return () => socketClient.off('campaign.access.revoked', onRevoked);
  }, [onRevoked]);

  return onRevoked;
}
