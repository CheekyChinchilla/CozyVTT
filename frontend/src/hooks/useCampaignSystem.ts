/**
 * The game system of the campaign the page shows, with an installed
 * package's definition fetched and held (useInstalledSystem), so everything
 * at the table that asks the registry (the roster, the map, the turn order,
 * the roll picker, the NPC editor) answers for the package once it has come.
 * Until it has, and where it cannot be had, they answer as for no system.
 * Nothing is fetched for a system CozyVTT ships or none.
 *
 * Mount it once, where the campaign page loads.
 */
import type { SystemId } from '@/types';
import { useInstalledSystem, type InstalledSystem } from './useInstalledSystem';

export function useCampaignSystem(gameSystem: SystemId | null | undefined): InstalledSystem {
  return useInstalledSystem(gameSystem ?? null);
}
