/**
 * The installed game systems, fetched for the page: the list once signed in
 * and again when the page regains focus, and a package's definition when a
 * sheet needs it, keyed by the checksum the list names so an update is a new
 * fetch. What they fetch is held in the registry's store.
 */

import { it, expect, vi, beforeEach, describe } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import { queryClient as appClient } from '@/lib/queryClient';
import { clearInstalledSystems, heldDefinition, holdListedSystems, listedSystem } from '@/game-systems/installedSystems';
import { systemEntry } from '@/game-systems/registry';
import { BUILT_IN_ROWS, EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage, exampleRow } from '@/test/examplePackage';

const listGameSystems = vi.hoisted(() => vi.fn());
const getGameSystemDefinition = vi.hoisted(() => vi.fn());
vi.mock('@/services/api', () => ({
  default: { listGameSystems, getGameSystemDefinition },
  api: { listGameSystems, getGameSystemDefinition },
}));
const auth = vi.hoisted(() => ({ authenticated: false }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));

import { useGameSystemDefinitionQuery, useGameSystemsQuery } from '..';
import { useInstalledSystem } from '@/hooks/useInstalledSystem';

const notFound = { response: { status: 404, data: { error: 'Not Found', message: 'Game system not found' } } };

let client: QueryClient;
function show(children: React.ReactNode) {
  return render(<QueryClientProvider client={client}>{children}</QueryClientProvider>);
}

beforeEach(() => {
  clearInstalledSystems();
  listGameSystems.mockReset();
  getGameSystemDefinition.mockReset();
  focusManager.setFocused(undefined);
  auth.authenticated = true;
  client = new QueryClient({ defaultOptions: { ...appClient.getDefaultOptions(), queries: { ...appClient.getDefaultOptions().queries, retry: false } } });
});

function Listed() {
  const { data } = useGameSystemsQuery();
  return <p>{data ? `${data.length} systems` : 'loading'}</p>;
}

describe('the list of systems', () => {
  it('is not asked for while signed out', async () => {
    auth.authenticated = false;
    listGameSystems.mockResolvedValue([...BUILT_IN_ROWS, exampleRow()]);
    show(<Listed />);
    await act(async () => { await Promise.resolve(); });
    expect(listGameSystems).not.toHaveBeenCalled();
    expect(screen.getByText('loading')).toBeTruthy();
  });

  it('is fetched once signed in, under its key, and held in the registry', async () => {
    listGameSystems.mockResolvedValue([...BUILT_IN_ROWS, exampleRow()]);
    show(<Listed />);
    expect(await screen.findByText('4 systems')).toBeTruthy();
    expect(client.getQueryData(['gameSystems'])).toHaveLength(4);
    expect(listedSystem(EXAMPLE_ID)?.checksum).toBe(EXAMPLE_CHECKSUM);
    expect(systemEntry(EXAMPLE_ID).label).toBe('Brine & Bellows');
  });

  it('is fetched again when the page regains focus, so a package disabled meanwhile leaves it', async () => {
    listGameSystems.mockResolvedValueOnce([...BUILT_IN_ROWS, exampleRow()]).mockResolvedValue(BUILT_IN_ROWS);
    show(<Listed />);
    expect(await screen.findByText('4 systems')).toBeTruthy();
    act(() => { focusManager.setFocused(false); });
    act(() => { focusManager.setFocused(true); });
    await waitFor(() => expect(screen.getByText('3 systems')).toBeTruthy());
    expect(listedSystem(EXAMPLE_ID)).toBeUndefined();
  });
});

function Definition({ id }: { id: string | null }) {
  const { data, error } = useGameSystemDefinitionQuery(id);
  return <p>{data ? `held ${data.checksum.slice(0, 4)}` : error ? 'failed' : 'loading'}</p>;
}

