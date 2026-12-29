/**
 * A control in a list's row or on a card says which it is for. "Set Active",
 * "Edit" and "Read" were the same on every map, creature and document, and so
 * were "Change scope", "Equip" and "Expertise" on every file, item and skill.
 * Where two rows may be called the same, the name comes from `namesApart`:
 * three hit dice of one class had three buttons of one name.
 */

import { describe, it, expect } from 'vitest';
import { givenNameOnRows, sameNameOnEachRow } from '@/test/rowNames';

const sources = Object.entries(import.meta.glob<string>(['/src/**/*.tsx', '!/src/**/__tests__/**', '!/src/test/**'], { query: '?raw', import: 'default', eager: true }));
const found = sameNameOnEachRow(sources);

/** Controls drawn in a row whose name may be the same, by file, with how many and why. */
const ONE_AT_A_TIME: Record<string, { count: number; why: string }> = {
  'pages/AdminPage.tsx': { count: 8, why: 'the panel opened under one user or asset, which closes any other and names it' },
  'admin/ConfirmByEmail.tsx': { count: 2, why: 'the panel opened under one user, which names them' },
  'campaign/TokenTransferConfirmation.tsx': { count: 4, why: 'the question under one map, which names it' },
  'admin/game-systems/BackupNotice.tsx': { count: 1, why: 'the same thing from every row: the Backups tab' },
  'package/PackageSheetView.tsx': { count: 1, why: 'a preview of a sheet, which has no Edit' },
  'package/RetiredValues.tsx': { count: 1, why: 'a preview of a sheet, which keeps no such values' },
  'common/LoadFailed.tsx': { count: 1, why: 'read with the line it stands in, under one row at a time' },
  'common/ToastContainer.tsx': { count: 1, why: 'read with its message, which its name would say twice' },
  'documents/NewDocumentDialog.tsx': { count: 1, why: 'two formats, each with its own word' },
};

it('names what each control in a row or on a card is for', () => {
  const listed = (place: string) => Object.keys(ONE_AT_A_TIME).find((end) => place.includes(`/${end}:`));
  expect(found.filter((place) => !listed(place))).toEqual([]);
  for (const [end, { count }] of Object.entries(ONE_AT_A_TIME)) {
    expect(found.filter((place) => listed(place) === end), end).toHaveLength(count);
  }
});

/** Controls in a row named by a name `namesApart` has not seen, by file, with why no two are the same. */
const NEVER_THE_SAME: Record<string, { count: number; why: string }> = {
  'admin/game-systems/PackageFilePanel.tsx': { count: 2, why: 'the row that draws it gives it a name told apart' },
  'campaign/CreateMapModal.tsx': { count: 1, why: 'the colours of a new map, a list of ours' },
  'campaign/HpAmountBox.tsx': { count: 1, why: 'what hit points are called; the row gives it the name' },
  'campaign/MapPreviewPanel.tsx': { count: 1, why: 'the parts of a picture, a list of ours' },
  'campaign/PaintControls.tsx': { count: 1, why: 'the colours to paint with, a list of ours' },
  'campaign/PaintStrip.tsx': { count: 1, why: 'the colours to paint with, a list of ours' },
  'package/SectionLinks.tsx': { count: 1, why: 'the sections of a game system, as its package titles them' },
  'package/sections/ListSectionEditor.tsx': { count: 1, why: 'a section of a game system, as its package titles it' },
  'package/sections/LongTextSectionEditor.tsx': { count: 1, why: 'a section of a game system, as its package titles it' },
  'package/sections/TableEditor.tsx': { count: 1, why: 'a section of a game system, as its package titles it' },
  'pages/AdminPage.tsx': { count: 2, why: 'the backups, files of one folder' },
};

it('tells two rows of one name apart in the names of their controls', () => {
  const given = givenNameOnRows(sources);
  const listed = (place: string) => Object.keys(NEVER_THE_SAME).find((end) => place.includes(`/${end}:`));
  expect(given.filter((place) => !listed(place))).toEqual([]);
  for (const [end, { count }] of Object.entries(NEVER_THE_SAME)) {
    expect(given.filter((place) => listed(place) === end), end).toHaveLength(count);
  }
});

