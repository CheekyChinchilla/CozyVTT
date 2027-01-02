/**
 * "Values no longer on the sheet": what a package character's or template's
 * sheet keeps in its `retired` record (utils/rules/packageRetired.ts), the
 * values an update of its game system gave no place, read-only, in the look
 * of the Horror d100 sheet's original values (KeptValuesPanel).
 *
 * Each part's values are listed under the label they were stored under,
 * the latest first, with the version and the day they left; a value is
 * written as text, a resource's numbers by name, a list's entries and a
 * table's rows a line each. A choice, a column and a fixed row are named
 * as the record names them, and a row a player added by the text the sheet
 * still holds for it. The server sends a value of a part only the GM read
 * to the GM alone, and it is marked so; the panel also draws no such value
 * for a reader its host does not say is the GM (`readerIsGm`), whatever the
 * sheet it was handed holds.
 * Where its host lets the reader discard (`onDiscard`), each entry has a
 * Discard button that asks first: what the reader may discard, and whether
 * the server takes the whole entry, is the server's to decide.
 * Nothing here is markup: every text is the package's or the player's.
 */

import React, { useState } from 'react';
import type { SystemPackage } from '@/utils/rules/packageDefinition';
import { PACKAGE_RESOURCE_PARTS } from '@/utils/rules/packageSheet';
import {
  packageRetiredEntries, packageRetiredValues, type PackageRetiredColumn, type PackageRetiredEntry, type PackageRetiredName, type PackageRetiredValue,
} from '@/utils/rules/packageRetired';
import { formatDate } from '@/utils/format';
import { Button } from '@/components/ui';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import { KeptValuesPanel } from '../KeptValuesPanel';
import { Anchored, scrollToAnchor } from './SectionLinks';
import { GmOnlyTag } from './GmOnlyTag';
import { numberText, ownKeys, storedText } from './sheetValues';
import { namesApart } from '@/utils/namesApart';

/** Discards for good what a sheet keeps under a part id, and has the host show the sheet the server answers. */
export type DiscardRetired = (partId: string) => Promise<void>;

interface RetiredValuesProps {
  /** An id to give the box the panel sits in, so the sheet's notice can scroll to it; the box is drawn only with the panel. */
  anchorId?: string;
  /** The sheet as the server sent it. */
  sheet: unknown;
  /** The definition the sheet is drawn by, which names the rows a player added that are still on it. */
  definition: SystemPackage;
  /** Whether the reader is the GM of the character's campaign, from the campaign role: no one else is shown a value only the GM read. */
  readerIsGm?: boolean;
  /** Discards the entry of a part id for good; where it is not given, no entry has a Discard button. */
  onDiscard?: DiscardRetired;
}

/** What the record names an id: a choice's, a column's or a row's label, or the id. */
const nameOf = (names: readonly PackageRetiredName[] | undefined, id: string): string => names?.find((name) => name.id === id)?.label ?? id;

/** The longest a value written as JSON is shown: one the server would not write. */
const RAW_SHOWN = 500;

