/**
 * Rows of the same name have controls of their own names.
 *
 * Three hit dice of one class had three buttons called "Remove Fighter hit
 * dice", and two files of one name two called "Delete map". A screen reader
 * said the same for each, and so did its list of the page's buttons. Every
 * list of a sheet is doubled here and each tab read, to edit and to view; rowNames.test.ts holds
 * the rows of every other list to it from the source.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import CharacterSheetEditorModal from '@/components/character/CharacterSheetEditorModal';
import CharacterSheetViewerModal from '@/components/character/CharacterSheetViewerModal';
import { fantasyD20Character } from '@/components/character-sheets/fantasy-d20/__tests__/fantasyD20Fixture';
import { fifthEditionCharacter } from '@/components/character-sheets/fifth-edition/__tests__/fifthEditionFixture';
import { horrorD100Character } from '@/components/character-sheets/horror-d100/__tests__/sheetFixture';
import { holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { sharedNames } from '@/test/sharedNames';
import { CampaignRole, type CampaignMembership, type Character, type CharacterData } from '@/types';
import { namesApart, namesApartAcross } from '@/utils/namesApart';

vi.mock('@/hooks/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries')>()),
  useServerConfigQuery: () => ({ data: undefined }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
vi.mock('@/contexts/AuthContext', () => {
  const auth = { user: { id: 'owner', platformRole: 'USER' }, authenticated: true };
  return { useAuth: () => auth };
});
vi.mock('@/contexts/WebSocketContext', () => {
  const table = { socket: { rollDice: () => undefined, emitHitDiceSpend: () => undefined, on: () => undefined, off: () => undefined } };
  return { useOptionalWebSocket: () => table };
});
vi.mock('@/services/api', () => {
  const api = { updateCharacter: vi.fn() };
  return { api, default: api };
});

/** The sheet with every row of every list in it twice; a second id where a row has one. */
function doubled(value: unknown): unknown {
  if (Array.isArray(value)) {
    const rows = value.map(doubled);
    const second = rows.map((row) => (typeof row === 'object' && row !== null && 'id' in row ? { ...row, id: `${String(row.id)}-2` } : row));
    return rows.every((row) => typeof row === 'object') ? [...rows, ...second] : rows;
  }
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, held]) => [key, doubled(held)]));
}

/** Each list of a sheet whose rows are named by the person, given one row of the list's own name before it is doubled. */
const NAMED_LISTS: Record<string, string[]> = {
  '5E': ['customSkills', 'hitDice', 'attacks', 'inventory', 'featuresAndTraits', 'spellcasting.spells'],
  'Fantasy d20': [
    'loreSkills', 'strikes', 'inventory', 'classFeatures', 'feats.ancestryAndHeritage', 'feats.class', 'feats.skill', 'feats.general', 'feats.bonus',
    'spellcasting.cantrips', 'spellcasting.spells', 'spellcasting.focusSpells.spells', 'spellcasting.innateSpells', 'spellcasting.rituals',
  ],
  'Horror d100': ['weapons', 'armor', 'contacts', 'story', 'skills.own'],
  Flexible: [],
  'An installed system': [],
};

const isHeld = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

function withRow(data: Record<string, unknown>, path: string): Record<string, unknown> {
  const [first, ...rest] = path.split('.');
  if (rest.length > 0) return { ...data, [first]: withRow(isHeld(data[first]) ? data[first] : {}, rest.join('.')) };
  const named = { name: `Row of ${first}`, title: `Row of ${first}`, class: `Row of ${first}` };
  return { ...data, [first]: [{ ...named, level: 1, rank: 1, value: 1, quantity: 1, bulk: 0, properties: ['Row of properties'], attackBonus: 3, additionalDamage: [{ label: 'Two hands', damageRoll: '1d8' }], skill: 'Brawl', description: '', notes: '', text: '', damageRoll: '1d6', damage: '1d6', die: 'd10', maximum: 1, remaining: 1 }] };
}

