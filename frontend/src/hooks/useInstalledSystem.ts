/**
 * The registry's entry for the game system a character, template or
 * campaign names, with its definition fetched when it is an installed
 * package: what a sheet of one is drawn from.
 *
 * The entry answers from the list of systems at once, and with the
 * package's definition and read formulas once they are held. A package the
 * list leaves out (a disabled one) is asked for by its id. `definitionMissing`
 * is set when the server answers 404 (no such package for this user, or one
 * it could not load) or sends one the page cannot read: such a sheet shows as
 * an unsupported system's does, read-only. Nothing is fetched for a built-in
 * system or none.
 */
import { useEffect } from 'react';
import type { SystemEntry } from '@/game-systems/entry';
import { isBuiltInSystem, systemEntry } from '@/game-systems/registry';
import { heldDefinition, holdDefinition } from '@/game-systems/installedSystems';
import { UnreadableDefinitionError, useGameSystemDefinitionQuery } from '@/hooks/queries';
import { useInstalledSystems } from '@/hooks/useInstalledSystems';
import { apiErrorStatus } from '@/utils/errors';

export interface InstalledSystem {
  entry: SystemEntry;
  /** Set while a package's definition is being fetched and none is held. */
  definitionLoading: boolean;
  /** Set when the server has no definition of the package for this user, or one the page cannot read. */
  definitionMissing: boolean;
}

export function useInstalledSystem(id: string | null): InstalledSystem {
  useInstalledSystems();
  const isPackage = id !== null && id !== '' && !isBuiltInSystem(id);
  const query = useGameSystemDefinitionQuery(isPackage ? id : null);
  const { data } = query;
  // A definition the cache kept, held again after the store was emptied on signing out.
  useEffect(() => {
    if (data && heldDefinition(data.id)?.checksum !== data.checksum) holdDefinition(data.id, data.checksum, data.definition);
  }, [data]);

  const entry = systemEntry(id);
  if (!isPackage) return { entry, definitionLoading: false, definitionMissing: false };
  const definitionMissing = query.isError
    && (query.error instanceof UnreadableDefinitionError || apiErrorStatus(query.error) === 404);
  const held = entry.kind === 'package' && entry.definition !== null;
  return { entry, definitionLoading: !held && !definitionMissing && query.isPending, definitionMissing };
}
