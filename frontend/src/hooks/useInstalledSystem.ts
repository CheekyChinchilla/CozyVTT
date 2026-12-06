/**
 * The registry's entry for the game system a character, template or
 * campaign names, with its definition fetched when it is an installed
 * package: what a sheet of one is drawn from.
 *
 * The entry answers from the list of systems at once, and with the
 * package's definition and read formulas once they are held. A package the
 * list leaves out (a disabled one) is asked for by its id. An id the page
 * holds no package for (while its definition loads, or once the server has
 * answered 404) is answered by an unsupported entry, never by the entry of
 * no system, which would draw or name it as Flexible.
 *
 * `definitionMissing` is set when the server answers 404: no such package
 * for this user, or one it could not load. Such a sheet shows as an
 * unsupported system's does, read-only. `definitionError` is set for any
 * other failure, a definition the page cannot read among them. Nothing is
 * fetched for a built-in system or none, nor while signed out.
 */
import { useCallback, useEffect } from 'react';
import type { SystemEntry } from '@/game-systems/entry';
import { isBuiltInSystem, isKnownSystem, systemEntry } from '@/game-systems/registry';
import { heldDefinition, holdDefinition } from '@/game-systems/installedSystems';
import { UNSUPPORTED_SYSTEM_LABEL } from '@/constants/game-systems';
import { useGameSystemDefinitionQuery } from '@/hooks/queries';
import { useInstalledSystems } from '@/hooks/useInstalledSystems';
import { apiErrorStatus } from '@/utils/errors';

/** A system id the page holds no entry for: a package not listed and whose definition is not held. */
export interface UnsupportedSystem {
  readonly kind: 'unsupported';
  readonly id: string;
  readonly label: string;
}

export interface InstalledSystem {
  entry: SystemEntry | UnsupportedSystem;
  /** Set while a package's definition is being fetched and none is held. */
  definitionLoading: boolean;
  /** Set when the server answered 404: it has no definition of the package for this user. */
  definitionMissing: boolean;
  /** Set when the definition could not be had for another reason, or the page cannot read it. */
  definitionError: boolean;
  /** Fetches the definition again, as Try again does where it could not be had. */
  retryDefinition: () => void;
}

export function useInstalledSystem(id: string | null): InstalledSystem {
  useInstalledSystems();
  const isPackage = id !== null && id !== '' && !isBuiltInSystem(id);
  const query = useGameSystemDefinitionQuery(isPackage ? id : null);
  const { data, refetch } = query;
  const retryDefinition = useCallback(() => { void refetch(); }, [refetch]);
  // A definition the cache kept, held again after the store was emptied on signing out.
  useEffect(() => {
    if (data && heldDefinition(data.id)?.checksum !== data.checksum) holdDefinition(data.id, data.checksum, data.definition);
  }, [data]);

  if (!isPackage) return { entry: systemEntry(id), definitionLoading: false, definitionMissing: false, definitionError: false, retryDefinition };
  const entry: SystemEntry | UnsupportedSystem = isKnownSystem(id)
    ? systemEntry(id)
    : { kind: 'unsupported', id, label: UNSUPPORTED_SYSTEM_LABEL };
  const definitionMissing = query.isError && apiErrorStatus(query.error) === 404;
  const definitionError = query.isError && !definitionMissing;
  const held = entry.kind === 'package' && entry.definition !== null;
  return { entry, definitionLoading: !held && query.isLoading, definitionMissing, definitionError, retryDefinition };
}
