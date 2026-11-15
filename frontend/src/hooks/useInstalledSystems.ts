/**
 * Draws a component again whenever the installed game systems the page
 * holds change (game-systems/installedSystems.ts): the list arriving after
 * sign-in, a package updated or disabled, a definition fetched. A component
 * that names or draws a package by asking the registry calls this, so it is
 * not left showing a package as unsupported once the list has come.
 */
import { useSyncExternalStore } from 'react';
import { installedSystemsVersion, subscribeInstalledSystems } from '@/game-systems/installedSystems';

export function useInstalledSystems(): number {
  return useSyncExternalStore(subscribeInstalledSystems, installedSystemsVersion, installedSystemsVersion);
}
