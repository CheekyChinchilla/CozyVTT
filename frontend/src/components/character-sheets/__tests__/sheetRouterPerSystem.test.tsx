/**
 * Which sheet the character page draws for each game system, for a character
 * with none and for one of a system this build does not know, and that each
 * is handed everything the page gave.
 */
import { it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import type { Character } from '@/types';
import { CharacterSheetRouter } from '../CharacterSheetRouter';

const h = vi.hoisted(() => {
  const drawn: { sheet: string; props: Record<string, unknown> }[] = [];
  const standIn = (sheet: string) => (props: Record<string, unknown>) => {
    drawn.push({ sheet, props });
    return null;
  };
  return { drawn, standIn };
});

vi.mock('../fifth-edition/FifthEditionCharacterSheet', () => ({ default: h.standIn('5E') }));
vi.mock('../fantasy-d20/FantasyD20CharacterSheet', () => ({ default: h.standIn('Fantasy d20') }));
vi.mock('../horror-d100/HorrorD100CharacterSheet', () => ({ default: h.standIn('Horror d100') }));
vi.mock('../FlexibleCharacterSheet', () => ({ FlexibleCharacterSheet: h.standIn('Flexible') }));
vi.mock('../UnsupportedSystemSheet', () => ({ UnsupportedSystemSheet: h.standIn('Unsupported') }));

const character = (gameSystem: string | null | undefined): Character => ({
  id: 'char-1', userId: 'owner', campaignId: null, name: 'Aldra', gameSystem, data: {},
}) as unknown as Character;

beforeEach(() => {
  h.drawn.length = 0;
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
  const onCancel = vi.fn();
  render(<CharacterSheetRouter character={sheet} mode="edit" onSave={onSave} onCancel={onCancel} isTemplate />);
  await waitFor(() => expect(h.drawn.length).toBeGreaterThan(0));
  expect(new Set(h.drawn.map((d) => d.sheet))).toEqual(new Set([name]));
  expect(h.drawn[h.drawn.length - 1].props).toEqual({ character: sheet, mode: 'edit', onSave, onCancel });
});

it.each([
  ['SOMETHING_ELSE', true],
  ['SOMETHING_ELSE', false],
  ['', false],
  ['constructor', false],
])('draws the read-only sheet for %s, told whether it is a template (%s)', async (gameSystem, isTemplate) => {
  const sheet = character(gameSystem);
  render(<CharacterSheetRouter character={sheet} mode="edit" onSave={vi.fn()} isTemplate={isTemplate} />);
  await waitFor(() => expect(h.drawn.length).toBeGreaterThan(0));
  expect(new Set(h.drawn.map((d) => d.sheet))).toEqual(new Set(['Unsupported']));
  expect(h.drawn[h.drawn.length - 1].props).toEqual({ character: sheet, isTemplate });
});
