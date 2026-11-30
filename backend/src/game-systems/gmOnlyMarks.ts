/**
 * The parts a package's stored definition marks for the GM alone, read
 * from the definition as JSON, whether or not the reader accepts it.
 *
 * A stored definition the reader refuses (one written by a later version of
 * CozyVTT, or edited by hand) cannot say what a part is, but it may still
 * say which parts are the GM's: every object in it with a text `id` and
 * `gmOnly: true` names one. An update or a removal of such a package keeps
 * the values of those parts from everyone but the GM, as it would with the
 * definition read (services/installedGameSystems.ts,
 * services/gameSystemRemoval.ts). A definition whose marks are written some
 * other way names none.
 */

/** How deep the definition is followed: deeper than any package nests. */
const DEPTH = 32;

/** The ids of the parts `definition` marks `gmOnly: true`, wherever they are in it. Never throws. */
export function gmOnlyPartIds(definition: unknown): ReadonlySet<string> {
  const ids = new Set<string>();
  const visit = (value: unknown, depth: number): void => {
    if (depth > DEPTH || typeof value !== 'object' || value === null) return;
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    const entries = Object.entries(value);
    const id = entries.find(([key]) => key === 'id')?.[1];
    const gmOnly = entries.find(([key]) => key === 'gmOnly')?.[1];
    if (typeof id === 'string' && gmOnly === true) ids.add(id);
    for (const [, inner] of entries) visit(inner, depth + 1);
  };
  try {
    visit(definition, 0);
  } catch {
    // A value no JSON column holds; what was found stands.
  }
  return ids;
}
