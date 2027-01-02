/**
 * The sheet of a character on a game system an administrator installed as a
 * package, read-only: the package's sections in the order its definition
 * lists them, each field under its label, and the package's licence at the
 * foot.
 *
 * - The sheet is stored flat, by field and section id. Each value is shown
 *   as stored; what a formula works out is the shared rules' reading
 *   (utils/rules/packageSheet.ts), the one the server works it out by.
 * - A part for the GM alone is drawn only where the server sent it, or,
 *   for the campaign's GM (`readerIsGm`), also where nothing is written in
 *   it yet: the server decides who is sent what, and the sheet draws what
 *   it was given.
 * - A roll button rolls the package's dice with each placeholder filled
 *   from the sheet, through the sheet's rolls (useSheetRolls), so the
 *   window's Roll mode applies where the package allows advantage, but for
 *   a roll that takes its number of dice or its die's size from the sheet.
 * - A roll that reads a number that goes back after a roll
 *   (`"afterRoll": "reset"`) sets it back once the table has made the roll,
 *   where the host says the reader may save the character (`afterRoll`):
 *   the character is saved with each such number back at its starting
 *   value (resetAfterRoll), the host is told how that went, and a screen
 *   reader hears "Extra dice set back to 0". A roll refused, or never sent,
 *   sets nothing back.
 * - For that same reader such a number is drawn as a control that changes
 *   it in place (RollNumberControl), with no editor opened: the number
 *   shown changes at once, a roll reads it, and it is saved to the
 *   character (useRollNumbers); the host is told how the save went, as for
 *   a reset, and a screen reader hears "Extra dice set to 2". Anyone else
 *   sees the number.
 * - The values an update of the package gave no place, which the sheet
 *   keeps in its record, are listed under the sections as "Values no
 *   longer on the sheet" (RetiredValues) where the host says the reader is
 *   shown them: the character's owner and the campaign's GM.
 * - Everything the package names is drawn as text, or read out as a
 *   button's name; none of it is markup, a class, a style or a link.
 */

import React, { useId, useMemo, useState } from 'react';
import { Edit, User } from 'lucide-react';
import type { Character } from '@/types';
import type { PackageSystemEntry } from '@/game-systems/entry';
import type { PackageSection } from '@/utils/rules/packageDefinition';
import type { PackageSheetValues } from '@/utils/rules/packageSheet';
import type { RollMode } from '@/utils/rollModes';
import Button from '@/components/ui/Button';
import { useSheetRolls, type SheetRollHandler } from '../useSheetRolls';
import { isSheetObject, ownKeys, partsShown, sectionsDrawn, type SheetReading } from './sheetValues';
import type { PackageSheetRoll } from './rolls';
import { Anchored, SECTION_LINKS_FROM, SectionLinks, anchorId } from './SectionLinks';
import { GroupSection } from './sections/GroupSection';
import { TableSection } from './sections/TableSection';
import { ListSection } from './sections/ListSection';
import { LongTextSection } from './sections/LongTextSection';
import { ResourceSection } from './sections/ResourceSection';
import { RetiredNotice, RetiredValues, type DiscardRetired } from './RetiredValues';
import { resetAfterRoll, type ResetOutcome } from './resetAfterRoll';
import { useRollNumbers } from './useRollNumbers';

interface PackageSheetViewProps {
  character: Character;
  /** The entry of the character's game system, with its definition held. */
  entry: PackageSystemEntry;
  /** Opens the editor; absent for a reader who may not edit. */
  onEdit?: () => void;
  /** The Edit button, which has the keyboard once the editor closes. */
  editRef?: React.Ref<HTMLButtonElement>;
  /** Rolls at the table; absent where the reader may not roll or there is no table. */
  onRoll?: SheetRollHandler;
  /** The roll mode chosen in the window's header. */
  rollMode?: RollMode;
  /**
   * Whether the reader is the GM of the character's campaign, from the
   * campaign role: the parts for the GM alone are then drawn even where
   * nothing is written in them yet. It decides only what is drawn; the
   * server decides what the sheet holds.
   */
  readerIsGm?: boolean;
  /**
   * Whether the reader is shown the sheet's values no longer on the sheet:
   * its owner and the campaign's GM. The server sends a value of a part
   * only the GM read to the GM alone; this decides only what is drawn.
   */
  showRetiredValues?: boolean;
  /** Discards a value no longer on the sheet; absent for a reader who may not. */
  onDiscardRetired?: DiscardRetired;
  /**
   * Hears how setting numbers back after a roll went, and how saving one
   * changed on the sheet went; absent for a reader who may not save the
   * character, for whom a roll sets nothing back and who is offered no
   * control to change one. The server decides who may save it, as it does
   * for any save.
   */
  afterRoll?: (outcome: ResetOutcome) => void;
}

function sectionOf(section: PackageSection, reading: SheetReading) {
  if (section.type !== 'group' && !reading.shown(section)) return null;
  switch (section.type) {
    case 'group': return <GroupSection key={section.id} section={section} reading={reading} />;
    case 'table': return <TableSection key={section.id} section={section} reading={reading} />;
    case 'list': return <ListSection key={section.id} section={section} reading={reading} />;
    case 'longtext': return <LongTextSection key={section.id} section={section} reading={reading} />;
    case 'resource': return <ResourceSection key={section.id} section={section} reading={reading} />;
    default: return null;
  }
}

