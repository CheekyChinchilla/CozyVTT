// ============================================
// Says that the map on screen could not be loaded
//
// The page asks for a map a few times before it gives up (getMap in
// services/api.ts): as it loads, after its connection was lost, and when
// something on the map changed that it has to read again. What is on screen
// then lacks the map's tokens, or shows them as they were. This says so over
// the map and offers to try again, until the map is read or the server sends it.
// ============================================

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { useCampaign } from '@/contexts/CampaignContext';
import { useToast } from '@/contexts/ToastContext';
import { useGameStore } from '@/stores/gameStore';
import Button from '@/components/ui/Button';
import { focusTheMap } from './PreparingBanner';

export default function MapLoadNotice() {
  const isMapNotRead = useGameStore((s) => s.isMapNotRead);
  const { readMapAgain } = useCampaign();
  const { showToast } = useToast();
  const [isReading, setIsReading] = useState(false);

  /** Whether the button was pressed for the notice that is up. */
  const isPressed = useRef(false);

  const tryAgain = async () => {
    isPressed.current = true;
    setIsReading(true);
    await readMapAgain();
    setIsReading(false);
    if (useGameStore.getState().isMapNotRead) {
      showToast('The map still could not be loaded. Check your connection, then try again in a moment.', 'error');
    }
  };

  // The button held the keyboard, and has gone: it goes to the map.
  useEffect(() => {
    if (isMapNotRead || !isPressed.current) return;
    isPressed.current = false;
    const focused = document.activeElement;
    if (!focused || focused === document.body || !focused.isConnected) focusTheMap();
  }, [isMapNotRead]);

  // The region stays on the page, so that a screen reader reads what comes into it.
  return (
    <div role="alert">
      {isMapNotRead && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 bg-warning/10 border-b border-warning/30 text-warning-ink">
          <p className="flex flex-1 basis-60 items-center gap-1.5 text-xs">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>The map could not be loaded in full, so tokens may be missing or out of place.</span>
          </p>
          <Button type="button" variant="secondary" size="sm" onClick={() => { void tryAgain(); }} loading={isReading}>
            Try again
          </Button>
        </div>
      )}
    </div>
  );
}
