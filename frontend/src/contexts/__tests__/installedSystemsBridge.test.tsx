/**
 * The installed game systems follow the sign-in: fetched and held while
 * someone is signed in, and dropped when they sign out, so the next person
 * on the tab is not shown a package's definition the server sent the last.
 */
import { it, expect, vi, beforeEach } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { clearInstalledSystems, heldDefinition, holdDefinition, listedSystem } from '@/game-systems/installedSystems';
import { BUILT_IN_ROWS, EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const listGameSystems = vi.hoisted(() => vi.fn());
vi.mock('@/services/api', () => ({ default: { listGameSystems }, api: { listGameSystems } }));
const auth = vi.hoisted(() => ({ authenticated: true }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));

import { InstalledSystemsBridge } from '../InstalledSystemsBridge';

beforeEach(() => {
  clearInstalledSystems();
  listGameSystems.mockReset().mockResolvedValue([...BUILT_IN_ROWS, exampleRow()]);
});

it('holds the list while signed in, and drops every package and definition on signing out', async () => {
  auth.authenticated = true;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { rerender } = render(<QueryClientProvider client={client}><InstalledSystemsBridge /></QueryClientProvider>);
  await waitFor(() => expect(listedSystem(EXAMPLE_ID)).toBeDefined());
  act(() => { holdDefinition(EXAMPLE_ID, EXAMPLE_CHECKSUM, examplePackage()); });

  auth.authenticated = false;
  rerender(<QueryClientProvider client={client}><InstalledSystemsBridge /></QueryClientProvider>);
  expect(listedSystem(EXAMPLE_ID)).toBeUndefined();
  expect(heldDefinition(EXAMPLE_ID)).toBeUndefined();
});
