/**
 * The stat block of a creature of an installed game system package, as the
 * package's `creatures` block describes it: its sections, drawn as a
 * package character's sheet draws them, with a roll button on each roll
 * the values can make where the host can roll; its hit points under the
 * package's name for them; the lists the package names, under its titles;
 * and its notes. The envelope every stat block keeps (AC, speed, a rating
 * and six scores) holds neutral values for such a creature and is not
 * shown. Its groups' columns follow the stat block's own width
 * (`@container`), as its editor's do, since it is drawn in panels narrower
 * than a sheet.
 *
 * A number that goes back after a roll (`"afterRoll": "reset"`) is drawn
 * as its control (RollNumberControl) where the stat block's rolls are live:
 * it starts at the stat block's number, the roll buttons read the number
 * shown, and once a roll that read it is made it goes back to the stat
 * block's number. The change is held here alone and nothing is written
 * (useCreatureRollNumbers); with no way to roll, the number is shown as it
 * is.
 *
 * The values are a stranger's, and may be from before the package was last
 * updated: a value out of its part's bounds, or of the wrong kind, reads as
 * none, as on a sheet (utils/rules/packageSheet.ts), and nothing here
 * throws for one. Everything the package names is drawn as text.
 *
 * `PackageStatBlockNotice` is the stat block of a creature whose package
 * the page does not hold: a plain notice, the lists and the notes, and
 * never the envelope's neutral values as numbers.
 */

import { useMemo, useState } from 'react';
import type { NpcStatBlock } from '@/types';
import type { PackageCreatureEntry } from '@/game-systems/statBlockSystem';
import type { PackageCreatureList } from '@/utils/rules/packageDefinition';
import { useInstalledSystem } from '@/hooks/useInstalledSystem';
import { NOT_HELD_LOADING, TryAgain } from './StatBlockNotHeld';
import { creatureHitPointMaximum, creatureSheetDefinition } from '@/utils/rules/packageCreatures';
import { isSheetObject, numberText, ownKeys, type SheetReading } from '@/components/character-sheets/package/sheetValues';
import { GroupSection, creatureColumns } from '@/components/character-sheets/package/sections/GroupSection';
import { TableSection } from '@/components/character-sheets/package/sections/TableSection';
import { packageNumberWhenEmpty } from '@/utils/rules/packageSheet';
import { useCreatureRollNumbers } from './useCreatureRollNumbers';

/**
 * Rolls at the table: the dice, every placeholder filled, and what the dice
 * log calls the roll. Resolves true for a roll the table made, after which a
 * number the roll read that goes back after a roll is back at the stat
 * block's.
 */
export type StatBlockRollHandler = (expression: string, purpose: string) => void | Promise<boolean>;

/** The five lists of names and descriptions, under the titles a stat block gives them where no package names its own. */
export const LIST_TITLES: ReadonlyArray<[PackageCreatureList, string]> = [
  ['traits', 'Traits'],
  ['actions', 'Actions'],
  ['bonusActions', 'Bonus Actions'],
  ['reactions', 'Reactions'],
  ['legendaryActions', 'Legendary Actions'],
];

/**
 * The lists a package's `creatures.texts` does not name that hold entries
 * all the same, each under the title a stat block gives it: an update or a
 * removal writes values that do not fit past the notes into traits ("Values
 * (part 2)" and on), which must show where the package lists no traits.
 */
export function unnamedLists(texts: ReadonlyArray<{ list: PackageCreatureList }> | undefined, statBlock: NpcStatBlock): ReadonlyArray<[PackageCreatureList, string]> {
  const named = new Set((texts ?? []).map((text) => text.list));
  return LIST_TITLES.filter(([list]) => !named.has(list) && Array.isArray(statBlock[list]) && (statBlock[list] as unknown[]).length > 0);
}

/** A list as stored: its entries that have a name or a description as text. */
function listOf(statBlock: NpcStatBlock, list: PackageCreatureList): Array<{ name: string; description: string }> {
  const entries: unknown = statBlock[list];
  if (!Array.isArray(entries)) return [];
  return entries.flatMap((entry: unknown) => {
    const cells = ownKeys(entry);
    const name = cells.get('name');
    const description = cells.get('description');
    return typeof name === 'string' || typeof description === 'string'
      ? [{ name: typeof name === 'string' ? name : '', description: typeof description === 'string' ? description : '' }]
      : [];
  });
}

