/**
 * The starting sheets Create New Character offers for each game system:
 * their names, their lines and their order.
 */
import { it, expect, vi } from 'vitest';
import { render as renderInDom, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import NewCharacterModal from '../NewCharacterModal';
import type { GameSystem } from '@/types';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-1', platformRole: 'USER' }, authenticated: true }) }));
vi.mock('@/services/api', () => {
  const api = { listCampaigns: () => Promise.resolve({ campaigns: [] }) };
  return { default: api, api };
});

const render = (node: React.ReactNode) => renderInDom(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);

/** Each starting sheet offered, as the name the server is asked for, the label and the line under it. */
function offered(): string[][] {
  return screen.getAllByRole('radio').map((radio) => {
    const option = radio.closest('label');
    if (!(radio instanceof HTMLInputElement) || !option) throw new Error('a starting sheet is not a labelled radio button');
    return [radio.value, option.querySelector('span')?.textContent ?? '', option.querySelector('p')?.textContent ?? ''];
  });
}

it.each([
  ['FIFTH_EDITION', [
    ['blank', 'Blank Character Sheet', 'Start with an empty Level 1 character'],
    ['fighter', 'Level 1 Fighter (Example)', 'A pre-built Fighter with standard array stats'],
  ]],
  ['FANTASY_D20', [
    ['blank', 'Blank Character Sheet', 'Start with an empty Level 1 character'],
    ['fighter', 'Level 1 Fighter (Example)', 'A pre-built Dwarf Fighter'],
  ]],
  ['HORROR_D100', [
    ['blank', 'Blank Character Sheet', 'Start with an empty character'],
    ['privateinvestigator', 'Private Detective (Example)', 'A gritty private eye ready for mysteries'],
  ]],
])('are, for %s, these', (system, sheets) => {
  render(<NewCharacterModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} preselectedGameSystem={system as GameSystem} />);
  expect(offered()).toEqual(sheets);
});

it('are not offered to a character with no system', () => {
  render(<NewCharacterModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} preselectedGameSystem={null} />);
  expect(screen.queryAllByRole('radio')).toEqual([]);
});

it('lists the systems to choose from in order, after Flexible', () => {
  render(<NewCharacterModal isOpen onClose={vi.fn()} onSuccess={vi.fn()} />);
  const options = [...screen.getByLabelText(/Game System/).querySelectorAll('option')].map((option) => [option.value, option.textContent]);
  expect(options.slice(-3)).toEqual([
    ['FIFTH_EDITION', '5E (SRD 5.1)'],
    ['FANTASY_D20', 'Fantasy d20 (ORC)'],
    ['HORROR_D100', 'Horror d100'],
  ]);
  expect(options).toHaveLength(4);
});