/** A single value as text: a choice by its label where `options` names it. */
function valueText(value: unknown, options?: readonly PackageRetiredName[]): string {
  if (typeof value === 'string') return options === undefined ? value : nameOf(options, value);
  if (typeof value === 'number' && Number.isFinite(value)) return numberText(value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  try {
    return (JSON.stringify(value) ?? '').slice(0, RAW_SHOWN);
  } catch {
    return '';
  }
}

/** What each part of a resource is called, for every part the shared rules name. */
const RESOURCE_PART_NAMES: Readonly<Record<(typeof PACKAGE_RESOURCE_PARTS)[number], string>> = { current: 'Current', maximum: 'Maximum', temporary: 'Temporary' };

/** A resource's numbers, each by its name, in the order the shared rules name them. */
function resourceText(value: unknown): string {
  const parts = ownKeys(value);
  return PACKAGE_RESOURCE_PARTS.filter((key) => parts.has(key)).map((key) => `${RESOURCE_PART_NAMES[key]} ${valueText(parts.get(key))}`).join(', ');
}

/** The text a list or table on the sheet still holds for the row of `id`: a list entry's, or a table row's first text column's. */
function textOnSheet(sheet: unknown, definition: SystemPackage, partId: string, id: string): string {
  const rows: unknown = ownKeys(sheet).get(partId);
  if (!Array.isArray(rows)) return '';
  const row = rows.map((each: unknown) => ownKeys(each)).find((cells) => cells.get('id') === id);
  if (row === undefined) return '';
  if (row.has('text')) return storedText(row.get('text'));
  const table = definition.sheet.sections.find((section) => section.type === 'table' && section.id === partId);
  const firstText = table?.type === 'table' ? table.columns.find((column) => column.type === 'text') : undefined;
  return firstText === undefined ? '' : storedText(row.get(firstText.id));
}

/** A row's cells, each as its column's label and the cell's value. */
function cellsText(cells: ReadonlyMap<string, unknown>, columns: readonly PackageRetiredColumn[] | undefined): string {
  return [...cells]
    .filter(([key]) => key !== 'id')
    .map(([key, cell]) => {
      const column = columns?.find((each) => each.id === key);
      return `${column?.label ?? key}: ${valueText(cell, column?.options)}`;
    })
    .join(', ');
}

/** A list's entries or a table's rows, a line each. */
function rowLines(kept: PackageRetiredValue, partId: string, sheet: unknown, definition: SystemPackage): string[] {
  const { value } = kept;
  if (kept.type === 'list' && Array.isArray(value)) {
    return value.map((entry: unknown) => {
      const cells = ownKeys(entry);
      const id = storedText(cells.get('id'));
      const text = storedText(cells.get('text')) || textOnSheet(sheet, definition, partId, id) || id;
      const ticked = cells.get('checked');
      const rest = [...cells].filter(([key]) => !['id', 'text', 'checked'].includes(key)).map(([key, cell]) => `${key}: ${valueText(cell)}`);
      return [text, ...(typeof ticked === 'boolean' ? [ticked ? 'ticked' : 'not ticked'] : []), ...rest].join(', ');
    });
  }
  if (Array.isArray(value)) {
    return value.map((row: unknown, index) => {
      const cells = ownKeys(row);
      const name = textOnSheet(sheet, definition, partId, storedText(cells.get('id'))) || `Row ${index + 1}`;
      return `${name}: ${cellsText(cells, kept.columns)}`;
    });
  }
  return [...ownKeys(value)].map(([rowId, row]) => `${nameOf(kept.rows, rowId)}: ${cellsText(ownKeys(row), kept.columns)}`);
}

/** When a value left the sheet, as the day it gives, or its own text where that is no date. */
function leftOn(at: string): string {
  return Number.isNaN(new Date(at).getTime()) ? at : formatDate(at);
}

function KeptValue({ kept, partId, sheet, definition }: { kept: PackageRetiredValue; partId: string; sheet: unknown; definition: SystemPackage }) {
  const lines = kept.type === 'list' || kept.type === 'table' ? rowLines(kept, partId, sheet, definition) : null;
  const text = kept.type === 'resource' ? resourceText(kept.value) : valueText(kept.value, kept.type === 'select' ? kept.options : undefined);
  return (
    <div className="space-y-1">
      {kept.gmOnly === true && <GmOnlyTag />}
      <p className="text-xs text-ink-secondary">{`Version ${kept.version}, kept here since ${leftOn(kept.retiredAt)}`}</p>
      {lines === null ? (
        <p className="text-sm text-ink whitespace-pre-wrap break-words">{text}</p>
      ) : (
        <ul className="list-disc pl-5 space-y-0.5 text-sm text-ink">
          {lines.map((line, index) => <li key={index} className="whitespace-pre-wrap break-words">{line}</li>)}
        </ul>
      )}
    </div>
  );
}

/** The entries of a sheet's record the reader can see, each with the values of it they see: none of a part only the GM read, for anyone but the GM. */
function visibleEntries(sheet: unknown, readerIsGm: boolean): [string, PackageRetiredEntry, PackageRetiredValue[]][] {
  return packageRetiredEntries(sheet)
    .map(([id, entry]): [string, PackageRetiredEntry, PackageRetiredValue[]] => [
      id, entry, packageRetiredValues(entry).filter((value) => readerIsGm || value.gmOnly !== true),
    ])
    .filter(([, , values]) => values.length > 0);
}

/**
 * One line at the top of a sheet that keeps values no longer on it, with a
 * link that scrolls to the panel (`targetId`, the panel's `anchorId`). None
 * where the reader sees no entry, which is where the panel is not drawn.
 */
export const RetiredNotice: React.FC<{ sheet: unknown; readerIsGm?: boolean; targetId: string }> = ({ sheet, readerIsGm = false, targetId }) => {
  if (visibleEntries(sheet, readerIsGm).length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-ink/20 bg-ink/5 px-3 py-2 text-sm text-ink-secondary">
      <span>Some values on this sheet no longer have a place on it.</span>
      <button
        type="button"
        onClick={() => scrollToAnchor(targetId)}
        className="touch-target text-left font-medium text-brand-ink underline wrap-anywhere focus:outline-hidden focus-visible:ring-2 focus-visible:ring-brand-ink rounded-sm"
      >
        See Values no longer on the sheet
      </button>
    </div>
  );
};

export const RetiredValues: React.FC<RetiredValuesProps> = ({ anchorId, sheet, definition, readerIsGm = false, onDiscard }) => {
  const [asking, setAsking] = useState<{ id: string; label: string } | null>(null);
  const [discarding, setDiscarding] = useState(false);
  const entries = visibleEntries(sheet, readerIsGm);
  if (entries.length === 0) return null;
  const called = namesApart(entries.map(([, entry]) => entry.label));
  const discard = async () => {
    if (asking === null || onDiscard === undefined) return;
    setDiscarding(true);
    try {
      await onDiscard(asking.id);
    } finally {
      setDiscarding(false);
      setAsking(null);
    }
  };
  const panel = (
    <KeptValuesPanel
      title="Values no longer on the sheet"
      description="The game system was updated, and its new version has no place for these values, so they are kept here as they were. Nothing on the sheet uses them, and they cannot be changed. One goes back into its field if a later version gives the field back."
    >
      <dl className="space-y-3">
        {entries.map(([id, entry, values], at) => {
          return (
            <div key={id} className="space-y-1">
              <dt className="flex items-start justify-between gap-2 wrap-anywhere">
                <span className="min-w-0 text-xs font-semibold text-ink-secondary uppercase">{entry.label}</span>
                {onDiscard !== undefined && (
                  <Button variant="secondary" size="sm" className="shrink-0" aria-label={`Discard ${called[at]}`} onClick={() => setAsking({ id, label: called[at] })}>
                    Discard
                  </Button>
                )}
              </dt>
              {values.map((value, index) => (
                <dd key={index}>
                  <KeptValue kept={value} partId={id} sheet={sheet} definition={definition} />
                </dd>
              ))}
            </div>
          );
        })}
      </dl>
      <ConfirmDialog
        isOpen={asking !== null}
        title="Discard this value"
        message={`The value kept for ${asking?.label ?? ''} is deleted and cannot be brought back. Nothing on the sheet itself changes.`}
        confirmLabel="Discard"
        isLoading={discarding}
        onConfirm={() => { void discard(); }}
        onCancel={() => setAsking(null)}
      />
    </KeptValuesPanel>
  );
  return anchorId === undefined ? panel : <Anchored id={anchorId}>{panel}</Anchored>;
};

export default RetiredValues;
