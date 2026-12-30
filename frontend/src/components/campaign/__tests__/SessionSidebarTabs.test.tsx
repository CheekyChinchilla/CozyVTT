/**
 * The session rail's tabs fit the rail.
 *
 * Five labelled tabs need about 400 pixels and the rail is often narrower,
 * so the last one, **Session**, was cut off at its edge. Below that width
 * only the open tab shows its label (a container query, which only a
 * browser can measure); the others keep their names for screen readers and
 * show them as a hover title.
 *
 * A tab at rest is drawn softer than the open one in every theme, the dark
 * ones too, where the muted text is as light as the theme's own colour.
 */

import { it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const nothing = vi.hoisted(() => () => ({ default: () => null }));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));
vi.mock('../ChatPanel', nothing);
vi.mock('../DiceRoller', nothing);
vi.mock('../VibeTracker', nothing);
vi.mock('../InitiativeTracker', nothing);
vi.mock('../SessionControls', nothing);
vi.mock('../SessionHistory', nothing);
vi.mock('../PersonalNotes', nothing);

import SessionSidebar from '../SessionSidebar';
import { TAB_AT_REST } from '../sessionTabs';
import { PRESET_THEMES, pageEnd } from '@/themes';
import { AA_LARGE, AA_TEXT, contrastRatioChannels } from '@/utils/color';
import { colourNamed } from '@/test/classColours';

const label = (name: string) => screen.getByRole('tab', { name }).querySelector('span')!;

it('names every tab, and shows only the open tab\'s label in a narrow rail', () => {
  render(<SessionSidebar />);

  for (const name of ['Chat', 'Dice', 'Initiative', 'Notes', 'Session']) {
    expect(screen.getByRole('tab', { name }).getAttribute('title')).toBe(name);
  }
  expect(label('Chat').className).not.toMatch(/sr-only/);
  expect(label('Session').className).toMatch(/(^|\s)sr-only(\s|$)/);

  fireEvent.click(screen.getByRole('tab', { name: 'Session' }));

  expect(label('Session').className).not.toMatch(/sr-only/);
  expect(label('Chat').className).toMatch(/(^|\s)sr-only(\s|$)/);
});

it('gives the tabs that are not open the soft colours, their names back to full under the pointer', () => {
  render(<SessionSidebar />);
  fireEvent.click(screen.getByRole('tab', { name: 'Chat' }));
  const [open, waiting] = [screen.getByRole('tab', { name: 'Chat' }), screen.getByRole('tab', { name: 'Dice' })];
  expect(open).toHaveClass('text-brand-ink');
  expect(waiting).toHaveClass('group', TAB_AT_REST.icon, 'hover:text-ink');
  expect(label('Dice')).toHaveClass(...TAB_AT_REST.words.split(' '));
  expect(label('Chat')).not.toHaveClass('text-hint');
});

it.each(PRESET_THEMES.map(({ name, colors }) => [name, colors] as const))('leaves the open tab in the lead in %s, with icons that show and names that read', (_name, theme) => {
  const [icon, words] = [TAB_AT_REST.icon, TAB_AT_REST.words].map((classes) => colourNamed(classes.split(' ')[0].replace('text-', ''), theme));
  for (const ground of [theme.bgBase, theme.bgSurface, theme.paper, pageEnd(theme)]) {
    expect(contrastRatioChannels(icon, ground)).toBeGreaterThanOrEqual(AA_LARGE);
    expect(contrastRatioChannels(words, ground)).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrastRatioChannels(colourNamed('brand-ink', theme), ground) / contrastRatioChannels(icon, ground)).toBeGreaterThan(1.3);
  }
});
