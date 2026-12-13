/**
 * What a package update changes for the sheets already stored, in plain
 * words: each part by the label the sheet shows, what happens to the values
 * players and GMs have written there, and what the administrator can do
 * about it. The server's change report names the labels (and the title of
 * the group a part is in), so no id and no type name of the package's
 * format reaches this page's text; a part's type is said in ordinary words
 * (TYPE_WORDS).
 *
 * The lines for the parts of a creature say the same, for creatures: what
 * does not fit is written into their notes.
 *
 * A part that takes more than it did (a choice, a column or a row given,
 * a range made wider) gets a line on the sheets alone: a value kept under
 * Values no longer on the sheet that fits it again comes back. A creature's
 * values never come back from its notes, so the server names none for it.
 *
 * Every label is the package's own text, shown as text.
 */

import type {
  CreaturePartsReport, PackageChangeReport, PackageNamed, PackagePartChanged, PackagePartRef, PackagePartType, PackagePartWidened,
  StoredShapeChange, StoredShapeWidening,
} from '@/types/adminGameSystems';
import { joinAnd } from './wording';

/** Whose values are changed, and where what does not fit goes: the character sheets or the creatures. */
interface Target {
  /** Whose values they are, as a noun. */
  holders: string;
  /** What they did with a text part, as a clause. */
  wrote: string;
  /** Who adds the rows of a table whose rows are not the package's. */
  adder: string;
  /** Where what does not fit goes, after "moves" (`goes`) and after "move" (`go`). */
  goes: string;
  go: string;
  /** Where it is kept, after "keep it in". */
  keptIn: string;
}

const SHEETS: Target = {
  holders: 'characters',
  wrote: 'what players wrote',
  adder: 'the players',
  goes: 'moves to Values no longer on the sheet',
  go: 'move to Values no longer on the sheet',
  keptIn: 'Values no longer on the sheet',
};

const CREATURES: Target = {
  holders: 'creatures',
  wrote: 'what the creatures hold',
  adder: 'the GM',
  goes: 'is written into their notes',
  go: 'are written into their notes',
  keptIn: 'their notes',
};

/** A part's type, as a person says it. */
const TYPE_WORDS: Record<PackagePartType, string> = {
  text: 'a one-line text',
  longtext: 'a long text',
  number: 'a number',
  boolean: 'a yes or no box',
  select: 'a list of choices',
  computed: 'a worked-out value',
  resource: 'a counter with a maximum',
  table: 'a table',
  list: 'a list',
};

/** A table column's type, as a person says it. */
const COLUMN_TYPE_WORDS: Record<Extract<StoredShapeChange, { kind: 'columnType' }>['to'], string> = {
  label: 'a label',
  text: 'a one-line text',
  number: 'a number',
  boolean: 'a yes or no box',
  select: 'a list of choices',
  computed: 'a worked-out value',
};

type NumbersTaken = { min?: number; max?: number; integer: boolean };

/** What a number part now takes, in words: "whole numbers from 0 to 20". */
function numbersTaken({ min, max, integer }: NumbersTaken): string {
  const kind = integer ? 'whole numbers' : 'numbers';
  if (min !== undefined && max !== undefined) return `${kind} from ${min} to ${max}`;
  if (min !== undefined) return `${kind} of ${min} or more`;
  if (max !== undefined) return `${kind} of ${max} or less`;
  return kind;
}

/** Which values no longer fit a number part: those outside its range, and those with a fraction where it must be whole. */
function misfits({ min, max, integer }: NumbersTaken): string {
  return [min !== undefined || max !== undefined ? 'outside that' : null, integer ? 'with a fraction' : null]
    .filter((part) => part !== null)
    .join(' or ');
}

