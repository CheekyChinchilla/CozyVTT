/**
 * Saving a template's sheet from Edit Template.
 *
 * The template editor caught every failed sheet save itself, so the sheet took
 * the save as done, went back to its read-only view and lost every edit, with
 * only an error toast to show for it. Closing the dialog, or pressing Save
 * Details, which closed it too, dropped unsaved sheet edits without asking.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CharacterTemplateEditorModal from '../CharacterTemplateEditorModal';
import CharacterTemplatesPage from '@/pages/CharacterTemplatesPage';
import { FANTASY_D20_BLANK_SHEET } from '@/components/character-sheets/fantasy-d20/__tests__/fantasyD20Fixture';
import { FIFTH_EDITION_SHEET } from '@/components/character-sheets/fifth-edition/__tests__/fifthEditionFixture';
import type { CharacterTemplate } from '@/types';

const showToast = vi.fn();
const updateCharacterTemplate = vi.fn();
const listCharacterTemplates = vi.fn();
const getCharacterTemplate = vi.fn();

vi.mock('@/hooks/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries')>()),
  useServerConfigQuery: () => ({ data: undefined }),
}));
vi.mock('@/contexts/ToastContext', () => ({
  useToast: () => ({ showToast }),
}));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-1', platformRole: 'USER' } }),
}));
vi.mock('@/services/api', () => {
  const api = {
    updateCharacterTemplate: (id: string, body: unknown) => updateCharacterTemplate(id, body),
    listCharacterTemplates: (params: unknown) => listCharacterTemplates(params),
    getCharacterTemplate: (id: string) => getCharacterTemplate(id),
  };
  return { default: api, api };
});

function template(gameSystem: 'FANTASY_D20' | 'FIFTH_EDITION'): CharacterTemplate {
  return {
    id: 'tpl-1',
    name: 'Level 1 Fighter',
    description: null,
    gameSystem,
    data: JSON.parse(JSON.stringify(gameSystem === 'FIFTH_EDITION' ? FIFTH_EDITION_SHEET : FANTASY_D20_BLANK_SHEET)),
    tokenImageUrl: null,
    createdById: 'user-1',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  } as unknown as CharacterTemplate;
}

const refused = {
  response: { status: 400, data: { error: 'Validation Error', message: 'Character data does not match game system schema' } },
};

// The sheets load on demand. Loaded here first, the first test does not wait
// on the import, which on a busy machine outlasted the default wait.
beforeAll(async () => {
  await import('@/components/character-sheets/fantasy-d20/FantasyD20CharacterSheet');
  await import('@/components/character-sheets/fifth-edition/FifthEditionCharacterSheet');
}, 30_000);

beforeEach(() => {
  showToast.mockReset();
  updateCharacterTemplate.mockReset();
  getCharacterTemplate.mockReset();
});

const stale = {
  response: { status: 409, data: { error: 'Conflict', code: 'TEMPLATE_CHANGED', message: 'This template was changed after you loaded it.' } },
};

/** The template as someone else saved it meanwhile. */
function latestTemplate(overrides: Record<string, unknown> = {}, details: Partial<CharacterTemplate> = {}): CharacterTemplate {
  const latest = template('FANTASY_D20');
  Object.assign(latest.data as Record<string, unknown>, overrides);
  return { ...latest, ...details, updatedAt: '2026-01-01T00:00:05.000Z' };
}

