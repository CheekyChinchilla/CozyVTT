import { useCallback, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import socketClient from '@/services/socket';
import { useToast } from '@/contexts/ToastContext';
import { handleUnauthorized, hasWorkOutsideCampaign, leavePageUnasked, onUnsavedWorkReleased } from '@/services/unsavedWork';
import { rememberSignInNotice } from '@/services/signInNotice';
import { loadPage } from '@/services/pageLoad';
import { signInPath } from '@/utils/returnTo';
import { refreshAfterLeavingCampaign } from '@/hooks/queries';
import { offTheSheetEntry, onceOffTheEntry } from '@/components/campaign/compact/sheetHistory';
import type { AccessRevoked } from '@/types';

/** How long the notice of a removal, a leave or a deletion stays up. */
const NOTICE_MS = 10_000;

/**
 * Runs `leave` once nothing on the page is unsaved but what is the campaign's,
 * which cannot be saved any more. An editor lets go only
 * after the server has stored its changes, or the person has discarded them.
 * Another may hold the page by the time its history entry is off, and is
 * waited for in turn. Returns the way to stop waiting.
 */
function onceTheRestIsSaved(leave: () => void): () => void {
  let callOff: (() => void) | undefined;
  const stopHearing = onUnsavedWorkReleased(() => {
    callOff?.();
    if (hasWorkOutsideCampaign()) return;
    callOff = onceOffTheEntry(() => {
      if (hasWorkOutsideCampaign()) return;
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
    // The dashboard's lists are kept for 30 seconds: without this one fetched
    // just before would still show the campaign's card.
    refreshAfterLeavingCampaign(queryClient);
    const leave = () => {
      noLongerOpen();
      showToast(revoked.message, revoked.reason === 'left' ? 'success' : 'warning', NOTICE_MS);
      // In place of the campaign's page, with no open sheet's entry left over it. What is
      // unsaved there still is the campaign's, a note say, so nothing asks whether to stay.
      offTheSheetEntry(() => leavePageUnasked(() => navigate('/dashboard', { replace: true })));
    };
    stopWaiting.current?.();
    if (hasWorkOutsideCampaign()) {
      noLongerOpen();
      stillOpen.current = showToast(`${revoked.message} Your unsaved changes are still open: save them before you leave this page.`, 'warning', NOTICE_MS);
      stopWaiting.current = onceTheRestIsSaved(leave);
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