const sheets: Record<string, () => Character> = {
  '5E': fifthEditionCharacter,
  'Fantasy d20': fantasyD20Character,
  'Horror d100': horrorD100Character,
  'An installed system': () => ({
    ...fantasyD20Character(),
    gameSystem: EXAMPLE_ID,
    data: { name: 'Wren Tallow', cargo: [{ id: 'c1', text: 'Tar' }], tools: [{ id: 'a', tool: 'Adze', edge: 3 }] } as CharacterData,
  }),
  Flexible: () => ({
    ...fantasyD20Character(),
    gameSystem: null,
    data: {
      sections: [
        { id: 's1', title: 'Stats', type: 'stats', fields: [{ id: 'f1', name: 'Grit', value: 10, modifier: 0 }] },
        { id: 's2', title: 'Kit', type: 'list', items: [{ id: 'i1', text: 'Rope', checked: false }] },
        { id: 's3', title: '', type: 'text', value: '' },
        { id: 's5', title: '  ', type: 'list', items: [{ id: 'i2', text: '', checked: false }] },
        { id: 's4', title: 'Gear', type: 'table', columns: [{ id: 'c1', name: 'Item' }], rows: [{ id: 'r1', cells: { c1: 'Lamp' } }] },
      ],
    } as CharacterData,
  }),
};

beforeEach(() => {
  vi.clearAllMocks();
  holdListedSystems([exampleRow()]);
  holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage());
});

const membership: CampaignMembership = { id: 'm-1', userId: 'owner', campaignId: 'camp-1', role: CampaignRole.PLAYER, characterIds: [], joinedAt: '2026-01-01T00:00:00.000Z' };

describe('every list of a sheet, with each row twice', () => {
  it.each(Object.keys(sheets).flatMap((system) => ['edit', 'view'].map((to) => [system, to])))('has no two controls of one name on a tab of %s, to %s', async (system, to) => {
    const character = sheets[system]();
    const data = doubled(NAMED_LISTS[system].reduce(withRow, { ...character.data } as Record<string, unknown>)) as CharacterData;
    render(
      <QueryClientProvider client={new QueryClient()}>
        {to === 'edit'
          ? <CharacterSheetEditorModal character={{ ...character, data }} onClose={() => undefined} />
          // At the table, where its rolls are buttons.
          : <CharacterSheetViewerModal character={{ ...character, data, userId: 'owner', campaignId: 'camp-1' }} campaignId="camp-1" membership={membership} onClose={() => undefined} />}
      </QueryClientProvider>,
    );
    await (to === 'edit' ? screen.findAllByRole('textbox') : screen.findByRole('dialog'));
    const shared: Record<string, string[]> = {};
    const tabs = document.querySelectorAll<HTMLElement>('[role="tab"]');
    const unseen = new Set(to === 'view' ? [] : NAMED_LISTS[system].map((path) => `Row of ${path.slice(path.lastIndexOf('.') + 1)}`));
    let twice = 0;
    const read = (tab: string) => {
      shared[tab] = sharedNames();
      twice += document.querySelectorAll('[aria-label*="(2 of "]').length;
    };
    if (tabs.length === 0) read('sheet');
    for (const tab of tabs) {
      fireEvent.click(tab);
      read(tab.textContent ?? '');
      for (const name of unseen) if (document.querySelector(`[aria-label*="${name} ("]`)) unseen.delete(name);
    }
    expect([...unseen], 'lists that no tab drew').toEqual([]);
    expect(twice, 'buttons of a second row of the same name').toBeGreaterThan(0);
    expect(Object.fromEntries(Object.entries(shared).filter(([, names]) => names.length > 0))).toEqual({});
  });
});

it('calls a section of a Flexible sheet with no title by its type', async () => {
  render(<QueryClientProvider client={new QueryClient()}><CharacterSheetEditorModal character={sheets.Flexible()} onClose={() => undefined} /></QueryClientProvider>);
  expect(await screen.findByRole('textbox', { name: 'List, entry 1' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Remove section Text' })).toBeInTheDocument();
});

it('tells names apart by their place among those that are the same', () => {
  expect(namesApart(['Goblin', 'Ogre', 'goblin ', 'Goblin'])).toEqual(['Goblin (1 of 3)', 'Ogre', 'goblin (2 of 3)', 'Goblin (3 of 3)']);
  expect(namesApart([])).toEqual([]);
  expect(namesApartAcross([['Light', 'Shield'], [], ['Light']])).toEqual([['Light (1 of 2)', 'Shield'], [], ['Light (2 of 2)']]);
});
