/**
 * A button in a list's row or on a card says which it is for. "Set Active",
 * "Edit" and "Read" were the same on every map, creature and document.
 */

import { describe, it, expect } from 'vitest';
import { sameNameOnEachRow } from '@/test/rowNames';

const sources = Object.entries(import.meta.glob<string>(['/src/**/*.tsx', '!/src/**/__tests__/**', '!/src/test/**'], { query: '?raw', import: 'default', eager: true }));
const found = sameNameOnEachRow(sources);

/** Buttons drawn in a row whose name may be the same, by file, with how many and why. */
const ONE_AT_A_TIME: Record<string, { count: number; why: string }> = {
  'pages/AdminPage.tsx': { count: 12, why: 'the panel opened under one user or asset, which closes any other and names it' },
  'campaign/TokenTransferConfirmation.tsx': { count: 4, why: 'the question under one map, which names it' },
  'admin/game-systems/BackupNotice.tsx': { count: 1, why: 'the same thing from every row: the Backups tab' },
  'package/PackageSheetView.tsx': { count: 1, why: 'a preview of a sheet, which has no Edit' },
  'package/RetiredValues.tsx': { count: 1, why: 'a preview of a sheet, which keeps no such values' },
  'common/ToastContainer.tsx': { count: 1, why: 'read with its message, which its name would say twice' },
  'documents/NewDocumentDialog.tsx': { count: 1, why: 'two formats, each with its own word' },
};

it('names what each button in a row or on a card is for', () => {
  const listed = (place: string) => Object.keys(ONE_AT_A_TIME).find((end) => place.includes(`/${end}:`));
  expect(found.filter((place) => !listed(place))).toEqual([]);
  for (const [end, { count }] of Object.entries(ONE_AT_A_TIME)) {
    expect(found.filter((place) => listed(place) === end), end).toHaveLength(count);
  }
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
  ])('finds %s', (_what, drawn) => {
    expect(inRow(drawn)).toHaveLength(1);
  });

  it('finds one in a component the row draws, and in what that draws', () => {
    expect(inRow('<Card />', 'export const Card = () => <Actions />;', 'function Actions() { return <button>Edit</button>; }')).toEqual(['2.tsx:1 Edit']);
  });

  it.each([
    ['a label that says which', '<button aria-label={`Set Active: ${map.name}`}>Set Active</button>'],
    ['its name on it', '<button>{map.name}</button>'],
    ['a title that says which', '<button title={`Remove ${map.name}`}><X /></button>'],
    ['what a window over the rows holds', '<Modal><button>Cancel</button></Modal>'],
  ])('leaves %s', (_what, drawn) => {
    expect(inRow(drawn)).toEqual([]);
  });

  it('finds a row in a window, and leaves what stands in no row', () => {
    expect(sameNameOnEachRow([['0.tsx', 'const Notes = () => <Modal>{notes.map((note) => <button key={note.id}>Edit</button>)}<button>Close</button></Modal>;']])).toEqual(['0.tsx:1 Edit']);
  });
});
