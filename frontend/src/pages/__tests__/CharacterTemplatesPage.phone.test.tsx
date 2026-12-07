/**
 * On a phone 360 px wide the header's Dashboard button, the heading and the
 * Import and New Template buttons shared one row that could not wrap, about
 * as wide as the screen. The row wraps now, so the buttons drop below the
 * heading where they do not fit beside it.
 */
import { it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CharacterTemplatesPage from '../CharacterTemplatesPage';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', platformRole: 'USER' } }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/services/api', () => {
  const api = { listCharacterTemplates: () => new Promise<never>(() => {}) };
  return { default: api, api };
});

it('wraps the header, so its buttons never widen the page', () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={['/templates']}>
        <CharacterTemplatesPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const buttons = screen.getByRole('button', { name: 'New Template' }).parentElement as HTMLElement;
  const row = buttons.parentElement as HTMLElement;
  expect(row.className.split(/\s+/)).toEqual(expect.arrayContaining(['flex-wrap', 'justify-between']));
  expect(row).toContainElement(screen.getByRole('heading', { name: 'Character Templates' }));
});
