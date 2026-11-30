/**
 * Which parts of a package's sheet everyone reads: from its definition as
 * the reader accepted it (openPartIds), and from a stored definition the
 * reader refuses (provenOpenPartIds).
 *
 * A stored definition the reader refuses (one a later version of CozyVTT
 * wrote, or a row edited by hand) cannot say for certain what a part is.
 * A value on a sheet is then the GM's unless that definition proves its part
 * open: the definition is of the package format this server reads
 * (PACKAGE_FORMAT), and the part is found where that format puts parts, a
 * section of `sheet.sections` or a field of a group's `fields`, with a text
 * `id` and no `gmOnly: true`. A definition of another format proves nothing
 * open. An update or a removal of such a package treats every other value as
 * the GM's (services/installedGameSystems.ts, services/gameSystemRemoval.ts).
 * keepInStep.test.ts holds the two readings to each other on the packages
 * the tests keep.
 */

import { PACKAGE_FORMAT, type SystemPackage } from '../validators/systemPackage/schema';

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The value under one of an object's own keys; undefined for any other. */
function own(value: unknown, key: string): unknown {
  return isRecord(value) && Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;
}

/** The ids of the parts of `definition` everyone reads. */
export function openPartIds(definition: SystemPackage): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const section of definition.sheet.sections) {
    if (section.type === 'group') {
      for (const field of section.fields) if (field.gmOnly !== true) ids.add(field.id);
    } else if (section.gmOnly !== true) ids.add(section.id);
  }
  return ids;
}

/** The ids of the parts a stored definition proves open; none where it is not of this server's package format. Never throws. */
export function provenOpenPartIds(stored: unknown): ReadonlySet<string> {
  const ids = new Set<string>();
  try {
    if (own(stored, 'cozyVttPackage') !== PACKAGE_FORMAT) return ids;
    const sections = own(own(stored, 'sheet'), 'sections');
    if (!Array.isArray(sections)) return ids;
    const open = (part: unknown): string | null => {
      const id = own(part, 'id');
      return typeof id === 'string' && own(part, 'gmOnly') !== true ? id : null;
    };
    for (const section of sections) {
      if (own(section, 'type') === 'group') {
        // A group marked for the GM proves none of its fields open.
        if (own(section, 'gmOnly') === true) continue;
        const fields = own(section, 'fields');
        for (const field of Array.isArray(fields) ? fields : []) {
          const id = open(field);
          if (id !== null) ids.add(id);
        }
        continue;
      }
      const id = open(section);
      if (id !== null) ids.add(id);
    }
  } catch {
    // A value no JSON column holds: what was found stands.
  }
  return ids;
}