/** The lines for one change to a part, a sentence each. `name` is the part as the lines show it. */
export function describeChange(change: StoredShapeChange, name: string, target: Target = SHEETS): string[] {
  const { holders, go, goes } = target;
  const columnOf = (column: PackageNamed) => `the column ${column.label} of ${name}`;
  const startingWith = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
  switch (change.kind) {
    case 'type': {
      const { from, to } = change;
      if (from === 'computed') return [`${name} was worked out and is now ${TYPE_WORDS[to]}. Nothing was stored for it, so it starts empty.`];
      if (from === 'text' && to === 'longtext') return [`${name} becomes ${TYPE_WORDS[to]}; ${target.wrote} stays.`];
      if (from === 'longtext' && to === 'text') {
        return [`${name} becomes ${TYPE_WORDS[to]}. A value of one line that fits stays; any other keeps its first line, cut to fit, and the whole value ${goes}.`];
      }
      return [`${name} becomes ${TYPE_WORDS[to]}; what ${holders} hold there ${goes}.`];
    }
    case 'nameField':
      return [`${name} now holds the character's name; a value that is empty, or too long for a name, ${goes}.`];
    case 'bounds': {
      const unfit = misfits(change);
      const subject = change.column === undefined ? name : columnOf(change.column);
      return [`${startingWith(subject)} now takes ${numbersTaken(change)}${unfit === '' ? '' : `; values ${unfit} ${go}`}.`];
    }
    case 'optionsRemoved': {
      const labels = change.options.map((option) => option.label);
      const one = labels.length === 1;
      const from = change.column === undefined ? name : columnOf(change.column);
      return [`${one ? 'The choice' : 'The choices'} ${joinAnd(labels)} ${one ? 'is' : 'are'} removed from ${from}; ${holders} that chose ${one ? 'it' : 'one'} keep it in ${target.keptIn}, and the choice starts empty.`];
    }
    case 'resourceParts': {
      const lines: string[] = [];
      if (change.gained.includes('maximum')) lines.push(`${name} now has a maximum that is typed on the sheet.`);
      if (change.gained.includes('temporary')) lines.push(`${name} now also keeps temporary points.`);
      if (change.lost.includes('maximum')) lines.push(`${name} no longer keeps a typed maximum, because the package now gives it; the maximums ${holders} typed ${go}.`);
      if (change.lost.includes('temporary')) lines.push(`${name} no longer has temporary points; the ones ${holders} hold ${go}.`);
      return lines;
    }
    case 'checkableRemoved':
      return [`The entries of ${name} can no longer be ticked; the ticks ${holders} set ${go}.`];
    case 'tableRows':
      return [change.to === 'free'
        ? `${name} now has rows that ${target.adder} add, instead of rows the package sets; what ${holders} hold in it ${goes}.`
        : `${name} now has rows the package sets, instead of rows that ${target.adder} add; what ${holders} hold in it ${goes}.`];
    case 'columnsRemoved': {
      const labels = change.columns.map((column) => column.label);
      const one = labels.length === 1;
      return [`${one ? 'The column' : 'The columns'} ${joinAnd(labels)} no longer ${one ? 'holds' : 'hold'} values in ${name}; what ${holders} hold in ${one ? 'it' : 'them'} ${goes}.`];
    }
    case 'columnType':
      return [`${startingWith(columnOf(change.column))} becomes ${COLUMN_TYPE_WORDS[change.to]}; what ${holders} hold in it ${goes}.`];
    case 'rowsRemoved': {
      const labels = change.rows.map((row) => row.label);
      const one = labels.length === 1;
      return [`${one ? 'The row' : 'The rows'} ${joinAnd(labels)} ${one ? 'is' : 'are'} removed from ${name}; what ${holders} hold in ${one ? 'it' : 'them'} ${goes}.`];
    }
    default: {
      // A kind added to StoredShapeChange fails to compile here until it is described.
      const undescribed: never = change;
      return undescribed;
    }
  }
}

/** What a line for a part that takes more ends with: values kept for it come back. */
const COME_BACK = 'values kept in Values no longer on the sheet that fit come back';

/** The line for one way a part takes more than it did. `name` is the part as the lines show it. */
export function describeWidening(widening: StoredShapeWidening, name: string): string {
  const columnOf = (column: PackageNamed) => `the column ${column.label} of ${name}`;
  const startingWith = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
  const counted = (labels: string[], singular: string, plural: string) => `${labels.length === 1 ? singular : plural} ${joinAnd(labels)}`;
  switch (widening.kind) {
    case 'bounds': {
      const subject = widening.column === undefined ? name : columnOf(widening.column);
      return `${startingWith(subject)} now takes ${numbersTaken(widening)}; ${COME_BACK}.`;
    }
    case 'optionsAdded': {
      const labels = widening.options.map((option) => option.label);
      const into = widening.column === undefined ? name : columnOf(widening.column);
      return `${counted(labels, 'The choice', 'The choices')} ${labels.length === 1 ? 'is' : 'are'} added to ${into}; ${COME_BACK}.`;
    }
    case 'columnsAdded': {
      const labels = widening.columns.map((column) => column.label);
      return `${counted(labels, 'The column', 'The columns')} now ${labels.length === 1 ? 'holds' : 'hold'} values in ${name}; ${COME_BACK}.`;
    }
    case 'rowsAdded': {
      const labels = widening.rows.map((row) => row.label);
      return `${counted(labels, 'The row', 'The rows')} ${labels.length === 1 ? 'is' : 'are'} added to ${name}; ${COME_BACK}.`;
    }
    case 'checkableAdded':
      return `The entries of ${name} can now be ticked; ${COME_BACK}.`;
    case 'nameFieldLeft':
      return `${name} no longer holds the character's name; ${COME_BACK}.`;
    case 'belowZero':
      // A current value that left for being below zero stays where it is: the counter holds 0 in its place.
      return `${name} can now go below 0.`;
    default: {
      // A kind added to StoredShapeWidening fails to compile here until it is described.
      const undescribed: never = widening;
      return undescribed;
    }
  }
}

