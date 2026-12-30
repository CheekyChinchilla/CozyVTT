/**
 * The game systems Create Campaign offers: the three CozyVTT ships, then
 * each installed package the server lists, which leaves a disabled one out.
 * A package the page holds only by its definition (a disabled one, whose
 * characters still open) is never offered for a new campaign.
 */
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { BUILT_IN_ROWS, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const createCampaign = vi.hoisted(() => vi.fn());
const listGameSystems = vi.hoisted(() => vi.fn());
vi.mock('@/services/campaign.service', () => ({ default: { createCampaign } }));
vi.mock('@/services/api', () => {
  const api = { listGameSystems: () => listGameSystems() };
  return { default: api, api };
});

import CreateCampaignModal from '../CreateCampaignModal';
import { queryKeys } from '@/hooks/queries';

const DISABLED_ID = 'tide-and-tallow';

beforeEach(() => {
  createCampaign.mockReset().mockResolvedValue({ id: 'c1', name: 'Harbour Table' });
  listGameSystems.mockReset().mockResolvedValue(BUILT_IN_ROWS);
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

it('shows the server\'s refusal as sent when the package was disabled meanwhile, fetches the list again and drops the package', async () => {
  createCampaign.mockRejectedValue({ response: { status: 400, data: { error: 'Validation Error', message: 'CozyVTT does not support that game system.' } } });
  open();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const fetchQuery = vi.spyOn(client, 'fetchQuery');
  fireEvent.change(screen.getByLabelText(/Game System/), { target: { value: EXAMPLE_ID } });
  fireEvent.change(screen.getByPlaceholderText('The Lantern Road'), { target: { value: 'Harbour Table' } });
  fireEvent.click(screen.getByRole('button', { name: /Create Campaign/ }));
  expect(await screen.findByRole('alert')).toHaveTextContent('CozyVTT does not support that game system.');
  expect(fetchQuery).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['gameSystems'] }));
  // Only the package's own definition is fetched again.
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['gameSystemDefinition', EXAMPLE_ID] });
  expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['gameSystemDefinition'] });
  await waitFor(() => expect(screen.getByLabelText(/Game System/)).toHaveValue(''));
  expect(screen.getByRole('alert')).toHaveTextContent('CozyVTT does not support that game system.');
});

// Only the systems CozyVTT ships were listed, and nothing said others were missing.
it('says so when the list of installed systems cannot be loaded, and lists them once asked again', async () => {
  clearInstalledSystems();
  open();
  listGameSystems.mockRejectedValueOnce(new Error('no answer'));
  await act(() => client.fetchQuery({ queryKey: queryKeys.gameSystems, queryFn: () => listGameSystems() }).catch(() => undefined));
  expect(await screen.findByRole('alert')).toHaveTextContent('Game systems added to this server could not be loaded');
  listGameSystems.mockResolvedValue([...BUILT_IN_ROWS, exampleRow()]);
  fireEvent.click(screen.getByRole('button', { name: /^Try again/ }));
  expect(await screen.findByRole('option', { name: 'Brine & Bellows' })).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
