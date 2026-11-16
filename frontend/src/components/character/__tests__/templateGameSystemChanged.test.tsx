/**
 * Publishing a template on an installed package that an administrator
 * updated while it was being saved: the server saves nothing and says so,
 * the window shows its message as sent and the systems are fetched again.
 */
import { it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearInstalledSystems, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_ID, exampleRow } from '@/test/examplePackage';
import NewCharacterTemplateModal from '../NewCharacterTemplateModal';

const MESSAGE = 'This game system was updated while your change was being saved. Nothing was saved. Try again.';
const createCharacterTemplate = vi.fn();

vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/services/api', () => {
  const api = { createCharacterTemplate: (body: unknown) => createCharacterTemplate(body) };
  return { default: api, api };
});

afterEach(() => clearInstalledSystems());

it('shows the server\'s message as sent and fetches the systems again when the package was updated meanwhile', async () => {
  createCharacterTemplate.mockRejectedValue({ response: { status: 409, data: { error: 'Conflict', code: 'GAME_SYSTEM_CHANGED', message: MESSAGE } } });
  holdListedSystems([exampleRow()]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <NewCharacterTemplateModal onClose={vi.fn()} onCreated={vi.fn()} initial={{ name: 'Wren Tallow', gameSystem: EXAMPLE_ID, data: { name: 'Wren Tallow' } }} />
    </QueryClientProvider>
  );
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  const fetchQuery = vi.spyOn(client, 'fetchQuery');
  fireEvent.click(screen.getByRole('button', { name: 'Publish Template' }));

  expect(await screen.findByText(MESSAGE)).toBeInTheDocument();
  expect(fetchQuery).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['gameSystems'] }));
  // Only the package's own definition is fetched again.
  expect(invalidate).toHaveBeenCalledWith({ queryKey: ['gameSystemDefinition', EXAMPLE_ID] });
  expect(invalidate).not.toHaveBeenCalledWith({ queryKey: ['gameSystemDefinition'] });
});
