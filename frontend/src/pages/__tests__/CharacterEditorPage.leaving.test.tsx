/**
 * Leaving the editor on a sheet's own page.
 *
 * Cancel dropped what was changed without asking, where the editor window
 * asks, and the browser's Back left the page with it. Afterwards the heading
 * still said the character was being edited, and the keyboard was on nothing.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AppRouter from '@/AppRouter';
import CharacterEditorPage from '../CharacterEditorPage';
import type { Character } from '@/types';
import { fantasyD20Character } from '@/components/character-sheets/fantasy-d20/__tests__/fantasyD20Fixture';
import { fifthEditionCharacter } from '@/components/character-sheets/fifth-edition/__tests__/fifthEditionFixture';
import { horrorD100Character } from '@/components/character-sheets/horror-d100/__tests__/sheetFixture';

const auth = { user: { id: 'user-1', platformRole: 'USER' } };

vi.mock('@/hooks/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/queries')>()),
  useServerConfigQuery: () => ({ data: undefined }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/components/character/NewCharacterTemplateModal', () => ({ default: () => null }));
vi.mock('@/services/character.service', () => ({
  default: { getCharacter: vi.fn(), updateCharacter: vi.fn(), exportCharacterJSON: vi.fn() },
}));

import characterService from '@/services/character.service';

const getCharacter = characterService.getCharacter as ReturnType<typeof vi.fn>;
const updateCharacter = characterService.updateCharacter as ReturnType<typeof vi.fn>;

const own = (character: Character): Character => ({ ...character, id: 'char-1', userId: 'user-1', campaignId: null, name: 'Maren' });
const flexible = () => ({ ...fantasyD20Character(), gameSystem: null, data: { sections: [] } }) as Character;

/** The page at its address, come to from the Characters page; answers once its editor is open. */
async function openPage(character: Character) {
  getCharacter.mockResolvedValue(own(character));
  window.history.pushState({}, '', '/characters');
  window.history.pushState({}, '', '/characters/char-1/edit');
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AppRouter>
        <Routes>
          <Route path="/characters/:id/edit" element={<CharacterEditorPage />} />
          <Route path="/characters" element={<p>Character list</p>} />
        </Routes>
      </AppRouter>
    </QueryClientProvider>
  );
  await screen.findByRole('button', { name: 'Cancel' });
}

/** The browser's Back, and the moment it takes to land. */
async function pressBack() {
  act(() => { window.history.back(); });
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
}

const colour = (name: string) => () => {
  fireEvent.click(screen.getByTitle('Change theme color'));
  fireEvent.click(screen.getByRole('button', { name }));
};
const change = { fifthEdition: colour('Royal Blue'), fantasyD20: colour('Golden'), horrorD100: colour('Noir Shadow') };
const question = () => screen.queryByRole('dialog', { name: 'Discard Changes?' });

// The sheets load on demand. Loaded here first, the first test does not wait on the import.
beforeAll(async () => {
  await import('@/components/character-sheets/fantasy-d20/FantasyD20CharacterSheet');
  await import('@/components/character-sheets/fifth-edition/FifthEditionCharacterSheet');
  await import('@/components/character-sheets/horror-d100/HorrorD100CharacterSheet');
}, 30_000);

beforeEach(() => {
  getCharacter.mockReset();
  updateCharacter.mockReset();
});
// What the page held on the history comes off after it goes.
afterEach(async () => {
  cleanup();
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
});

describe.each([
  { system: '5E', character: fifthEditionCharacter, changed: change.fifthEdition },
  { system: 'Fantasy d20', character: fantasyD20Character, changed: change.fantasyD20 },
  { system: 'Horror d100', character: horrorD100Character, changed: change.horrorD100 },
  {
    system: 'Flexible', character: flexible,
    changed: () => {
      fireEvent.click(screen.getByRole('button', { name: /Add Section/ }));
      fireEvent.click(screen.getByRole('button', { name: /Attributes/ }));
    },
  },
])('Cancel on the page of a $system sheet', ({ character, changed }) => {
  it('asks when something was changed, and keeps it for Keep Editing', async () => {
    await openPage(character());
    changed();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(question()).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Keep Editing' }));
    await waitFor(() => expect(question()).toBeNull());
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Maren$/);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit' })).toHaveFocus());
  });

  it('goes back to the sheet at once when nothing was, with the keyboard on Edit', async () => {
    await openPage(character());
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Editing: Maren');

    screen.getByRole('button', { name: 'Cancel' }).focus();
    await userEvent.keyboard('{Enter}');

    expect(question()).toBeNull();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Maren$/);
    expect(screen.getByRole('button', { name: 'Edit' })).toHaveFocus();

    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Editing: Maren');
  });
});

describe('after a save', () => {
  it('names the character and leaves the keyboard on Edit', async () => {
    updateCharacter.mockResolvedValue(own(fantasyD20Character()));
    await openPage(fantasyD20Character());
    screen.getByRole('button', { name: 'Save' }).focus();
    await userEvent.keyboard('{Enter}');

    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit' })).toHaveFocus());
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(/^Maren$/);
  });
});

describe('leaving the page', () => {
  it('asks on the browser Back while something is unsaved, stays on Stay and goes on Leave', async () => {
    await openPage(fantasyD20Character());
    change.fantasyD20();

    await pressBack();
    expect(screen.getByRole('dialog', { name: 'Unsaved Changes' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Stay' }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await pressBack();
    fireEvent.click(screen.getByRole('button', { name: 'Leave' }));
    expect(await screen.findByText('Character list')).toBeInTheDocument();
  });

  it('goes at once on Back when nothing is unsaved', async () => {
    await openPage(fantasyD20Character());
    await pressBack();
    expect(screen.getByText('Character list')).toBeInTheDocument();
  });

  it('asks on the arrow in the header', async () => {
    await openPage(fantasyD20Character());
    change.fantasyD20();
    fireEvent.click(screen.getByRole('button', { name: 'Back to characters' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Leave' }));
    expect(await screen.findByText('Character list')).toBeInTheDocument();
  });
});
