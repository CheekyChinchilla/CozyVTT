/**
 * The template gallery with an installed package: it filters by the package
 * as by any listed system, names it on its templates' cards, and Use makes
 * a character on it from the template's sheet.
 */
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { CharacterTemplateSummary } from '@/types';
import { clearInstalledSystems, holdListedSystems } from '@/game-systems/installedSystems';
import { BUILT_IN_ROWS, EXAMPLE_ID, exampleRow } from '@/test/examplePackage';
import CharacterTemplatesPage from '../CharacterTemplatesPage';

const summary = (id: string, name: string, gameSystem: string | null) => ({
  id, name, description: null, gameSystem, tokenImageUrl: null, createdById: 'u1',
  createdBy: { id: 'u1', displayName: 'Ada' },
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
} as unknown as CharacterTemplateSummary);

const harbourHand = summary('t-pkg', 'Harbour hand', EXAMPLE_ID);
const fighter = summary('t-5e', 'Fighter', 'FIFTH_EDITION');

const listCharacterTemplates = vi.fn();
const getCharacterTemplate = vi.fn();
const createCharacter = vi.fn();

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', platformRole: 'USER' } }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/services/api', () => {
  const api = {
    listCharacterTemplates: (params: unknown) => listCharacterTemplates(params),
    getCharacterTemplate: (id: string) => getCharacterTemplate(id),
    createCharacter: (body: unknown) => createCharacter(body),
  };
  return { default: api, api };
});

beforeEach(() => {
  holdListedSystems([...BUILT_IN_ROWS, exampleRow()]);
  listCharacterTemplates.mockReset().mockImplementation((params: { gameSystem?: string }) =>
    Promise.resolve({ templates: params.gameSystem === EXAMPLE_ID ? [harbourHand] : [fighter, harbourHand] })
  );
  getCharacterTemplate.mockReset().mockResolvedValue({ ...harbourHand, data: { name: 'Harbour hand', grit: 40 } });
  createCharacter.mockReset().mockResolvedValue({ character: { id: 'char-9', name: 'Harbour hand', data: {} } });
});
afterEach(() => clearInstalledSystems());

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/templates']}>
        <Routes>
          <Route path="/templates" element={<CharacterTemplatesPage />} />
          <Route path="/characters/:id/edit" element={<p>Editor</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

it('filters by an installed package, listed after the built-in systems', async () => {
  renderPage();
  const filter = screen.getByLabelText('Filter by game system');
  const options = [...filter.querySelectorAll('option')].map((option) => [option.value, option.textContent]);
  expect(options).toEqual([
    ['', 'All game systems'],
    ['FIFTH_EDITION', '5E (SRD 5.1)'],
    ['FANTASY_D20', 'Fantasy d20 (ORC)'],
    ['HORROR_D100', 'Horror d100'],
    [EXAMPLE_ID, 'Brine & Bellows'],
    ['flexible', 'Flexible (No System)'],
  ]);

  await screen.findByRole('heading', { name: 'Fighter' });
  await userEvent.selectOptions(filter, EXAMPLE_ID);
  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Fighter' })).toBeNull());
  expect(listCharacterTemplates).toHaveBeenLastCalledWith(expect.objectContaining({ gameSystem: EXAMPLE_ID }));
  expect(screen.getByRole('heading', { name: 'Harbour hand' }).nextElementSibling?.textContent).toBe('B&B · Ada');
});

it('makes a character on the package from a template of it', async () => {
  listCharacterTemplates.mockResolvedValue({ templates: [harbourHand] });
  renderPage();
  await userEvent.click(await screen.findByRole('button', { name: /^Use$/ }));
  await screen.findByText('Editor');
  expect(getCharacterTemplate).toHaveBeenCalledWith('t-pkg');
  expect(createCharacter).toHaveBeenCalledWith(expect.objectContaining({ name: 'Harbour hand', gameSystem: EXAMPLE_ID, data: { name: 'Harbour hand', grit: 40 } }));
});
