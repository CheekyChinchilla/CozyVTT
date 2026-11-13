/**
 * How the Character Templates page names game systems: the list it filters
 * by, and the line on each template's card.
 */
import { it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CharacterTemplatesPage from '../CharacterTemplatesPage';
import type { CharacterTemplateSummary } from '@/types';

const summary = (id: string, name: string, gameSystem: string | null) => ({
  id, name, description: null, gameSystem, tokenImageUrl: null, createdById: 'u1',
  createdBy: { id: 'u1', displayName: 'Ada' },
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
} as unknown as CharacterTemplateSummary);

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', platformRole: 'USER' } }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/services/api', () => {
  const api = {
    listCharacterTemplates: () => Promise.resolve({
      templates: [
        summary('t1', 'Fighter', 'FIFTH_EDITION'),
        summary('t2', 'Champion', 'FANTASY_D20'),
        summary('t3', 'Detective', 'HORROR_D100'),
        summary('t4', 'Anyone', null),
        summary('t5', 'Old Ranger', 'SOMETHING_ELSE'),
      ],
    }),
  };
  return { default: api, api };
});

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/templates']}>
        <CharacterTemplatesPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

it('filters by every system in order, between all of them and Flexible', () => {
  renderPage();
  const options = [...screen.getByLabelText('Filter by game system').querySelectorAll('option')].map((option) => [option.value, option.textContent]);
  expect(options).toEqual([
    ['', 'All game systems'],
    ['FIFTH_EDITION', '5E (SRD 5.1)'],
    ['FANTASY_D20', 'Fantasy d20 (ORC)'],
    ['HORROR_D100', 'Horror d100'],
    ['flexible', 'Flexible (No System)'],
  ]);
});

it.each([
  ['Fighter', '5E · Ada'],
  ['Champion', 'ORC d20 · Ada'],
  ['Detective', 'd100 · Ada'],
  ['Anyone', 'Flexible · Ada'],
  ['Old Ranger', 'Unsupported system · Ada'],
])('names the system of %s on its card: %s', async (name, line) => {
  renderPage();
  const heading = await screen.findByRole('heading', { name });
  expect(heading.nextElementSibling).toHaveTextContent(line, { normalizeWhitespace: true });
  expect(heading.nextElementSibling?.textContent).toBe(line);
});
