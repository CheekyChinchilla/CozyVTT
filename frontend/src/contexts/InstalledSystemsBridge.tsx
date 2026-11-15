/**
 * InstalledSystemsBridge
 *
 * Keeps the game systems an administrator installed in the registry's store
 * (game-systems/installedSystems.ts) while someone is signed in. Sits inside
 * <AuthProvider> and <QueryClientProvider>; renders nothing.
 *
 * Signed in: keeps the list of systems fetched (useGameSystemsQuery), which
 * fetches it again whenever the page regains focus.
 * Signed out: drops every package and definition held, so the sign-in page
 * and the next account start from the built-in systems alone.
 */

import { useEffect } from 'react';
import { useAuth } from './AuthContext';
import { useGameSystemsQuery } from '@/hooks/queries';
import { clearInstalledSystems } from '@/game-systems/installedSystems';

export function InstalledSystemsBridge() {
  const { authenticated } = useAuth();
  useGameSystemsQuery();
  useEffect(() => {
    if (!authenticated) clearInstalledSystems();
  }, [authenticated]);
  return null;
}
