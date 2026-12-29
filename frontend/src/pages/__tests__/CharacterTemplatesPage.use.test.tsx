/**
 * A character made from a template is on the Characters page straight away.
 *
 * Using a template created the character and opened it in the editor, but the
 * Characters page's list was left as it was, so going back there could show a
 * library without the new character until the list happened to be fetched
 * again.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { watchRowDraws } from '@/test/rowDraws';
import CharacterTemplatesPage from '../CharacterTemplatesPage';
import { queryKeys } from '@/hooks/queries';
import type { Character, CharacterTemplate, CharacterTemplateSummary } from '@/types';

/** What the list sends: every field but the sheet. */
const summary = {
  id: 'tpl-1',
  name: 'Level 1 Fighter',
  description: null,
  gameSystem: 'FIFTH_EDITION',
  tokenImageUrl: null,
  createdById: 'someone',
  createdBy: { id: 'someone', displayName: 'Someone' },
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
} as unknown as CharacterTemplateSummary;
const template = { ...summary, data: { characterName: 'Level 1 Fighter' } } as unknown as CharacterTemplate;

const existing = { id: 'char-1', name: 'Older character' } as unknown as Character;
const created = { id: 'char-2', name: 'Level 1 Fighter', data: template.data } as unknown as Character;

const listCharacterTemplates = vi.fn();
const createCharacter = vi.fn();
const getCharacterTemplate = vi.fn();

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', platformRole: 'USER' } }),
}));
const showToast = vi.fn();
vi.mock('@/contexts/ToastContext', () => ({
  useToast: () => ({ showToast }),
}));
vi.mock('@/services/api', () => {
  const api = {
    listCharacterTemplates: () => listCharacterTemplates(),
    getCharacterTemplate: (id: string) => getCharacterTemplate(id),
    createCharacter: (body: unknown) => createCharacter(body),
  };
  return { default: api, api };
});

beforeEach(() => {
  showToast.mockReset();
  listCharacterTemplates.mockReset().mockResolvedValue({ templates: [summary] });
  createCharacter.mockReset().mockResolvedValue({ character: created });
  getCharacterTemplate.mockReset().mockResolvedValue(template);
});

function renderPage(client: QueryClient) {
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/templates']}>
        <Routes>
          <Route path="/templates" element={<CharacterTemplatesPage />} />
          <Route path="/characters/:id/edit" element={<p>Editor</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('using a template', () => {
  it('adds the new character to the Characters page list', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData<Character[]>(queryKeys.characters, [existing]);
    renderPage(client);

    await userEvent.click(await screen.findByRole('button', { name: /^Use / }));
    await screen.findByText('Editor');

    await waitFor(() =>
      expect(client.getQueryData<Character[]>(queryKeys.characters)?.map((c) => c.id)).toEqual(['char-2', 'char-1'])
    );
  });

  // The list carries no sheets, so the template is fetched before it is copied.
  it('makes the character from the sheet fetched by id', async () => {
    renderPage(new QueryClient({ defaultOptions: { queries: { retry: false } } }));

    await userEvent.click(await screen.findByRole('button', { name: /^Use / }));
    await screen.findByText('Editor');

    expect(getCharacterTemplate).toHaveBeenCalledWith('tpl-1');
    expect(createCharacter).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Level 1 Fighter', data: { characterName: 'Level 1 Fighter' } })
    );
  });

  // A template an older version stored carries the record of its own
  // conversion; those are the template's old values, not the new character's.
  it('leaves a Horror d100 template\'s conversion record out of the character', async () => {
    const record = { from: 1, at: '2026-11-12T08:00:00.000Z', characteristics: { STR: 60 }, skills: [], kept: [] };
    getCharacterTemplate.mockResolvedValue({
      ...summary,
      gameSystem: 'HORROR_D100',
      data: { characterName: 'Old template', converted: record },
    });
    renderPage(new QueryClient({ defaultOptions: { queries: { retry: false } } }));

    await userEvent.click(await screen.findByRole('button', { name: /^Use / }));
    await screen.findByText('Editor');

    expect(createCharacter).toHaveBeenCalledWith(expect.objectContaining({ data: { characterName: 'Old template' } }));
  });

  it('copies a key named converted from a template of another system', async () => {
    getCharacterTemplate.mockResolvedValue({ ...summary, gameSystem: null, data: { converted: 'kept' } });
    renderPage(new QueryClient({ defaultOptions: { queries: { retry: false } } }));

    await userEvent.click(await screen.findByRole('button', { name: /^Use / }));
    await screen.findByText('Editor');

    expect(createCharacter).toHaveBeenCalledWith(expect.objectContaining({ data: { converted: 'kept' } }));
  });
});

// An administrator updated the template's package while the character was
// being made from it: nothing was saved, and the server says so.
describe('using a template whose game system was updated meanwhile', () => {
  it('shows the server\'s message as sent and fetches the systems again', async () => {
    const message = 'This game system was updated while your change was being saved. Nothing was saved. Try again.';
    createCharacter.mockRejectedValue({ response: { status: 409, data: { error: 'Conflict', code: 'GAME_SYSTEM_CHANGED', message } } });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const fetchQuery = vi.spyOn(client, 'fetchQuery');
    renderPage(client);

    await userEvent.click(await screen.findByRole('button', { name: /^Use / }));

    await waitFor(() => expect(showToast).toHaveBeenCalledWith(message, 'error'));
    expect(fetchQuery).toHaveBeenCalledWith(expect.objectContaining({ queryKey: ['gameSystems'] }));
    expect(invalidate).not.toHaveBeenCalled();
    expect(screen.queryByText('Editor')).toBeNull();
  });
});

describe('a list of templates that does not load', () => {
  it('is read out', async () => {
    listCharacterTemplates.mockRejectedValue(new Error('offline'));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={['/templates']}>
          <CharacterTemplatesPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load templates');
  });
});

it('draws no template again as a dialog opens over the list', async () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ ...summary, id: `tpl-${i}`, name: `Fighter ${i}`, createdById: 'u1' }));
  const drawn = watchRowDraws(many, 'description');
  listCharacterTemplates.mockResolvedValue({ templates: many });
  renderPage(new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  await screen.findByText('Fighter 39');
  expect(drawn()).toBe(40);

  fireEvent.click(screen.getByRole('button', { name: 'Delete Fighter 7' }));
  expect(await screen.findByRole('dialog')).toHaveTextContent('Fighter 7');
  expect(drawn()).toBe(0);
});