describe('a package\'s definition', () => {
  it('is fetched by id under the checksum the list names, and held with its formulas read', async () => {
    holdListedSystems([exampleRow()]);
    getGameSystemDefinition.mockResolvedValue({ id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: examplePackage() });
    show(<Definition id={EXAMPLE_ID} />);
    expect(await screen.findByText('held aaaa')).toBeTruthy();
    expect(getGameSystemDefinition).toHaveBeenCalledWith(EXAMPLE_ID);
    expect(client.getQueryData(['gameSystemDefinition', EXAMPLE_ID, EXAMPLE_CHECKSUM])).toBeDefined();
    expect(heldDefinition(EXAMPLE_ID)?.sheet.order.length).toBeGreaterThan(0);
  });

  it('is fetched again under a new key when the list names a new checksum', async () => {
    holdListedSystems([exampleRow()]);
    getGameSystemDefinition.mockResolvedValueOnce({ id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: examplePackage() });
    show(<Definition id={EXAMPLE_ID} />);
    expect(await screen.findByText('held aaaa')).toBeTruthy();

    const updated = { ...examplePackage(), version: '1.1.0' };
    getGameSystemDefinition.mockResolvedValueOnce({ id: EXAMPLE_ID, checksum: 'b'.repeat(64), definition: updated });
    act(() => holdListedSystems([exampleRow({ checksum: 'b'.repeat(64), version: '1.1.0' })]));
    expect(await screen.findByText('held bbbb')).toBeTruthy();
    expect(getGameSystemDefinition).toHaveBeenCalledTimes(2);
    expect(heldDefinition(EXAMPLE_ID)?.definition.version).toBe('1.1.0');
  });

  it('is not asked for without an id, or while signed out', async () => {
    show(<Definition id={null} />);
    auth.authenticated = false;
    show(<Definition id={EXAMPLE_ID} />);
    await act(async () => { await Promise.resolve(); });
    expect(getGameSystemDefinition).not.toHaveBeenCalled();
  });
});

function Installed({ id }: { id: string | null }) {
  const { entry, definitionLoading, definitionMissing } = useInstalledSystem(id);
  const state = definitionMissing ? 'missing' : definitionLoading ? 'loading' : 'ready';
  return <p>{`${entry.kind} ${entry.label} ${state} ${entry.kind === 'package' && entry.sheet ? 'sheet' : 'no sheet'}`}</p>;
}

describe('an installed system for a sheet', () => {
  it('answers from the list while its definition loads, and with its sheet once it is held', async () => {
    holdListedSystems([exampleRow()]);
    let answer: (value: unknown) => void = () => {};
    getGameSystemDefinition.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    show(<Installed id={EXAMPLE_ID} />);
    expect(screen.getByText('package Brine & Bellows loading no sheet')).toBeTruthy();
    await act(async () => { answer({ id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: examplePackage() }); });
    expect(await screen.findByText('package Brine & Bellows ready sheet')).toBeTruthy();
  });

  it('fetches the definition of a package the list leaves out, as a disabled one, and builds its entry from it', async () => {
    holdListedSystems(BUILT_IN_ROWS);
    getGameSystemDefinition.mockResolvedValue({ id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: examplePackage() });
    show(<Installed id={EXAMPLE_ID} />);
    expect(await screen.findByText('package Brine & Bellows ready sheet')).toBeTruthy();
    expect(getGameSystemDefinition).toHaveBeenCalledWith(EXAMPLE_ID);
  });

  it('says the definition is missing when the server answers 404', async () => {
    getGameSystemDefinition.mockRejectedValue(notFound);
    show(<Installed id={EXAMPLE_ID} />);
    expect(await screen.findByText('none Flexible missing no sheet')).toBeTruthy();
  });

  it('says the definition is missing when its formulas cannot be read', async () => {
    holdListedSystems([exampleRow()]);
    const unreadable = examplePackage();
    const group = unreadable.sheet.sections.find((section) => section.type === 'group');
    if (group?.type !== 'group') throw new Error('the example has no group');
    group.fields.push({ id: 'broken', label: 'Broken', type: 'computed', formula: 'nothing_here + 1' });
    getGameSystemDefinition.mockResolvedValue({ id: EXAMPLE_ID, checksum: EXAMPLE_CHECKSUM, definition: unreadable });
    show(<Installed id={EXAMPLE_ID} />);
    expect(await screen.findByText('package Brine & Bellows missing no sheet')).toBeTruthy();
  });

  it('asks nothing for a built-in system or none', async () => {
    show(<><Installed id="FIFTH_EDITION" /><Installed id={null} /></>);
    expect(screen.getByText('builtIn 5E (SRD 5.1) ready no sheet')).toBeTruthy();
    expect(screen.getByText('none Flexible ready no sheet')).toBeTruthy();
    await act(async () => { await Promise.resolve(); });
    expect(getGameSystemDefinition).not.toHaveBeenCalled();
  });
});