describe('the check of names somebody gave', () => {
  const inRow = (drawn: string, before = '') => givenNameOnRows([['0.tsx', `const List = () => { ${before} return <ul>{maps.map((map, index) => <li key={map.id}>${drawn}</li>)}</ul>; };`]]);

  it.each([
    ['a label with the name in it', '<button aria-label={`Edit ${map.name}`} />'],
    ['a label with a name that may be missing', "<input aria-label={`Role of ${map.owner?.displayName ?? 'nobody'}`} />"],
    ['a button with the name on it', '<button><Icon /> {map.name}</button>'],
    ['a name handed to a row', '<Row called={map.name} />'],
  ])('finds %s', (_what, drawn) => {
    expect(inRow(drawn)).toHaveLength(1);
  });

  it('finds a name held in a constant', () => {
    expect(inRow('<button aria-label={`Edit ${name}`} />', 'const name = map.name.trim();')).toHaveLength(1);
  });

  it('leaves a name told apart, and a place in the list', () => {
    expect(inRow('<button aria-label={`Edit ${names[index]}`} />', 'const names = namesApart(maps.map((map) => map.name));')).toEqual([]);
    expect(inRow('<input aria-label={`Name of map ${index + 1}`} value={map.name} />')).toEqual([]);
    expect(inRow('<Row called={names[index]} title={map.name} />')).toEqual([]);
  });
});

describe('the check', () => {
  const inRow = (drawn: string, ...others: string[]) =>
    sameNameOnEachRow([`const List = () => <ul>{maps.map((map) => <li key={map.id}>${drawn}</li>)}</ul>;`, ...others].map((source, i): [string, string] => [`${i}.tsx`, source]));

  it.each([
    ['words alone', '<button><Check /> Set Active</button>'],
    ['words that change', "<Button>{busy ? 'Placing...' : 'Place on Map'}</Button>"],
    ['a label over a name', '<button aria-label="Edit">{map.name}</button>'],
    ['an icon with a title', '<button title="Remove"><X /></button>'],
    ['a link', '<a href={map.url}>Download</a>'],
    ['a list with a title', '<select title="Change scope"><option>{map.name}</option></select>'],
    ['a box with a placeholder', '<input placeholder="Section title" value={map.name} />'],
    ['a box with nothing', '<textarea value={map.notes} />'],
    ['a tick inside its label', '<label><input type="checkbox" checked={map.worn} /> Equip</label>'],
    ['a list inside its label', '<label>Scope <select>{scopes.map((one) => <option key={one}>{one}</option>)}</select></label>'],
    ['a box its label points to', '<label htmlFor={`${map.id}-notes`}>Notes</label><NumberField id={`${map.id}-notes`} />'],
  ])('finds %s', (_what, drawn) => {
    expect(inRow(drawn)).toHaveLength(1);
  });

  it('finds one in a component the row draws, and in what that draws', () => {
    expect(inRow('<Card />', 'export const Card = () => <Actions />;', 'function Actions() { return <button>Edit</button>; }')).toEqual(['2.tsx:1 Edit']);
  });

  it('finds one in what a function called in the row draws, or handed to it', () => {
    const drawn = 'const Sheet = () => { const renderRow = (row) => <button title="Remove section"><X /></button>; return <ul>{LIST}</ul>; };';
    expect(sameNameOnEachRow([['0.tsx', drawn.replace('LIST', 'rows.map((row) => <Drag key={row.id}>{(grip) => renderRow(row, grip)}</Drag>)')]])).toEqual(['0.tsx:1 "Remove section"']);
    expect(sameNameOnEachRow([['0.tsx', drawn.replace('LIST', 'rows.map(renderRow)')]])).toHaveLength(1);
    expect(sameNameOnEachRow([['0.tsx', drawn.replace('LIST', 'renderRow(rows[0])')]])).toEqual([]);
  });

  it.each([
    ['a label that says which', '<button aria-label={`Set Active: ${map.name}`}>Set Active</button>'],
    ['its name on it', '<button>{map.name}</button>'],
    ['a title that says which', '<button title={`Remove ${map.name}`}><X /></button>'],
    ['a box whose label says which', '<label htmlFor={map.id}>{map.name}</label><input id={map.id} />'],
    ['a tick inside a label that says which', '<label><input type="checkbox" /> {map.name}</label>'],
    ['a box that takes its name from what draws it', '<input {...props} />'],
    ['a file box behind a button', '<input type="file" className="hidden" />'],
    ['what a window over the rows holds', '<Modal><button>Cancel</button></Modal>'],
  ])('leaves %s', (_what, drawn) => {
    expect(inRow(drawn)).toEqual([]);
  });

  it('finds a row in a window, and leaves what stands in no row', () => {
    expect(sameNameOnEachRow([['0.tsx', 'const Notes = () => <Modal>{notes.map((note) => <button key={note.id}>Edit</button>)}<button>Close</button></Modal>;']])).toEqual(['0.tsx:1 Edit']);
  });
});
