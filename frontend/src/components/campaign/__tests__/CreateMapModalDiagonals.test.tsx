/**
 * Create Map describes the alternating diagonal rule at the Grid Scale
 * chosen. It read "5/10/5/10 ft diagonals" whatever the scale, so on 10 ft
 * squares it named half of what each diagonal costs.
 *
 * It starts on the campaign's game system's rule. It started on Flat in
 * every campaign, a Fantasy d20 one included, whose default is Alternating.
 */

import { it, expect, vi, beforeAll } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

vi.mock('@/services/api', () => {
  const client = { getAssetUrl: (id: string) => `/api/assets/maps/${id}`, getAssetThumbnailUrl: (id: string) => `/api/assets/maps/${id}/thumbnail`, listAssets: vi.fn().mockResolvedValue({ assets: [], pagination: {} }) };
  return { api: client, default: client };
});
vi.mock('@/services/map.service', () => ({ default: { createMap: vi.fn() } }));
vi.mock('@/utils/detectMapGrid', () => ({ detectMapGrid: vi.fn().mockResolvedValue(null) }));
vi.mock('@/components/assets/AssetUploadModal', () => ({ default: () => null }));

import CreateMapModal from '../CreateMapModal';
import { GameSystem } from '@/types/gameSystem';

beforeAll(() => {
  // The preview draws on a canvas, which the test page does not have.
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', { value: () => null, configurable: true });
});

it('describes the alternating rule at the Grid Scale chosen, a custom one included', () => {
  render(<CreateMapModal isOpen campaignId="campaign-1" gameSystem={null} onClose={vi.fn()} onCreated={vi.fn()} />);
  expect(screen.getByText('Alternating - 5/10/5/10 ft diagonals')).toBeInTheDocument();

  fireEvent.click(screen.getByText('10 ft'));
  expect(screen.getByText('Alternating - 10/20/10/20 ft diagonals')).toBeInTheDocument();

  fireEvent.click(screen.getByText('Custom'));
  fireEvent.change(screen.getByPlaceholderText('ft'), { target: { value: '3' } });
  expect(screen.getByText('Alternating - 3/6/3/6 ft diagonals')).toBeInTheDocument();

  fireEvent.change(screen.getByRole('combobox', { name: 'Distance Unit' }), { target: { value: 'm' } });
  expect(screen.getByText('Alternating - 1.5/3/1.5/3 m diagonals')).toBeInTheDocument();
});

it('names the game system whose default the flat rule is by its short name', () => {
  render(<CreateMapModal isOpen campaignId="campaign-1" gameSystem={null} onClose={vi.fn()} onCreated={vi.fn()} />);
  expect(screen.getByText('5E default')).toBeInTheDocument();
});

it('names the game system whose default the alternating rule is by its name', () => {
  render(<CreateMapModal isOpen campaignId="campaign-1" gameSystem={null} onClose={vi.fn()} onCreated={vi.fn()} />);
  expect(screen.getByText('Fantasy d20 default')).toBeInTheDocument();
});

it('names each rule as the default of that one system and of no other', () => {
  render(<CreateMapModal isOpen campaignId="campaign-1" gameSystem={null} onClose={vi.fn()} onCreated={vi.fn()} />);
  const under = (value: string) => screen.getByDisplayValue(value).closest('label')?.querySelector('p')?.textContent;
  expect(under('flat')).toBe('5E default');
  expect(under('alternating')).toBe('Fantasy d20 default');
  expect(screen.getAllByText(/ default$/).map((line) => line.textContent)).toEqual(['5E default', 'Fantasy d20 default']);
});

it("starts on the campaign's game system's rule, and on Flat where the system has none", () => {
  const chosen = (gameSystem: GameSystem | null) => {
    const { unmount } = render(<CreateMapModal isOpen campaignId="campaign-1" gameSystem={gameSystem} onClose={vi.fn()} onCreated={vi.fn()} />);
    const rule = (screen.getByDisplayValue('alternating') as HTMLInputElement).checked ? 'alternating' : 'flat';
    unmount();
    return rule;
  };
  expect(chosen(GameSystem.FANTASY_D20)).toBe('alternating');
  expect(chosen(GameSystem.FIFTH_EDITION)).toBe('flat');
  expect(chosen(GameSystem.HORROR_D100)).toBe('flat');
  expect(chosen(null)).toBe('flat');
});

it("goes back to the campaign's rule when it is opened again after another was chosen", () => {
  const props = { campaignId: 'campaign-1', gameSystem: GameSystem.FANTASY_D20, onClose: vi.fn(), onCreated: vi.fn() };
  const { rerender } = render(<CreateMapModal isOpen {...props} />);
  fireEvent.click(screen.getByDisplayValue('flat'));
  expect((screen.getByDisplayValue('flat') as HTMLInputElement).checked).toBe(true);
  rerender(<CreateMapModal isOpen={false} {...props} />);
  rerender(<CreateMapModal isOpen {...props} />);
  expect((screen.getByDisplayValue('alternating') as HTMLInputElement).checked).toBe(true);
});

it('names the map name box by its label', () => {
  render(<CreateMapModal isOpen campaignId="campaign-1" gameSystem={null} onClose={vi.fn()} onCreated={vi.fn()} />);
  expect(screen.getByRole('textbox', { name: /^Map Name/ })).toHaveAttribute('placeholder', 'e.g. Tavern Interior, World Map...');
});
