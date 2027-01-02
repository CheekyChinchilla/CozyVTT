import { useSyncExternalStore } from 'react';
import { isSignedOut, subscribeSignedOut } from '@/services/signInEnded';

/** Whether the server has said that this browser is not signed in, on a page that stayed where it is (services/signInEnded). */
export const useSignedOut = (): boolean => useSyncExternalStore(subscribeSignedOut, isSignedOut);
