/**
 * The Admin Panel's Game Systems tab is the last of its tabs, loaded when it
 * is opened.
 */
import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AdminPage from '../AdminPage';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'admin-1', displayName: 'Root', platformRole: 'ADMIN' }, authenticated: true }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ refreshAppearance: vi.fn() }) }));

const pending = () => new Promise<never>(() => {});
const adminService = vi.hoisted(() => ({ getStats: vi.fn(), getHealth: vi.fn(), listGameSystems: vi.fn() }));
vi.mock('@/services/admin.service', () => ({ adminService }));
vi.mock('@/services/liveConnectionCheck', () => ({ checkLiveConnection: () => () => undefined }));
vi.mock('@/services/api', () => ({ api: {}, default: {} }));

beforeEach(() => {
  vi.clearAllMocks();
  adminService.getStats.mockImplementation(pending);
  adminService.getHealth.mockImplementation(pending);
  adminService.listGameSystems.mockResolvedValue([]);
});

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