const partsCount = (parts: CreaturePartsReport) => parts.added.length + parts.removed.length + parts.changed.length;

/** Whether the report names nothing. */
export function reportsNothing(report: PackageChangeReport): boolean {
  return partsCount(report) + report.widened.length + report.gmOnlyChanged.length + partsCount(report.creatures) === 0;
}

type GmOnlyChanged = PackageChangeReport['gmOnlyChanged'];

/** Each part's name as the lines show it: its label, and the group it is in where another part named has the same label. */
function nameFor(parts: CreaturePartsReport, widened: PackagePartWidened[], gmOnly: GmOnlyChanged): (part: { label: string; section: string | null }) => string {
  const seen = new Map<string, number>();
  const others = [...parts.added, ...parts.removed, ...parts.changed, ...gmOnly];
  // A part that takes more and is named already counts once.
  const listed = new Set(others.map((part) => part.id));
  for (const { label } of [...others, ...widened.filter((part) => !listed.has(part.id))]) seen.set(label, (seen.get(label) ?? 0) + 1);
  return ({ label, section }) => ((seen.get(label) ?? 0) > 1 && section !== null ? `${label} (in ${section})` : label);
}

/**
 * The lines for the parts of a sheet or of a creature: what is taken away or
 * changed first, as that is where values move; then what takes more, where
 * values come back; then what is added.
 */
function describeParts(parts: CreaturePartsReport, widened: PackagePartWidened[], gmOnly: GmOnlyChanged, target: Target): string[] {
  const name = nameFor(parts, widened, gmOnly);
  const removed = parts.removed.map((part) => (part.stored
    ? `${name(part)} is removed; what ${target.holders} hold there ${target.goes}.`
    : `${name(part)} is removed. It was worked out, so nothing is stored for it.`));
  const changed = parts.changed.flatMap((part: PackagePartChanged) => part.changes.flatMap((change) => describeChange(change, name(part), target)));
  const flipped = gmOnly.map((part) => (part.gmOnly
    ? `${name(part)} is now for the GM alone; players no longer see it.`
    : `${name(part)} is now shown to players. What the GM wrote there moves to the GM's Values no longer on the sheet; the field starts empty.`));
  const wider = widened.flatMap((part) => part.widenings.map((each) => describeWidening(each, name(part))));
  const added = parts.added.map((part: PackagePartRef) => `${name(part)} is added, as ${TYPE_WORDS[part.type]}.`);
  return [...removed, ...changed, ...flipped, ...wider, ...added];
}

/** The lines for the sheets, and for the creatures. */
export function describeReport(report: PackageChangeReport): { sheets: string[]; creatures: string[] } {
  return {
    sheets: describeParts(report, report.widened, report.gmOnlyChanged, SHEETS),
    creatures: describeParts(report.creatures, [], [], CREATURES),
  };
}

function Lines({ lines }: { lines: string[] }) {
  return (
    <ul className="list-disc pl-5 space-y-0.5 text-xs text-stone-gray wrap-anywhere">
      {lines.map((line, index) => <li key={index}>{line}</li>)}
    </ul>
  );
}

export function ChangeReport({ report }: { report: PackageChangeReport }) {
  if (reportsNothing(report)) {
    return <p className="text-xs text-warm-gray">Nothing this sheet or its creatures store is added, taken away or changed.</p>;
  }
  const { sheets, creatures } = describeReport(report);
  return (
    <div className="space-y-2">
      {sheets.length > 0 && (
        <div className="space-y-1">
          {creatures.length > 0 && <p className="text-xs font-semibold text-stone-gray">On character sheets</p>}
          <Lines lines={sheets} />
        </div>
      )}
      {creatures.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-semibold text-stone-gray">On creatures</p>
          <Lines lines={creatures} />
        </div>
      )}
    </div>
  );
}

export default ChangeReport;