export const PackageSheetView: React.FC<PackageSheetViewProps> = ({ character, entry, onEdit, editRef, onRoll, rollMode, readerIsGm = false, showRetiredValues = false, onDiscardRetired, afterRoll }) => {
  const { definition, sheet } = entry;
  const { roll, rollTest, rootProps, menu } = useSheetRolls(onRoll, entry.id, rollMode);
  const linkPrefix = useId();
  const retiredId = useId();
  // What a screen reader is told a roll set back, or a button changed, inside the window, which hides the rest of the page from it.
  const [said, setSaid] = useState('');
  const held = definition === null ? null : { id: entry.id, checksum: entry.checksum, definition };
  // The sheet with each number changed in place as it is shown, before its save is answered: what is drawn and rolled.
  const { data, numbers } = useRollNumbers({ character, entry: held, readerIsGm, onOutcome: afterRoll, say: setSaid });
  const stored = useMemo(() => ownKeys(data), [data]);
  const values = useMemo<PackageSheetValues | null>(() => (sheet ? sheet.over(isSheetObject(data) ? data : {}) : null), [sheet, data]);

  // Once the table has made a roll, the numbers it read that go back after a roll are set back, from the sheet as the roll read it.
  const rolled = (made: PackageSheetRoll, sent: void | Promise<boolean>) => {
    const resets = sheet?.resets(made.part, made.at) ?? [];
    if (!afterRoll || held === null || resets.length === 0) return;
    const read = { id: character.id, data };
    void Promise.resolve(sent).then(async (ok) => {
      if (ok !== true) return;
      setSaid('');
      const outcome = await resetAfterRoll({ character: read, entry: held, resets, readerIsGm });
      if (outcome.kind === 'saved') setSaid(outcome.said);
      afterRoll(outcome);
    });
  };

  const reading: SheetReading | null = definition === null || values === null ? null : {
    stored,
    values,
    shown: partsShown(definition, stored, readerIsGm),
    // A roll that takes its dice from the sheet is rolled as written in any mode.
    roll: onRoll ? (made) => rolled(made, (made.rollMode ? rollTest : roll)(made.expression, made.purpose, made.secret)) : null,
    numbers,
  };

  // On a phone a sheet of many sections starts with a button for each.
  const drawn = definition !== null && reading !== null ? sectionsDrawn(definition.sheet.sections, reading.shown) : [];
  const links = drawn.length >= SECTION_LINKS_FROM;

  return (
    <div className="bg-paper border border-ink/10 rounded-cozy shadow-lg p-3 sm:p-6 wrap-anywhere" {...rootProps}>
      {/* Header; Edit goes under the name where the row is too narrow for both */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-moss-green/20 mb-6">
        <div className="flex items-center gap-3 min-w-0">
          {character.tokenImageUrl ? (
            <img
              src={character.tokenImageUrl}
              alt={character.name}
              className="w-12 h-12 shrink-0 rounded-full border-2 border-moss-green/30 object-cover"
            />
          ) : (
            <div className="p-2 shrink-0 rounded-lg bg-moss-green/10">
              <User className="w-6 h-6 text-brand-ink" />
            </div>
          )}
          <div className="min-w-0">
            <h2 className="text-2xl font-bold text-brand-ink">{character.name}</h2>
            <p className="text-sm text-stone-gray">{entry.label}</p>
          </div>
        </div>
        {onEdit && (
          <Button ref={editRef} onClick={onEdit} icon={Edit}>
            Edit
          </Button>
        )}
      </div>

      {definition === null || reading === null ? (
        <p className="text-center py-12 text-stone-gray">This game system&apos;s sheet has not loaded yet.</p>
      ) : (
        <>
          <div className="space-y-4">
            {showRetiredValues && <RetiredNotice sheet={character.data} readerIsGm={readerIsGm} targetId={retiredId} />}
            {links && <SectionLinks sections={drawn} prefix={linkPrefix} />}
            {drawn.map((section, index) => (links ? <Anchored key={section.id} id={anchorId(linkPrefix, index)}>{sectionOf(section, reading)}</Anchored> : sectionOf(section, reading)))}
            {showRetiredValues && <RetiredValues anchorId={retiredId} sheet={character.data} definition={definition} readerIsGm={readerIsGm} onDiscard={onDiscardRetired} />}
          </div>
          <footer className="mt-6 pt-4 border-t border-moss-green/20 space-y-1 text-xs text-stone-gray">
            <p>{`${definition.name} ${definition.version} · Licence: ${definition.licence.name}`}</p>
            {definition.licence.notice !== undefined && <p className="whitespace-pre-wrap">{definition.licence.notice}</p>}
          </footer>
        </>
      )}
      {menu}
      {afterRoll && <p role="status" aria-live="polite" className="sr-only">{said}</p>}
    </div>
  );
};

export default PackageSheetView;
