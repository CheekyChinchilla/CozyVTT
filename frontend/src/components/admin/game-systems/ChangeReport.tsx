/**
 * What a package update changes for the sheets already stored, in plain
 * words: the parts added, the parts taken away, the parts whose stored
 * shape differs, and the parts the GM alone reads now or everyone does.
 * Labels and order are left out by the server, as they change nothing
 * stored.
 *
 * Every id is the package's own text, shown as text.
 */

import type { PackageChangeReport, PackagePartRef, StoredShapeChange } from '@/types/adminGameSystems';

const list = (ids: readonly string[]) => ids.join(', ');
const inColumn = (column: string | undefined) => (column === undefined ? '' : ` in column ${column}`);
const rowsBy = (side: 'fixed' | 'free') => (side === 'fixed' ? "the package's" : "the player's");

/** One change to a part's stored shape, in words. */
export function describeChange(change: StoredShapeChange): string {
  switch (change.kind) {
    case 'type': return `now a ${change.to}, was a ${change.from}`;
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

/** Whether the report names nothing. */
export function reportsNothing(report: PackageChangeReport): boolean {
  return report.added.length + report.removed.length + report.changed.length + report.gmOnlyChanged.length === 0;
}

export function ChangeReport({ report }: { report: PackageChangeReport }) {
  if (reportsNothing(report)) {
    return <p className="text-xs text-warm-gray">Nothing this sheet stores is added, taken away or changed.</p>;
  }
  const lines = [
    ...report.added.map((entry) => `Added: ${part(entry)}`),
    ...report.removed.map((entry) => `Removed: ${part(entry)}${entry.stored ? '' : ', worked out and never stored'}`),
    ...report.changed.map((entry) => `Changed: ${part(entry)}: ${entry.changes.map(describeChange).join('; ')}`),
    ...report.gmOnlyChanged.map((entry) => (entry.gmOnly ? `Now for the GM alone: ${entry.id}` : `Everyone can now read: ${entry.id}`)),
  ];
  return (
    <ul className="list-disc pl-5 space-y-0.5 text-xs text-stone-gray wrap-anywhere">
      {lines.map((line, index) => <li key={index}>{line}</li>)}
    </ul>
  );
}

export default ChangeReport;
