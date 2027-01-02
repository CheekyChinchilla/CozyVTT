/**
 * The Admin Panel's Settings tab.
 *
 * Instance Name is shown in the browser tab, so saving it repaints the
 * title at once. Timezone was a setting nothing used, and is gone.
 *
 * When the settings cannot be loaded, the Settings and Appearance tabs show
 * the error and a Retry button, not a form. The form used to appear filled
 * with placeholder defaults, and saving it wrote them over the instance's
 * real settings: registration closed, approval switched on, the name blank.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { AdminSystemSettings } from '@/types';
import AdminPage from '../AdminPage';

const refreshAppearance = vi.fn(async () => undefined);
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'admin-1', displayName: 'Root', platformRole: 'ADMIN' } }),
}));
vi.mock('@/contexts/ToastContext', () => ({
  useToast: () => ({ showToast: vi.fn() }),
}));
vi.mock('@/contexts/ThemeContext', () => ({
  useTheme: () => ({ refreshAppearance }),
}));

const SETTINGS: AdminSystemSettings = {
  id: 's1', instanceName: 'Friday Night Table', allowRegistration: true, requireAdminApproval: false, apiKeysEnabled: true,
  themeId: 'cozy-default', customThemeColors: null, fontId: 'default',
  customLogoUrl: null, customFaviconUrl: null, customMascotUrl: null,
};

const adminService = vi.hoisted(() => ({
  getStats: vi.fn(),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
  getConfig: vi.fn(),
}));
vi.mock('@/services/admin.service', () => ({ adminService }));
// The status card's check of live connections would open a real socket.
vi.mock('@/services/liveConnectionCheck', () => ({ checkLiveConnection: () => () => undefined }));
vi.mock('@/services/api', () => ({ api: {}, default: {} }));

beforeEach(() => {
  vi.clearAllMocks();
  adminService.getStats.mockResolvedValue({ assetBreakdown: [], totalStorageBytes: 0 });
  adminService.getSettings.mockResolvedValue(SETTINGS);
  adminService.updateSettings.mockImplementation(async (body: Partial<AdminSystemSettings>) => ({ ...SETTINGS, ...body }));
  adminService.getConfig.mockResolvedValue({ smtp: { configured: false }, uploadLimits: {}, sessionTimeoutMs: 0, rememberMeTimeoutMs: 0 });
});

async function openSettings() {
  render(
    <MemoryRouter>
      <AdminPage />
    </MemoryRouter>
  );
  await userEvent.click(screen.getByRole('tab', { name: /Settings/ }));
  return (await screen.findByDisplayValue('Friday Night Table')) as HTMLInputElement;
}

describe('the Settings tab', () => {
  it('shows Allow API keys off for a server that sends no setting, as a new instance starts', async () => {
    const older: Partial<AdminSystemSettings> = { ...SETTINGS };
    delete older.apiKeysEnabled;
    adminService.getSettings.mockResolvedValue(older);
    await openSettings();

    expect(screen.getByRole('switch', { name: 'Allow API Keys' })).toHaveAttribute('aria-checked', 'false');
  });

  it('names every switch by its label', async () => {
    await openSettings();

    expect(screen.getByRole('switch', { name: 'Allow Public Registration' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'Require Admin Approval' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('switch', { name: 'Allow API Keys' })).toHaveAttribute('aria-checked', 'true');
  });

  // Allow API Keys has the longest description, which wraps first, and its
  // switch was squeezed narrower than the other two.
  it('keeps the three switches one size, whatever their descriptions do', async () => {
    await openSettings();

    const switches = screen.getAllByRole('switch');
    expect(switches).toHaveLength(3);
    for (const toggle of switches) {
      expect(toggle).toHaveClass('shrink-0');
      expect(toggle.parentElement).toHaveClass('gap-4');
    }
  });

  it('has no Timezone setting', async () => {
    await openSettings();

    expect(screen.queryByText('Timezone')).toBeNull();
  });

  it('saves the instance name without a timezone, and repaints the page title', async () => {
    const name = await openSettings();
    await userEvent.clear(name);
    await userEvent.type(name, 'The Mossy Lantern');

    await userEvent.click(screen.getByRole('button', { name: 'Save Settings' }));

    await waitFor(() => expect(adminService.updateSettings).toHaveBeenCalledTimes(1));
    expect(adminService.updateSettings.mock.calls[0][0]).toMatchObject({ instanceName: 'The Mossy Lantern' });
    expect(adminService.updateSettings.mock.calls[0][0]).not.toHaveProperty('timezone');
    await waitFor(() => expect(refreshAppearance).toHaveBeenCalled());
  });
});

it("asks again for what the server's own configuration did not say, from the keyboard", async () => {
  adminService.getConfig.mockRejectedValueOnce(new Error('Network Error'));
  await openSettings();
  expect(await screen.findByText('The SMTP configuration, the upload limits and the session timeouts could not be loaded.')).toBeInTheDocument();
  expect(screen.getByText(/^Could not load the upload limits/)).toBeInTheDocument();

  screen.getByRole('button', { name: /^Try again/ }).focus();
  await userEvent.keyboard('{Enter}');
  expect(await screen.findByText('Not configured')).toBeInTheDocument();
  expect(screen.queryByText(/could not be loaded|^Could not load/)).toBeNull();
  expect(adminService.getConfig).toHaveBeenCalledTimes(2);
});

describe('settings that could not be loaded', () => {
  const failure = () => Object.assign(new Error('Request failed'), { response: { status: 500, data: { error: 'Internal Server Error', message: 'Failed to fetch settings' } } });

  it('show the error and Retry on the Settings tab, with nothing to save', async () => {
    adminService.getSettings.mockRejectedValueOnce(failure());
    render(
      <MemoryRouter>
        <AdminPage />
      </MemoryRouter>
    );
    await userEvent.click(screen.getByRole('tab', { name: /Settings/ }));

    expect(await screen.findByText('Failed to fetch settings')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save Settings' })).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByDisplayValue('Friday Night Table')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save Settings' })).toBeInTheDocument();
    expect(adminService.updateSettings).not.toHaveBeenCalled();
  });

  it('show the error and Retry on the Appearance tab, with nothing to save', async () => {
    adminService.getSettings.mockRejectedValueOnce(failure());
    render(
      <MemoryRouter>
        <AdminPage />
      </MemoryRouter>
    );
    await userEvent.click(screen.getByRole('tab', { name: /Appearance/ }));

    expect(await screen.findByText('Failed to fetch settings')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save Default Theme' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});
