/**
 * The game systems New Character Template offers: those CozyVTT ships, then
 * each enabled package, and the package of a sheet saved as a template.
 */
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { BUILT_IN_ROWS, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import NewCharacterTemplateModal from '../NewCharacterTemplateModal';

const showToast = vi.fn();
const createCharacterTemplate = vi.fn();
const getStarterSheet = vi.fn();
const listGameSystems = vi.fn();

vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast }) }));
vi.mock('@/services/api', () => {
  const api = {
    createCharacterTemplate: (body: unknown) => createCharacterTemplate(body),
    getStarterSheet: (system: string, name: string) => getStarterSheet(system, name),
    listGameSystems: () => listGameSystems(),
  };
  return { default: api, api };
});

let client: QueryClient;
beforeEach(() => {
  showToast.mockReset();
  createCharacterTemplate.mockReset().mockResolvedValue({ id: 'tpl-1' });
  getStarterSheet.mockReset().mockResolvedValue({ name: 'Blank sheet', description: '', gameSystem: EXAMPLE_ID, data: { name: '' } });
  listGameSystems.mockReset().mockResolvedValue(BUILT_IN_ROWS);
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  holdListedSystems([...BUILT_IN_ROWS, exampleRow()]);
});
afterEach(() => clearInstalledSystems());

const open = (initial?: Parameters<typeof NewCharacterTemplateModal>[0]['initial']) => render(
  <QueryClientProvider client={client}>
    <NewCharacterTemplateModal onClose={vi.fn()} onCreated={vi.fn()} initial={initial} />
  </QueryClientProvider>
);

it('offers each enabled package after the built-in systems, and no disabled one', () => {
  holdDefinition('tide-and-tallow', 'b'.repeat(64), { ...examplePackage(), id: 'tide-and-tallow', name: 'Tide and Tallow' });
  open();
  const options = [...screen.getByLabelText(/Game system/).querySelectorAll('option')].map((option) => [option.value, option.textContent]);
  expect(options).toEqual([
    ['', 'Flexible (No System)'],
    ['FIFTH_EDITION', '5E (SRD 5.1)'],
    ['FANTASY_D20', 'Fantasy d20 (ORC)'],
    ['HORROR_D100', 'Horror d100'],
    [EXAMPLE_ID, 'Brine & Bellows'],
  ]);
});

it('publishes a template on a package from its blank sheet', async () => {
  open();
  fireEvent.change(screen.getByLabelText(/Template name/), { target: { value: 'Harbour hand' } });
  fireEvent.change(screen.getByLabelText(/Game system/), { target: { value: EXAMPLE_ID } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish Template' }));
  await waitFor(() => expect(createCharacterTemplate).toHaveBeenCalled());
  expect(getStarterSheet).toHaveBeenCalledWith(EXAMPLE_ID, 'blank');
  expect(createCharacterTemplate.mock.calls[0][0]).toMatchObject({ name: 'Harbour hand', gameSystem: EXAMPLE_ID, data: { name: '' } });
});

// The server takes a new template only on a system offered for one, so a
// sheet of a disabled package is not offered to be saved as one.
it('names the package of a sheet saved as a template, says it is not offered for templates, and publishes nothing', () => {
  holdListedSystems(BUILT_IN_ROWS);
  holdDefinition(EXAMPLE_ID, 'a'.repeat(64), examplePackage());
  open({ name: 'Wren Tallow', gameSystem: EXAMPLE_ID, data: { name: 'Wren Tallow' } });
  expect(screen.getByLabelText(/Game system/)).toHaveDisplayValue('Brine & Bellows');
  expect(screen.getByLabelText(/Game system/)).toBeDisabled();
  expect(screen.getByText(/not offered for new templates on this server/)).toBeInTheDocument();
  const publish = screen.getByRole('button', { name: 'Publish Template' });
  expect(publish).toBeDisabled();
  fireEvent.click(publish);
  expect(createCharacterTemplate).not.toHaveBeenCalled();
});

it('saves a sheet of an enabled package as a template', async () => {
  open({ name: 'Wren Tallow', gameSystem: EXAMPLE_ID, data: { name: 'Wren Tallow' } });
  expect(screen.queryByText(/not offered for new templates/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Publish Template' }));
  await waitFor(() => expect(createCharacterTemplate).toHaveBeenCalledWith(expect.objectContaining({ gameSystem: EXAMPLE_ID, data: { name: 'Wren Tallow' } })));
});

it('sends no values no longer on the sheet with a package sheet saved as a template', async () => {
  open({ name: 'Wren Tallow', gameSystem: EXAMPLE_ID, data: { name: 'Wren Tallow', retired: { motto: { label: 'Motto', value: 'Read the water first.', version: '1.0.0', retiredAt: '2026-11-29T12:00:00.000Z', type: 'text' } } } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish Template' }));
  await waitFor(() => expect(createCharacterTemplate).toHaveBeenCalledWith(expect.objectContaining({ gameSystem: EXAMPLE_ID, data: { name: 'Wren Tallow' } })));
});

// An administrator disabled the package while the window was open.
it('shows the server\'s refusal, fetches the list again and drops a package it no longer offers', async () => {
  createCharacterTemplate.mockRejectedValue({ response: { status: 400, data: { error: 'Validation Error', message: 'CozyVTT does not support that game system.' } } });
  open();
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  fireEvent.change(screen.getByLabelText(/Template name/), { target: { value: 'Harbour hand' } });
  const systemBox = screen.getByLabelText(/Game system/);
  fireEvent.change(systemBox, { target: { value: EXAMPLE_ID } });
  fireEvent.click(screen.getByRole('button', { name: 'Publish Template' }));

  expect(await screen.findByText('CozyVTT does not support that game system.')).toBeInTheDocument();
  await waitFor(() => expect(systemBox).toHaveValue(''));
  expect(listGameSystems).toHaveBeenCalled();
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['gameSystemDefinition', EXAMPLE_ID] });
  expect([...systemBox.querySelectorAll('option')].map((option) => option.value)).not.toContain(EXAMPLE_ID);
});