describe('Edit Template', () => {
  it('keeps the sheet editor and its edits when the save is refused', async () => {
    updateCharacterTemplate.mockRejectedValue(refused);
    render(<CharacterTemplateEditorModal template={template('FANTASY_D20')} onClose={vi.fn()} onSaved={vi.fn()} />);

    fireEvent.change(await screen.findByPlaceholderText('Deity'), { target: { value: 'The Quiet Forge' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.stringMatching(/schema/), 'error'));

    expect(screen.getByPlaceholderText('Deity')).toHaveValue('The Quiet Forge');
  });

  it('shows the saved sheet once the save has gone through', async () => {
    const saved = template('FANTASY_D20');
    (saved.data as Record<string, unknown>).deity = 'The Quiet Forge';
    updateCharacterTemplate.mockResolvedValue(saved);
    const onSaved = vi.fn();
    render(<CharacterTemplateEditorModal template={template('FANTASY_D20')} onClose={vi.fn()} onSaved={onSaved} />);

    fireEvent.change(await screen.findByPlaceholderText('Deity'), { target: { value: 'The Quiet Forge' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(screen.queryByPlaceholderText('Deity')).toBeNull());
    expect(screen.getByText(/The Quiet Forge/)).toBeInTheDocument();
    expect(onSaved).toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith('Template sheet saved', 'success');
  });

  it('asks before closing over unsaved sheet edits', async () => {
    const onClose = vi.fn();
    render(<CharacterTemplateEditorModal template={template('FANTASY_D20')} onClose={onClose} onSaved={vi.fn()} />);

    fireEvent.change(await screen.findByPlaceholderText('Deity'), { target: { value: 'The Quiet Forge' } });
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));

    expect(await screen.findByText('Discard Changes?')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('asks before the sheet\'s own Cancel drops its edits, and stays open', async () => {
    const onClose = vi.fn();
    render(<CharacterTemplateEditorModal template={template('FANTASY_D20')} onClose={onClose} onSaved={vi.fn()} />);

    fireEvent.change(await screen.findByPlaceholderText('Deity'), { target: { value: 'The Quiet Forge' } });
    screen.getByRole('button', { name: 'Cancel' }).focus();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Discard' }));

    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit' })).toHaveFocus());
    expect(screen.queryByText(/The Quiet Forge/)).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('asks before closing over a name or description not saved yet', async () => {
    const onClose = vi.fn();
    render(<CharacterTemplateEditorModal template={template('FANTASY_D20')} onClose={onClose} onSaved={vi.fn()} />);
    const typed = async (label: RegExp, value: string) => {
      fireEvent.change(await screen.findByLabelText(label), { target: { value } });
      fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }));
    };

    await typed(/Template name/, 'Level 1 Knight');
    fireEvent.click(await screen.findByRole('button', { name: 'Keep Editing' }));
    await waitFor(() => expect(screen.queryByText('Discard Changes?')).toBeNull());
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/Template name/), { target: { value: 'Level 1 Fighter' } });
    await typed(/Description/, 'Holds the line');
    expect(await screen.findByRole('dialog', { name: 'Discard Changes?' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('stays open with unsaved sheet edits after Save Details', async () => {
    updateCharacterTemplate.mockResolvedValue(template('FANTASY_D20'));
    // The list carries no sheets; Edit fetches the template with its own.
    const { data: _sheet, ...summary } = template('FANTASY_D20');
    listCharacterTemplates.mockResolvedValue({ templates: [summary] });
    getCharacterTemplate.mockResolvedValue(template('FANTASY_D20'));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <CharacterTemplatesPage />
        </MemoryRouter>
      </QueryClientProvider>
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Edit Level 1 Fighter' }));
    fireEvent.change(await screen.findByPlaceholderText('Deity'), { target: { value: 'The Quiet Forge' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Details' }));

    await waitFor(() => expect(updateCharacterTemplate).toHaveBeenCalled());
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Template updated', 'success'));
    expect(screen.getByRole('dialog', { name: 'Edit Template' })).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Deity')).toHaveValue('The Quiet Forge');
  });

  it('closes after Save Details when the sheet has nothing unsaved', async () => {
    updateCharacterTemplate.mockResolvedValue(template('FANTASY_D20'));
    const onClose = vi.fn();
    render(<CharacterTemplateEditorModal template={template('FANTASY_D20')} onClose={onClose} onSaved={vi.fn()} />);

    await screen.findByPlaceholderText('Deity');
    fireEvent.click(screen.getByRole('button', { name: 'Save Details' }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('sends the version it opened with each save', async () => {
    updateCharacterTemplate.mockResolvedValue({ ...template('FANTASY_D20'), updatedAt: '2026-01-01T00:00:01.000Z' });
    render(<CharacterTemplateEditorModal template={template('FANTASY_D20')} onClose={vi.fn()} onSaved={vi.fn()} />);

    fireEvent.change(await screen.findByPlaceholderText('Deity'), { target: { value: 'The Quiet Forge' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updateCharacterTemplate).toHaveBeenCalledTimes(1));
    expect(updateCharacterTemplate.mock.calls[0][1]).toMatchObject({ updatedAt: '2026-01-01T00:00:00.000Z' });

    fireEvent.click(screen.getByRole('button', { name: 'Save Details' }));
    await waitFor(() => expect(updateCharacterTemplate).toHaveBeenCalledTimes(2));
    expect(updateCharacterTemplate.mock.calls[1][1]).toMatchObject({ updatedAt: '2026-01-01T00:00:01.000Z' });
  });

  it('carries sheet edits onto a version someone else saved meanwhile, and saves them when told to', async () => {
    updateCharacterTemplate.mockRejectedValueOnce(stale);
    getCharacterTemplate.mockResolvedValue(latestTemplate({ age: '40' }));
    render(<CharacterTemplateEditorModal template={template('FANTASY_D20')} onClose={vi.fn()} onSaved={vi.fn()} />);

    fireEvent.change(await screen.findByPlaceholderText('Deity'), { target: { value: 'The Quiet Forge' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    const dialog = await screen.findByRole('dialog', { name: 'This template has changed' });
    expect(within(dialog).getByText(/The Quiet Forge/)).toBeInTheDocument();
    expect(updateCharacterTemplate).toHaveBeenCalledTimes(1);
    expect(showToast).not.toHaveBeenCalledWith(expect.anything(), 'error');

    updateCharacterTemplate.mockResolvedValueOnce(latestTemplate({ age: '40', deity: 'The Quiet Forge' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save my changes' }));

    await waitFor(() => expect(updateCharacterTemplate).toHaveBeenCalledTimes(2));
    const second = updateCharacterTemplate.mock.calls[1][1] as { updatedAt: string; data: Record<string, unknown> };
    expect(second.updatedAt).toBe('2026-01-01T00:00:05.000Z');
    expect(second.data).toMatchObject({ deity: 'The Quiet Forge', age: '40' });
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Template sheet saved', 'success'));
  });

  it('saves the details over a version whose name and description nobody changed', async () => {
    updateCharacterTemplate.mockRejectedValueOnce(stale);
    getCharacterTemplate.mockResolvedValue(latestTemplate({ age: '40' }));
    updateCharacterTemplate.mockResolvedValueOnce(latestTemplate({ age: '40' }, { name: 'Veteran Fighter' }));
    render(<CharacterTemplateEditorModal template={template('FANTASY_D20')} onClose={vi.fn()} onSaved={vi.fn()} />);

    await screen.findByPlaceholderText('Deity');
    fireEvent.change(screen.getByLabelText(/Template name/), { target: { value: 'Veteran Fighter' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Details' }));

    await waitFor(() => expect(updateCharacterTemplate).toHaveBeenCalledTimes(2));
    expect(updateCharacterTemplate.mock.calls[1][1]).toEqual({
      name: 'Veteran Fighter',
      description: null,
      updatedAt: '2026-01-01T00:00:05.000Z',
    });
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Template updated', 'success'));
  });

  it('says so when someone else renamed the template meanwhile, and saves on the next press', async () => {
    updateCharacterTemplate.mockRejectedValueOnce(stale);
    getCharacterTemplate.mockResolvedValue(latestTemplate({}, { name: 'Champion' }));
    render(<CharacterTemplateEditorModal template={template('FANTASY_D20')} onClose={vi.fn()} onSaved={vi.fn()} />);

    await screen.findByPlaceholderText('Deity');
    fireEvent.change(screen.getByLabelText(/Template name/), { target: { value: 'Veteran Fighter' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Details' }));

    expect(await screen.findByText(/now named "Champion"/)).toBeInTheDocument();
    expect(updateCharacterTemplate).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(/Template name/)).toHaveValue('Veteran Fighter');

    // Still refused from the version it opened with, it now goes ahead over
    // the newest one, whose name the user has been shown.
    updateCharacterTemplate.mockRejectedValueOnce(stale);
    updateCharacterTemplate.mockResolvedValueOnce(latestTemplate({}, { name: 'Veteran Fighter' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save Details' }));
    await waitFor(() => expect(updateCharacterTemplate).toHaveBeenCalledTimes(3));
    expect(updateCharacterTemplate.mock.calls[2][1]).toMatchObject({ name: 'Veteran Fighter', updatedAt: '2026-01-01T00:00:05.000Z' });
    await waitFor(() => expect(showToast).toHaveBeenCalledWith('Template updated', 'success'));
  });
});
