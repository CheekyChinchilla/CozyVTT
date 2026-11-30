/**
 * The roll picker of a character on an installed game system whose
 * definition the page does not hold yet: it says the game system is
 * loading while the definition is fetched, lists the rolls once it comes,
 * and, when the fetch fails, says so with Try again in place of loading
 * for good.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import CharacterRollPicker from '../CharacterRollPicker';
import { clearInstalledSystems, holdDefinition, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';
import type { Character, CharacterData, SystemId } from '@/types';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'gm', platformRole: 'USER' }, authenticated: true }) }));

// The server's answer for a package's definition: held until a test says otherwise.
const definitionReply = vi.hoisted(() => ({ fetch: (_id: string): Promise<unknown> => new Promise(() => undefined) }));
vi.mock('@/services/api', () => {
  const client = { getGameSystemDefinition: (id: string) => definitionReply.fetch(id), listGameSystems: () => Promise.resolve([]) };
  return { api: client, default: client };
});

const tamsin: Character = {
  id: 'char-1', userId: 'alice', campaignId: 'camp-1', gameSystem: EXAMPLE_ID as SystemId, name: 'Tamsin',
  data: { name: 'Tamsin', grit: 41, knack: 65, nerve: 55 } as unknown as CharacterData,
  tokenImageUrl: null, createdAt: '', updatedAt: '',
};

let queries = new QueryClient();

function open(onRollInitiative?: () => void) {
  render(
    <QueryClientProvider client={queries}>
      <CharacterRollPicker character={tamsin} onRoll={vi.fn()} onRollInitiative={onRollInitiative} onClose={() => undefined} anchorX={0} anchorY={0} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  // No retry by the cache, so a failed fetch is answered at once.
  queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  definitionReply.fetch = () => new Promise(() => undefined);
  holdListedSystems([exampleRow()]);
});
afterEach(() => clearInstalledSystems());

describe('the roll picker of a character whose game system is not held yet', () => {
  it('says the game system is loading until its definition arrives, then lists the rolls, while it is open', () => {
    open();
    expect(screen.getByText('Loading game system…')).toBeInTheDocument();
    expect(screen.queryByText(/No rollable stats found/)).toBeNull();
    act(() => { holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage()); });
    expect(screen.queryByText('Loading game system…')).toBeNull();
    expect(screen.getByRole('button', { name: 'Grit (1d100, target: 41)' })).toBeInTheDocument();
  });

  it('offers an initiative roll with nothing beside it while the definition is not held', () => {
    open(vi.fn());
    expect(screen.getByRole('button', { name: /Roll Initiative/ })).toHaveTextContent(/^Roll Initiative$/);
  });

  it('says the game system could not be loaded when the fetch fails, and lists the rolls once Try again fetches it', async () => {
    definitionReply.fetch = () => Promise.reject({ response: { status: 500 } });
    open();
    expect(await screen.findByText("This game system could not be loaded, so its rolls can't be listed.")).toBeInTheDocument();
    expect(screen.queryByText('Loading game system…')).toBeNull();
    definitionReply.fetch = (id) => Promise.resolve({ id, checksum: EXAMPLE_CHECKSUM, definition: examplePackage() });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
    expect(await screen.findByRole('button', { name: 'Grit (1d100, target: 41)' })).toBeInTheDocument();
  });

  it('says the game system is not available where the server has none, with nothing to try again', async () => {
    definitionReply.fetch = () => Promise.reject({ response: { status: 404 } });
    open();
    expect(await screen.findByText("This game system isn't available here, so its rolls can't be listed.")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(screen.queryByText('Loading game system…')).toBeNull();
  });
});
