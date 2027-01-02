import { useEffect, useRef } from 'react';

/**
 * Run `catchUp` each time the connection joins the campaign once what is on
 * screen was first read, or began to be, before that: the first join too, where
 * the page read it while it connected. Keyed on the join (WebSocketContext's
 * joinedEpoch), not on the transport reconnecting: a read made before the
 * socket is in the campaign's room can miss an event sent in between, a pause
 * for instance, and no later event corrects it.
 *
 * What is on screen is read as it comes on the page, so a join from before then
 * needs no catching up. `isRead` is whether that read is in: until it is,
 * nothing is run, and then once for all the joins meanwhile.
 */
export function useOnRejoin(joinedEpoch: number, catchUp: () => void, isRead = true): void {
  const latest = useRef(catchUp);
  latest.current = catchUp;
  /** The join that what is on screen was read after; 0 for none. */
  const readAfter = useRef(joinedEpoch);
  useEffect(() => {
    // Another campaign's joins are counted anew.
    if (joinedEpoch === 0) readAfter.current = 0;
    if (!isRead || joinedEpoch === readAfter.current) return;
    readAfter.current = joinedEpoch;
    latest.current();
  }, [joinedEpoch, isRead]);
}
