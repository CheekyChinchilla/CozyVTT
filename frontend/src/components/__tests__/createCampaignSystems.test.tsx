/**
 * The game systems Create Campaign offers: the three CozyVTT ships, then
 * each installed package the server lists, which leaves a disabled one out.
 * A package the page holds only by its definition (a disabled one, whose
 * characters still open) is never offered for a new campaign.
 */
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { BUILT_IN_ROWS, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const createCampaign = vi.hoisted(() => vi.fn());
vi.mock('@/services/campaign.service', () => ({ default: { createCampaign } }));

import CreateCampaignModal from '../CreateCampaignModal';

const DISABLED_ID = 'tide-and-tallow';

beforeEach(() => {
  createCampaign.mockReset().mockResolvedValue({ id: 'c1', name: 'Harbour Table' });
  holdListedSystems([...BUILT_IN_ROWS, exampleRow()]);
  // A disabled package: the list leaves it out, and a sheet on it fetched its definition.
  holdDefinition(DISABLED_ID, 'b'.repeat(64), { ...examplePackage(), id: DISABLED_ID, name: 'Tide and Tallow' });
});
afterEach(() => clearInstalledSystems());

let client: QueryClient;
const open = () => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <CreateCampaignModal isOpen onClose={() => {}} onSuccess={() => {}} />
    </QueryClientProvider>
  );
};

it('lists an enabled package after the built-in systems and leaves a disabled one out', () => {
  open();
  const options = [...screen.getByLabelText(/Game System/).querySelectorAll('option')].map((option) => [option.value, option.textContent]);
  expect(options).toEqual([
    ['', 'Flexible (No System)'],
    ['FIFTH_EDITION', '5E (SRD 5.1)'],
    ['FANTASY_D20', 'Fantasy d20 (ORC)'],
    ['HORROR_D100', 'Horror d100'],
    [EXAMPLE_ID, 'Brine & Bellows'],
  ]);
});

it('shows a chosen package in its tint, says it is kept, and creates the campaign on it', async () => {
  open();
  fireEvent.change(screen.getByLabelText(/Game System/), { target: { value: EXAMPLE_ID } });
  const badge = screen.getByText('Brine & Bellows', { selector: 'span' });
  expect(badge.className).toContain('bg-info/10');
  expect(screen.getByText(/cannot be changed to another game system later/)).toBeInTheDocument();

  fireEvent.change(screen.getByPlaceholderText('The Lantern Road'), { target: { value: 'Harbour Table' } });
  fireEvent.click(screen.getByRole('button', { name: /Create Campaign/ }));
  await waitFor(() => expect(createCampaign).toHaveBeenCalledWith(expect.objectContaining({ name: 'Harbour Table', gameSystem: EXAMPLE_ID })));
});

it('shows the server\'s refusal as sent when the package was disabled meanwhile, and fetches the list again', async () => {
  createCampaign.mockRejectedValue({ response: { status: 400, data: { error: 'Validation Error', message: 'CozyVTT does not support that game system.' } } });
  open();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  fireEvent.change(screen.getByLabelText(/Game System/), { target: { value: EXAMPLE_ID } });
  fireEvent.change(screen.getByPlaceholderText('The Lantern Road'), { target: { value: 'Harbour Table' } });
  fireEvent.click(screen.getByRole('button', { name: /Create Campaign/ }));
  expect(await screen.findByRole('alert')).toHaveTextContent('CozyVTT does not support that game system.');
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['gameSystems'] });
});
