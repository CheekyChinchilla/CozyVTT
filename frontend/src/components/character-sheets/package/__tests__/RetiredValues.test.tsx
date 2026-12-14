/**
 * "Values no longer on the sheet" on a package character's sheet: each
 * value its record keeps, as text, under the label it was stored under,
 * with its version; a table's rows and a list's entries a line each; a
 * value only the GM read marked so; shown in the read-only sheet where its
 * host says, and always in the editor; nothing shown without a record.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { Character, CharacterData } from '@/types';
import type { PackageSystemEntry } from '@/game-systems/entry';
import type { SystemPackage } from '@/utils/rules/packageDefinition';
import { clearInstalledSystems, holdDefinition, holdListedSystems, installedEntry } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { formatDate } from '@/utils/format';
import { PackageSheetView } from '../PackageSheetView';
import { PackageSheetEditor } from '../PackageSheetEditor';
import { RetiredValues } from '../RetiredValues';

vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));

beforeEach(() => clearInstalledSystems());

/** The example's definition, as the held entry gives it. */
function definitionOf(held: PackageSystemEntry): SystemPackage {
  if (held.definition === null) throw new Error('The definition was not held');
  return held.definition;
}

function entry(): PackageSystemEntry {
  holdListedSystems([exampleRow()]);
  expect(holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage())).toBe(true);
  const held = installedEntry(EXAMPLE_ID);
  if (held === undefined) throw new Error('The definition was not held');
  return held;
}

const AT = '2026-11-29T12:00:00.000Z';
const DAY = formatDate(AT);

/** A sheet of the example after an update took away the motto, narrowed Grit, and more. */
const SHEET = {
  name: 'Wren Tallow',
  cargo: [{ id: 'c1', text: 'Tar' }],
  tools: [{ id: 'a', tool: 'Adze', edge: 3 }],
  retired: {
    motto: { label: 'Motto', value: 'Read the water first.', version: '1.0.0', retiredAt: AT, type: 'text' },
    grit: { label: 'Grit', value: 40, version: '1.0.0', retiredAt: AT, type: 'number', earlier: [{ label: 'Grit', value: 61, version: '0.9.0', retiredAt: '2026-10-01T00:00:00.000Z', type: 'number' }] },
    veteran: { label: 'Sailed through a great storm', value: true, version: '1.0.0', retiredAt: AT, type: 'boolean' },
    calling: { label: 'Calling', value: 'pilot', version: '1.0.0', retiredAt: AT, type: 'select', options: [{ id: 'pilot', label: 'Pilot' }] },
    strain: { label: 'Strain', value: { maximum: 12, temporary: 2 }, version: '1.0.0', retiredAt: AT, type: 'resource' },
    cargo: { label: 'Cargo', value: [{ id: 'c1', checked: true }], version: '1.0.0', retiredAt: AT, type: 'list' },
    trades: {
      label: 'Trades', value: { swim: { value: 25, practised: true } }, version: '1.0.0', retiredAt: AT, type: 'table',
      columns: [{ id: 'value', label: 'Value', type: 'number' }, { id: 'practised', label: 'Practised', type: 'boolean' }],
      rows: [{ id: 'swim', label: 'Swim' }],
    },
    tools: {
      label: 'Tools', value: [{ id: 'a', condition: 'sound' }], version: '1.0.0', retiredAt: AT, type: 'table',
      columns: [{ id: 'condition', label: 'Condition', type: 'select', options: [{ id: 'sound', label: 'Sound' }] }],
    },
    gm_notes: { label: "GM's notes", value: 'Owes more than she says.', version: '1.0.0', retiredAt: AT, gmOnly: true, type: 'longtext' },
    crew: { label: 'crew', value: { odd: [1] }, version: '1.0.0', retiredAt: AT },
    broken: { value: 'No label, so not shown' },
  },
};

