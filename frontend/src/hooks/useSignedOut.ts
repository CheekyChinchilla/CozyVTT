import { useEffect, useState } from 'react';
import { isSignedOut, subscribeSignedOut } from '@/services/unsavedWork';

/** Whether the browser was signed out while something on the page was unsaved, which keeps the page where it is (services/unsavedWork). */
export function useSignedOut(): boolean {
  const [signedOut, setSignedOut] = useState(isSignedOut);
  useEffect(() => {
    // It may have changed between the first draw and here.
    setSignedOut(isSignedOut());
    return subscribeSignedOut(setSignedOut);
  }, []);
  return signedOut;
}
