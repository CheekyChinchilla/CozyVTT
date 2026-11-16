/**
 * Which sheet the window over a character draws for each game system, for a
 * character with none and for one of a system this build does not know, and
 * what it hands that sheet: reading and editing alike.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Character, CampaignMembership } from '@/types';
import CharacterSheetViewerModal from '../CharacterSheetViewerModal';
import CharacterSheetEditorModal from '../CharacterSheetEditorModal';

const h = vi.hoisted(() => {
  const drawn: { sheet: string; props: Record<string, unknown> }[] = [];
  const standIn = (sheet: string) => (props: Record<string, unknown>) => {
    drawn.push({ sheet, props });
    return null;
  };
  return { drawn, standIn };
});

vi.mock('../../character-sheets/fifth-edition/FifthEditionCharacterView', () => ({ FifthEditionCharacterView: h.standIn('5E view') }));
vi.mock('../../character-sheets/fantasy-d20/FantasyD20CharacterView', () => ({ default: h.standIn('Fantasy d20 view') }));
vi.mock('../../character-sheets/horror-d100/HorrorD100CharacterView', () => ({ default: h.standIn('Horror d100 view') }));
vi.mock('../../character-sheets/flexible/FlexibleCharacterSheetView', () => ({ FlexibleCharacterSheetView: h.standIn('Flexible view') }));
vi.mock('../../character-sheets/fifth-edition/FifthEditionCharacterEditor', () => ({ default: h.standIn('5E editor') }));
vi.mock('../../character-sheets/fantasy-d20/FantasyD20CharacterEditor', () => ({ default: h.standIn('Fantasy d20 editor') }));
vi.mock('../../character-sheets/horror-d100/HorrorD100CharacterEditor', () => ({ default: h.standIn('Horror d100 editor') }));
vi.mock('../../character-sheets/flexible/FlexibleCharacterSheetEdit', () => ({ FlexibleCharacterSheetEdit: h.standIn('Flexible editor') }));
vi.mock('../../character-sheets/UnsupportedSystemSheet', () => ({ UnsupportedSystemSheet: h.standIn('Unsupported') }));

vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => undefined }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'owner', platformRole: 'USER' } }) }));
vi.mock('@/contexts/WebSocketContext', () => ({
  useOptionalWebSocket: () => ({ socket: { rollDice: vi.fn(), emitHitDiceSpend: vi.fn(), on: vi.fn(), off: vi.fn() } }),
}));
vi.mock('@/services/api', () => ({ api: {} }));

const player = { userId: 'owner', campaignId: 'camp-1', role: 'PLAYER', characterIds: [] } as unknown as CampaignMembership;
const character = (gameSystem: string | null | undefined): Character => ({
  id: 'char-1', userId: 'owner', campaignId: 'camp-1', name: 'Aldra', gameSystem, data: {},
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
}) as unknown as Character;

const SYSTEMS: [string | null | undefined, string][] = [
  ['FIFTH_EDITION', '5E'],
  ['FANTASY_D20', 'Fantasy d20'],
  ['HORROR_D100', 'Horror d100'],
  [null, 'Flexible'],
  [undefined, 'Flexible'],
  ['', 'Flexible'],
];

/** The names of the props a sheet was handed, with `undefined` ones left in: those were written out. */
const handed = () => Object.keys(h.drawn[h.drawn.length - 1].props).sort();
const last = () => h.drawn[h.drawn.length - 1];

beforeEach(() => {
  h.drawn.length = 0;
});

describe('the sheet a character is read on', () => {
  const open = (gameSystem: string | null | undefined) => {
    const sheet = character(gameSystem);
    render(<CharacterSheetViewerModal character={sheet} campaignId="camp-1" membership={player} onClose={() => {}} />);
    return sheet;
  };

  it.each(SYSTEMS)('is, for %s, the %s one', (gameSystem, name) => {
    const sheet = open(gameSystem);
    expect(new Set(h.drawn.map((d) => d.sheet))).toEqual(new Set([`${name} view`]));
    expect(last().props.character).toBe(sheet);
    expect(last().props.onEdit).toBeTypeOf('function');
  });

  it('is handed, in 5E, the roll, the roll mode and the spending of a hit die', () => {
    open('FIFTH_EDITION');
    expect(handed()).toEqual(['character', 'onEdit', 'onRoll', 'onSpendHitDie', 'rollMode']);
    expect(last().props).toMatchObject({ rollMode: 'normal' });
    expect(last().props.onRoll).toBeTypeOf('function');
    expect(last().props.onSpendHitDie).toBeTypeOf('function');
  });

  it('is handed, in Fantasy d20, the roll and the roll mode', () => {
    open('FANTASY_D20');
    expect(handed()).toEqual(['character', 'onEdit', 'onRoll', 'rollMode']);
    expect(last().props).toMatchObject({ rollMode: 'normal' });
    expect(last().props.onRoll).toBeTypeOf('function');
  });

  it('is handed, in Horror d100, the roll and whether to show the original values, and no roll mode', () => {
    open('HORROR_D100');
    expect(handed()).toEqual(['character', 'onEdit', 'onRoll', 'showOriginalValues']);
    expect(last().props).toMatchObject({ showOriginalValues: true });
    expect(last().props.onRoll).toBeTypeOf('function');
  });

  it('is handed, with no system, the character and Edit alone', () => {
    open(null);
    expect(handed()).toEqual(['character', 'onEdit']);
  });

  it('is the read-only one for a system this build does not know, handed the character and why', () => {
    const sheet = open('SOMETHING_ELSE');
    expect(new Set(h.drawn.map((d) => d.sheet))).toEqual(new Set(['Unsupported']));
    expect(last().props).toEqual({ character: sheet, isTemplate: false, reason: 'retired' });
  });

  it.each([
    ['FIFTH_EDITION', true],
    ['FANTASY_D20', true],
    ['HORROR_D100', false],
    [null, false],
    ['SOMETHING_ELSE', false],
  ])('offers Roll mode for %s: %s', (gameSystem, offered) => {
    open(gameSystem);
    expect(screen.queryByRole('group', { name: 'Roll mode' }) !== null).toBe(offered);
  });
});

describe('the sheet a character is edited on', () => {
  const onClose = vi.fn();
  const open = (gameSystem: string | null | undefined) => {
    const sheet = character(gameSystem);
    render(<CharacterSheetEditorModal character={sheet} onClose={onClose} />);
    return sheet;
  };

  it.each(SYSTEMS)('is, for %s, the %s one, handed the same five things', (gameSystem, name) => {
    const sheet = open(gameSystem);
    expect(new Set(h.drawn.map((d) => d.sheet))).toEqual(new Set([`${name} editor`]));
    expect(handed()).toEqual(['character', 'onCancel', 'onDirtyChange', 'onDone', 'onSave']);
    expect(last().props.character).toBe(sheet);
    expect(last().props.onDone).toBe(onClose);
    expect(last().props.onSave).toBeTypeOf('function');
    expect(last().props.onCancel).toBeTypeOf('function');
    expect(last().props.onDirtyChange).toBeTypeOf('function');
  });

  it('is the read-only one for a system this build does not know, handed the character and why', () => {
    const sheet = open('SOMETHING_ELSE');
    expect(new Set(h.drawn.map((d) => d.sheet))).toEqual(new Set(['Unsupported']));
    expect(last().props).toEqual({ character: sheet, isTemplate: false, reason: 'retired' });
  });
});