function character(data: unknown = SHEET): Character {
  return {
    id: 'char-1', userId: 'owner', campaignId: 'camp-1', gameSystem: EXAMPLE_ID, name: 'Wren Tallow', tokenImageUrl: null,
    data: data as CharacterData, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

const panel = () => screen.getByRole('region', { name: 'Values no longer on the sheet' });

/** The texts under a part's label, in order. */
function under(label: string): string[] {
  const term = within(panel()).getAllByRole('term').find((each) => each.textContent?.startsWith(label));
  if (!term?.parentElement) throw new Error(`no ${label}`);
  return [...term.parentElement.querySelectorAll('dd')].map((each) => each.textContent ?? '');
}

describe('the panel', () => {
  it('writes each value as text, with the version it was stored under and the day it left', () => {
    const held = entry();
    render(<RetiredValues sheet={SHEET} definition={definitionOf(held)} />);
    expect(under('Motto')).toEqual([`Version 1.0.0, kept here since ${DAY}Read the water first.`]);
    expect(under('Sailed through a great storm')).toEqual([`Version 1.0.0, kept here since ${DAY}Yes`]);
    expect(under('Calling')[0]).toMatch(/Pilot$/);
    expect(under('Strain')[0]).toMatch(/Maximum 12, Temporary 2$/);
    expect(under('crew')[0]).toMatch(/\{"odd":\[1\]\}$/);
  });

  it('lists a part\'s earlier values after its latest', () => {
    render(<RetiredValues sheet={SHEET} definition={definitionOf(entry())} />);
    expect(under('Grit')).toEqual([`Version 1.0.0, kept here since ${DAY}40`, `Version 0.9.0, kept here since ${formatDate('2026-10-01T00:00:00.000Z')}61`]);
  });

  it('writes a table\'s rows and a list\'s entries a line each, by the names the record and the sheet give them', () => {
    render(<RetiredValues sheet={SHEET} definition={definitionOf(entry())} />);
    const lines = (label: string) => {
      const term = within(panel()).getAllByRole('term').find((each) => each.textContent?.startsWith(label));
      return [...(term?.parentElement?.querySelectorAll('li') ?? [])].map((item) => item.textContent);
    };
    expect(lines('Trades')).toEqual(['Swim: Value: 25, Practised: Yes']);
    expect(lines('Tools')).toEqual(['Adze: Condition: Sound']);
    expect(lines('Cargo')).toEqual(['Tar, ticked']);
  });

  it('writes a cell kept from a worked-out column, as a character file brings one, by the column\'s label', () => {
    const sheet = {
      ...SHEET,
      retired: {
        tools: {
          label: 'Tools', value: [{ id: 'a', edge: 5 }], version: '2.0.0', retiredAt: AT, type: 'table',
          columns: [{ id: 'edge', label: 'Edge', type: 'computed' }],
        },
      },
    };
    render(<RetiredValues sheet={sheet} definition={definitionOf(entry())} />);
    const term = within(panel()).getAllByRole('term').find((each) => each.textContent?.startsWith('Tools'));
    expect([...(term?.parentElement?.querySelectorAll('li') ?? [])].map((item) => item.textContent)).toEqual(['Adze: Edge: 5']);
  });

  it('marks a value only the GM read for the GM, and leaves out an entry it cannot read', () => {
    render(<RetiredValues sheet={SHEET} definition={definitionOf(entry())} readerIsGm />);
    const term = within(panel()).getAllByRole('term').find((each) => each.textContent?.startsWith("GM's notes"));
    expect(term?.parentElement).toHaveTextContent('GM only');
    expect(panel()).not.toHaveTextContent('No label, so not shown');
  });

  it('draws no value only the GM read for anyone but the GM, whatever the sheet it was handed holds', () => {
    render(<RetiredValues sheet={SHEET} definition={definitionOf(entry())} />);
    expect(panel()).not.toHaveTextContent('Owes more than she says.');
    expect(within(panel()).queryByText("GM's notes")).toBeNull();
    expect(panel()).not.toHaveTextContent('GM only');
    const onlyTheGms = { name: 'Wren Tallow', retired: { gm_notes: SHEET.retired.gm_notes } };
    const { container } = render(<RetiredValues sheet={onlyTheGms} definition={definitionOf(entry())} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('lets a long label wrap at a phone\'s width', () => {
    render(<RetiredValues sheet={SHEET} definition={definitionOf(entry())} />);
    for (const term of within(panel()).getAllByRole('term')) expect(term).toHaveClass('wrap-anywhere');
  });

  it('is not drawn for a sheet with no record', () => {
    const { container } = render(<RetiredValues sheet={{ name: 'Wren Tallow', retired: 'nonsense' }} definition={definitionOf(entry())} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('discarding an entry', () => {
  const discardButton = (label: string) => within(panel()).getByRole('button', { name: `Discard ${label}` });

  it('offers a Discard button on each entry, named for it, where the host lets the reader discard, and asks first', async () => {
    const onDiscard = vi.fn().mockResolvedValue(undefined);
    render(<RetiredValues sheet={SHEET} definition={definitionOf(entry())} onDiscard={onDiscard} />);
    const button = discardButton('Motto');
    // At least 44 by 44 px under a finger, by the shared utility.
    expect(button.className.split(' ')).toContain('touch-target');
    fireEvent.click(button);
    const dialog = screen.getByRole('dialog', { name: 'Discard this value' });
    expect(dialog).toHaveTextContent('The value kept for Motto is deleted and cannot be brought back. Nothing on the sheet itself changes.');
    expect(onDiscard).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(onDiscard).toHaveBeenCalledWith('motto'));
  });

  it('discards nothing when the reader thinks better of it, and offers no button where the host lets nobody discard', () => {
    const onDiscard = vi.fn();
    const { unmount } = render(<RetiredValues sheet={SHEET} definition={definitionOf(entry())} onDiscard={onDiscard} />);
    fireEvent.click(discardButton('Grit'));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Discard this value' })).getByRole('button', { name: 'Cancel' }));
    expect(onDiscard).not.toHaveBeenCalled();
    unmount();
    render(<RetiredValues sheet={SHEET} definition={definitionOf(entry())} />);
    expect(within(panel()).queryByRole('button', { name: /^Discard/ })).toBeNull();
  });
});

describe('on the sheet', () => {
  it('the read-only sheet shows it where its host says, and the editor always', () => {
    const held = entry();
    const { unmount } = render(<PackageSheetView character={character()} entry={held} showRetiredValues />);
    expect(panel()).toHaveTextContent('Read the water first.');
    unmount();

    const hidden = render(<PackageSheetView character={character()} entry={held} />);
    expect(screen.queryByRole('region', { name: 'Values no longer on the sheet' })).toBeNull();
    hidden.unmount();

    render(<PackageSheetEditor character={character()} entry={held} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(panel()).toHaveTextContent('Read the water first.');
  });
});

describe('the notice at the top of the sheet', () => {
  const NOTICE = 'Some values on this sheet no longer have a place on it.';
  const link = () => screen.getByRole('button', { name: 'See Values no longer on the sheet' });

  /** A sheet whose record holds only the GM's notes, which a reader who is not the GM never sees. */
  const GM_ONLY_SHEET = {
    name: 'Wren Tallow',
    retired: { gm_notes: SHEET.retired.gm_notes },
  };

  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => {
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });

  it('is shown above the sections of the read-only sheet and the editor, with a link that scrolls to the panel and focuses it', () => {
    const held = entry();
    const { unmount } = render(<PackageSheetView character={character()} entry={held} showRetiredValues />);
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    const target = panel().parentElement;
    expect(target).not.toBeNull();
    fireEvent.click(link());
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
    expect((Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>).mock.contexts[0]).toBe(target);
    expect(target).toHaveFocus();
    // Above the first section.
    expect(screen.getByText(NOTICE).compareDocumentPosition(screen.getByRole('heading', { name: 'Identity' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    unmount();

    render(<PackageSheetEditor character={character()} entry={held} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
    expect(link()).toBeInTheDocument();
  });

  it('is not shown where the panel is not, or where the record holds nothing the reader can see', () => {
    const held = entry();
    const notShown = render(<PackageSheetView character={character()} entry={held} />);
    expect(screen.queryByText(NOTICE)).toBeNull();
    notShown.unmount();

    const none = render(<PackageSheetView character={character({ name: 'Wren Tallow' })} entry={held} showRetiredValues readerIsGm />);
    expect(screen.queryByText(NOTICE)).toBeNull();
    none.unmount();

    // A player is shown nothing of the GM's notes, so no notice either; the GM is shown both.
    const player = render(<PackageSheetView character={character(GM_ONLY_SHEET)} entry={held} showRetiredValues />);
    expect(screen.queryByText(NOTICE)).toBeNull();
    expect(screen.queryByRole('region', { name: 'Values no longer on the sheet' })).toBeNull();
    player.unmount();
    render(<PackageSheetView character={character(GM_ONLY_SHEET)} entry={held} showRetiredValues readerIsGm />);
    expect(screen.getByText(NOTICE)).toBeInTheDocument();
  });

  it('is not shown in the editor to a player whose sheet holds only the GM\'s values', () => {
    render(<PackageSheetEditor character={character(GM_ONLY_SHEET)} entry={entry()} onSave={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.queryByText(NOTICE)).toBeNull();
  });
});
