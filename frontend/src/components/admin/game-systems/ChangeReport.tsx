/**
 * What a package update changes for the sheets already stored, in plain
 * words: the parts added, the parts taken away, the parts whose stored
 * shape differs, and the parts the GM alone reads now or everyone does;
 * then the same for the parts of a creature, each line marked as one.
 * Labels and order are left out by the server, as they change nothing
 * stored.
 *
 * Every id is the package's own text, shown as text.
 */

import type { CreaturePartsReport, PackageChangeReport, PackagePartRef, StoredShapeChange } from '@/types/adminGameSystems';

const list = (ids: readonly string[]) => ids.join(', ');
const inColumn = (column: string | undefined) => (column === undefined ? '' : ` in column ${column}`);
const rowsBy = (side: 'fixed' | 'free') => (side === 'fixed' ? "the package's" : "the player's");

/** What a change of a part's type keeps of the values stored, where it keeps any. */
function typeChangeKeeps(from: string, to: string): string {
  if (from === 'text' && to === 'longtext') return ': every value stays';
  if (from === 'longtext' && to === 'text') {
    return ': a value of one line that fits stays; any other keeps its first line, cut to fit, and the whole value moves to Values no longer on the sheet';
  }
  return '';
}

/** One change to a part's stored shape, in words. */
export function describeChange(change: StoredShapeChange): string {
  switch (change.kind) {
    case 'type': return `now a ${change.to}, was a ${change.from}${typeChangeKeeps(change.from, change.to)}`;
    case 'nameField': return "now holds the character's name";
    case 'bounds': return `a narrower range of numbers, or whole numbers only${inColumn(change.column)}`;
    case 'optionsRemoved': return `choices taken away${inColumn(change.column)}: ${list(change.options)}`;
    case 'resourceParts': {
      const parts = [
        change.gained.length > 0 ? `now stores ${list(change.gained)}` : null,
        change.lost.length > 0 ? `no longer stores ${list(change.lost)}` : null,
      ].filter((part) => part !== null);
      return parts.join('; ');
    }
    case 'checkableRemoved': return 'entries can no longer be ticked';
    case 'tableRows': return `rows were ${rowsBy(change.from)}, now ${rowsBy(change.to)}`;
    case 'columnsRemoved': return `columns no longer stored: ${list(change.columns)}`;
    case 'columnType': return `column ${change.column} now a ${change.to}, was a ${change.from}`;
    case 'rowsRemoved': return `rows taken away: ${list(change.rows)}`;
    default: {
      // A kind added to StoredShapeChange fails to compile here until it is described.
      const undescribed: never = change;
      return undescribed;
    }
  }
}

const part = ({ id, type }: PackagePartRef) => `${id} (${type})`;

const partsCount = (parts: CreaturePartsReport) => parts.added.length + parts.removed.length + parts.changed.length;

/** Whether the report names nothing. */
export function reportsNothing(report: PackageChangeReport): boolean {
  return partsCount(report) + report.gmOnlyChanged.length + partsCount(report.creatures) === 0;
}

/** The parts added, taken away and changed, a line each, each begun with `before`. */
function partLines(parts: CreaturePartsReport, before: string): string[] {
  return [
    ...parts.added.map((entry) => `${before}Added: ${part(entry)}`),
    ...parts.removed.map((entry) => `${before}Removed: ${part(entry)}${entry.stored ? '' : ', worked out and never stored'}`),
    ...parts.changed.map((entry) => `${before}Changed: ${part(entry)}: ${entry.changes.map(describeChange).join('; ')}`),
  ];
}

export function ChangeReport({ report }: { report: PackageChangeReport }) {
  if (reportsNothing(report)) {
    return <p className="text-xs text-warm-gray">Nothing this sheet or its creatures store is added, taken away or changed.</p>;
  }
  const lines = [
    ...partLines(report, ''),
    ...report.gmOnlyChanged.map((entry) => (entry.gmOnly ? `Now for the GM alone: ${entry.id}` : `Everyone can now read: ${entry.id}`)),
    ...partLines(report.creatures, 'Creatures, '),
  ];
  return (
    <ul className="list-disc pl-5 space-y-0.5 text-xs text-stone-gray wrap-anywhere">
      {lines.map((line, index) => <li key={index}>{line}</li>)}
    </ul>
  );
}

export default ChangeReport;