function TextList({ title, items }: { title: string; items: Array<{ name: string; description: string }> }) {
  if (items.length === 0) return null;
  return (
    <section aria-label={title}>
      <div className="text-xs font-bold text-brand-ink uppercase tracking-wide border-b border-moss-green/20 pb-0.5 mb-1 wrap-anywhere">
        {title}
      </div>
      <div className="space-y-1.5">
        {items.map((item, i) => (
          <div key={i} className="leading-snug wrap-anywhere">
            {item.name !== '' && <span className="font-semibold italic text-ink">{item.name}.</span>}{' '}
            <span className="text-ink-secondary">{item.description}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

function Notes({ notes }: { notes: unknown }) {
  if (typeof notes !== 'string' || notes === '') return null;
  return <div className="text-xs text-ink-muted italic border-t border-moss-green/20 pt-1.5 whitespace-pre-wrap wrap-anywhere">{notes}</div>;
}

function Header({ tokenName, line }: { tokenName: string; line: string }) {
  return (
    <div className="border-b-2 border-moss-green/40 pb-1.5">
      <h3 className="text-sm font-bold text-brand-ink wrap-anywhere">{tokenName}</h3>
      <div className="italic text-ink-muted wrap-anywhere">{line}</div>
    </div>
  );
}

interface PackageStatBlockViewProps {
  statBlock: NpcStatBlock;
  tokenName: string;
  /** The entry of the package the stat block is read as, with its definition and its creatures' formulas held. */
  entry: PackageCreatureEntry;
  /** Rolls at the table; absent where the host has no table to roll on, and the stat block then has no roll buttons. */
  onRoll?: StatBlockRollHandler;
}

export default function PackageStatBlockView({ statBlock, tokenName, entry, onRoll }: PackageStatBlockViewProps) {
  const { definition, creatureSheet } = entry;
  const creatures = definition.creatures;
  const creature = useMemo(() => creatureSheetDefinition(definition), [definition]);
  const stored = statBlock.values;
  const values = useMemo(() => (isSheetObject(stored) ? stored : {}), [stored]);
  // What a screen reader is told a button changed, or a roll set back.
  const [said, setSaid] = useState('');
  // Changed in place only where the stat block's rolls are live, and held here alone.
  const { data, numbers, rolled } = useCreatureRollNumbers({ definition: onRoll ? creature : null, values, say: setSaid });
  const shownValues = useMemo(() => (isSheetObject(data) ? data : {}), [data]);
  const reading = useMemo<SheetReading>(() => ({
    stored: ownKeys(shownValues),
    values: creatureSheet.over(shownValues),
    // A stat block is the GM's already, and a creature marks no part for the GM.
    shown: () => true,
    roll: onRoll
      ? (made) => {
        const sent = onRoll(made.expression, made.purpose);
        const resets = creatureSheet.resets(made.part, made.at);
        if (resets.length > 0) {
          // The roll was made from the numbers shown now: a number changed before the table answers is kept.
          void Promise.resolve(sent).then((ok) => {
            if (ok === true) rolled(resets, shownValues);
          });
        }
      }
      : null,
    numbers,
  }), [shownValues, creatureSheet, onRoll, rolled, numbers]);
  // The hit points are the stat block's own, read from the numbers it keeps.
  const maximum = creatureHitPointMaximum(definition, creatureSheet, values) ?? (typeof statBlock.hpMax === 'number' ? statBlock.hpMax : null);
  // Whether the stat block draws a control a screen reader is told about.
  const changesInPlace = numbers !== null && (creature?.sheet.sections ?? []).some((section) => (
    section.type === 'group' && section.fields.some((field) => field.type === 'number' && packageNumberWhenEmpty(field) !== null)
  ));

  return (
    <div className="@container space-y-2 text-xs text-ink">
      <Header tokenName={tokenName} line={entry.label} />

      <div>
        <span className="font-semibold text-brand-ink wrap-anywhere">{creatures?.hitPoints?.label ?? 'Hit points'}</span> {numberText(maximum)}
      </div>

      {creature !== null && (
        <div className="space-y-2">
          {creature.sheet.sections.map((section) => {
            if (section.type === 'group') return <GroupSection key={section.id} section={section} reading={reading} columnClasses={creatureColumns(section.columns)} />;
            if (section.type === 'table') return <TableSection key={section.id} section={section} reading={reading} />;
            return null;
          })}
        </div>
      )}

      {(creatures?.texts ?? []).map((text) => <TextList key={text.list} title={text.title} items={listOf(statBlock, text.list)} />)}
      {unnamedLists(creatures?.texts, statBlock).map(([list, title]) => <TextList key={list} title={title} items={listOf(statBlock, list)} />)}

      <Notes notes={statBlock.notes} />
      {changesInPlace && <p role="status" aria-live="polite" className="sr-only">{said}</p>}
    </div>
  );
}

interface PackageStatBlockNoticeProps {
  statBlock: NpcStatBlock;
  tokenName: string;
  /** The package the stat block names. */
  id: string;
}

/**
 * The stat block of a creature whose package the page does not hold: it
 * asks for the package's definition (useInstalledSystem, which shares the
 * page's cache), and says the game system is loading while that is
 * fetched; once it comes, the viewer draws the creature in its place.
 * Where it cannot be had (a package removed, disabled for this user, or
 * one the page cannot read), it says the game system is not available,
 * with **Try again** where the fetch failed.
 * Either way it shows the lists under their stat block titles and the
 * notes. Its values are kept as they are: what they are called is in the
 * definition the page does not have.
 */
export function PackageStatBlockNotice({ statBlock, tokenName, id }: PackageStatBlockNoticeProps) {
  const { entry, definitionLoading, definitionError, retryDefinition } = useInstalledSystem(id);
  const systemName = entry.kind === 'package' ? entry.label : id;
  return (
    <div className="space-y-2 text-xs text-ink">
      <Header tokenName={tokenName} line={systemName} />
      <p role="status" className="text-ink-muted wrap-anywhere">
        {definitionLoading
          ? NOT_HELD_LOADING
          : `This creature was made for ${systemName}, which is not available here. Its numbers are kept, and show again once that game system is available.`}
      </p>
      {definitionError && <TryAgain onRetry={retryDefinition} />}
      {LIST_TITLES.map(([list, title]) => <TextList key={list} title={title} items={listOf(statBlock, list)} />)}
      <Notes notes={statBlock.notes} />
    </div>
  );
}
