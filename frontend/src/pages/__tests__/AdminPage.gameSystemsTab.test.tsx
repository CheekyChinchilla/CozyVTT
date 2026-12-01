/**
 * The Admin Panel's Game Systems tab is the last of its tabs, loaded when it
 * is opened.
 */
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AdminPage from '../AdminPage';
import type { AdminGameSystem, RemovalCounts } from '@/types/adminGameSystems';
import { EXAMPLE_CHECKSUM, EXAMPLE_ID, examplePackage } from '@/test/examplePackage';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'admin-1', displayName: 'Root', platformRole: 'ADMIN' }, authenticated: true }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ refreshAppearance: vi.fn() }) }));

const pending = () => new Promise<never>(() => {});
const adminService = vi.hoisted(() => ({ getStats: vi.fn(), getHealth: vi.fn(), listGameSystems: vi.fn(), gameSystemRemoval: vi.fn(), listBackups: vi.fn() }));
vi.mock('@/services/admin.service', () => ({ adminService }));
vi.mock('@/services/liveConnectionCheck', () => ({ checkLiveConnection: () => () => undefined }));
vi.mock('@/services/api', () => ({ api: {}, default: {} }));

beforeEach(() => {
  vi.clearAllMocks();
  adminService.getStats.mockImplementation(pending);
  adminService.getHealth.mockImplementation(pending);
  adminService.listGameSystems.mockResolvedValue([]);
  adminService.listBackups.mockImplementation(pending);
});

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <AdminPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const NOTHING: RemovalCounts = {
  campaigns: 0, characters: 0, characterTemplates: 0, creatureTemplates: 0, tokenTemplates: 0, tokens: 0,
  gmOnlyToNotes: 0, gmOnlyDropped: 0, creatureValuesCut: 0, restToGmNotes: 0, restToFurtherSheets: 0, everyValueToGmNotes: 0,
  notesCreated: 0, furtherCharactersCreated: 0, furtherTemplatesCreated: 0,
};

function packageRow(): AdminGameSystem {
  const definition = examplePackage();
  return {
    id: EXAMPLE_ID, builtIn: false, enabled: true, name: definition.name, version: definition.version,
    authors: definition.authors ?? [], licenceName: definition.licence.name, description: definition.description ?? null,
    checksum: EXAMPLE_CHECKSUM, importedBy: { id: 'admin-1', displayName: 'Root' },
    importedAt: '2026-11-14T00:00:00.000Z', updatedAt: '2026-11-14T00:00:00.000Z',
    counts: { campaigns: 1, characters: 1, characterTemplates: 0, creatures: 0 }, previousVersion: null,
  };
}

it('opens the Game Systems tab, last in the row, and lists the systems', async () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <AdminPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const tabs = screen.getAllByRole('tab');
  expect(tabs[tabs.length - 1]).toHaveTextContent('Game Systems');
  await userEvent.click(screen.getByRole('tab', { name: 'Game Systems' }));
  const panel = screen.getByRole('tabpanel');
  expect(panel).toHaveAttribute('aria-labelledby', 'tab-gameSystems');
  expect(await within(panel).findByRole('heading', { name: 'Game Systems' })).toBeInTheDocument();
  expect(adminService.listGameSystems).toHaveBeenCalled();
});

it('puts focus on the Backups tab after Open Backups, never on the page', async () => {
  adminService.listGameSystems.mockResolvedValue([packageRow()]);
  adminService.gameSystemRemoval.mockResolvedValue({ counts: { ...NOTHING, characters: 1 }, inUse: true, unreadable: false });
  renderPage();
  await userEvent.click(screen.getByRole('tab', { name: 'Game Systems' }));
  await userEvent.click(await screen.findByRole('button', { name: `Remove ${examplePackage().name}` }));
  const dialog = await screen.findByRole('dialog', { name: `Remove ${examplePackage().name}` });
  await userEvent.click(within(dialog).getByRole('button', { name: 'Open Backups' }));

  const backups = screen.getByRole('tab', { name: 'Backups' });
  expect(backups).toHaveAttribute('aria-selected', 'true');
  await waitFor(() => expect(document.activeElement).toBe(backups));
});
