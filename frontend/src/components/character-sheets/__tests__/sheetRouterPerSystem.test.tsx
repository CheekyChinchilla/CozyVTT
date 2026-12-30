/**
 * Which sheet the character page draws for each game system, for a character
 * with none, for an installed package, and for one of a system this build
 * does not know, and that each is handed everything the page gave.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Character } from '@/types';
import { clearInstalledSystems, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import { CharacterSheetRouter } from '../CharacterSheetRouter';

const h = vi.hoisted(() => {
  const drawn: { sheet: string; props: Record<string, unknown> }[] = [];
  const standIn = (sheet: string) => (props: Record<string, unknown>) => {
    drawn.push({ sheet, props });
    return null;
  };
  return { drawn, standIn, getGameSystemDefinition: vi.fn() };
});

vi.mock('../fifth-edition/FifthEditionCharacterSheet', () => ({ default: h.standIn('5E') }));
vi.mock('../fantasy-d20/FantasyD20CharacterSheet', () => ({ default: h.standIn('Fantasy d20') }));
vi.mock('../horror-d100/HorrorD100CharacterSheet', () => ({ default: h.standIn('Horror d100') }));
vi.mock('../FlexibleCharacterSheet', () => ({ FlexibleCharacterSheet: h.standIn('Flexible') }));
vi.mock('../package/PackageSheetView', () => ({ PackageSheetView: h.standIn('Package view') }));
vi.mock('../package/PackageSheetEditor', () => ({ PackageSheetEditor: h.standIn('Package editor') }));
vi.mock('../UnsupportedSystemSheet', () => ({ UnsupportedSystemSheet: h.standIn('Unsupported') }));

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner' }, authenticated: true }) }));
vi.mock('@/services/api', () => {
  const client = { getGameSystemDefinition: (id: string) => h.getGameSystemDefinition(id), listGameSystems: () => Promise.resolve([]) };
  return { api: client, default: client };
});

const character = (gameSystem: string | null | undefined): Character => ({
  id: 'char-1', userId: 'owner', campaignId: null, name: 'Aldra', gameSystem, data: {},
}) as unknown as Character;

function show(node: React.ReactNode) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);
}

const sheets = () => new Set(h.drawn.map((d) => d.sheet));
const last = () => h.drawn[h.drawn.length - 1];

beforeEach(() => {
  h.drawn.length = 0;
  clearInstalledSystems();
  h.getGameSystemDefinition.mockReset();
});

it.each([
  ['FIFTH_EDITION', '5E'],
  ['FANTASY_D20', 'Fantasy d20'],
  ['HORROR_D100', 'Horror d100'],
  [null, 'Flexible'],
  [undefined, 'Flexible'],
])('draws, for %s, the %s sheet with everything it was given but whether it is a template', async (gameSystem, name) => {
  const sheet = character(gameSystem);
  const onSave = vi.fn();
  const onEditEnd = vi.fn();
  show(<CharacterSheetRouter character={sheet} mode="edit" onSave={onSave} onEditEnd={onEditEnd} isTemplate readerIsGm />);
  await waitFor(() => expect(h.drawn.length).toBeGreaterThan(0));
  expect(sheets()).toEqual(new Set([name]));
  expect(last().props).toEqual({ character: sheet, mode: 'edit', onSave, onEditEnd });
});

it.each([
  ['SOMETHING_ELSE', true],
  ['SOMETHING_ELSE', false],
  ['', false],
])('draws the read-only sheet for %s, a system an older version had, told whether it is a template (%s)', async (gameSystem, isTemplate) => {
  const sheet = character(gameSystem);
  show(<CharacterSheetRouter character={sheet} mode="edit" onSave={vi.fn()} isTemplate={isTemplate} />);
  await waitFor(() => expect(h.drawn.length).toBeGreaterThan(0));
  expect(sheets()).toEqual(new Set(['Unsupported']));
  expect(last().props).toEqual({ character: sheet, isTemplate, reason: 'retired' });
  expect(h.getGameSystemDefinition).not.toHaveBeenCalled();
});

describe('an installed package', () => {
  const definitionAnswers = () => {
    holdListedSystems([exampleRow()]);
    h.getGameSystemDefinition.mockResolvedValue({ id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: examplePackage() });
  };

  it('draws its editor in edit mode, handed its entry, what the page gave and whether the reader is the GM', async () => {
    definitionAnswers();
    const sheet = character(EXAMPLE_ID);
    const onSave = vi.fn();
    const onDirtyChange = vi.fn();
    show(<CharacterSheetRouter character={sheet} mode="edit" onSave={onSave} onDirtyChange={onDirtyChange} allowTokenPicture={false} readerIsGm />);
    await waitFor(() => expect(sheets()).toEqual(new Set(['Package editor'])));
    expect(last().props).toMatchObject({ character: sheet, allowTokenPicture: false, readerIsGm: true });
    expect(last().props.entry).toMatchObject({ kind: 'package', id: EXAMPLE_ID, label: 'Brine & Bellows' });
    expect((last().props.entry as { definition: unknown }).definition).not.toBeNull();
    expect(last().props.onSave).toBeTypeOf('function');
    act(() => (last().props.onDirtyChange as (dirty: boolean) => void)(true));
    expect(onDirtyChange).toHaveBeenCalledWith(true);
  });

  it('draws its view in view mode, for a reader who is not the GM when the page says nothing', async () => {
    definitionAnswers();
    show(<CharacterSheetRouter character={character(EXAMPLE_ID)} mode="view" />);
    await waitFor(() => expect(sheets()).toEqual(new Set(['Package view'])));
    expect(last().props).toMatchObject({ readerIsGm: false });
    expect(last().props.onEdit).toBeTypeOf('function');
  });

  it('shows a loading state while its definition is fetched', async () => {
    holdListedSystems([exampleRow()]);
    h.getGameSystemDefinition.mockReturnValue(new Promise(() => {}));
    show(<CharacterSheetRouter character={character(EXAMPLE_ID)} mode="edit" onSave={vi.fn()} />);
    expect(await screen.findByText('Loading character sheet...')).toBeInTheDocument();
    expect(h.drawn).toEqual([]);
  });

  it.each([
    ['a package the server has no definition of (404)', { response: { status: 404 } }],
    ['an id spelled like one of the names every object has', { response: { status: 404 } }, 'constructor'],
  ])('draws the read-only sheet for %s, saying it is not installed', async (_case, failure, id = EXAMPLE_ID) => {
    h.getGameSystemDefinition.mockRejectedValue(failure);
    const sheet = character(id);
    show(<CharacterSheetRouter character={sheet} mode="edit" onSave={vi.fn()} isTemplate />);
    await waitFor(() => expect(h.drawn.length).toBeGreaterThan(0));
    expect(sheets()).toEqual(new Set(['Unsupported']));
    expect(last().props).toEqual({ character: sheet, isTemplate: true, reason: 'notInstalled' });
  });

  it('draws the read-only sheet for a definition that could not be loaded, naming the package and offering to fetch it again', async () => {
    holdListedSystems([exampleRow()]);
    h.getGameSystemDefinition.mockRejectedValue({ response: { status: 500 } });
    const sheet = character(EXAMPLE_ID);
    show(<CharacterSheetRouter character={sheet} mode="edit" onSave={vi.fn()} />);
    await waitFor(() => expect(h.drawn.length).toBeGreaterThan(0));
    expect(sheets()).toEqual(new Set(['Unsupported']));
    expect(last().props).toMatchObject({ character: sheet, isTemplate: false, reason: 'unreadable', systemName: 'Brine & Bellows' });
    expect(last().props.onRetry).toBeTypeOf('function');
  });
});
