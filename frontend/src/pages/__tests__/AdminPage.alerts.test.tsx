/**
 * What the Admin Panel could not do is read out by a screen reader: a tab that
 * did not load, an account that was not created, a test email that was not
 * sent. An error shown by colour and place alone is often passed over.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import AdminPage from '../AdminPage';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'admin-1', displayName: 'Root', platformRole: 'ADMIN' } }),
}));
vi.mock('@/contexts/ToastContext', () => ({
  useToast: () => ({ showToast: vi.fn() }),
}));
vi.mock('@/contexts/ThemeContext', () => ({
  useTheme: () => ({ refreshAppearance: vi.fn() }),
}));

const adminService = vi.hoisted(() => ({
  getStats: vi.fn(),
  getUsers: vi.fn(),
  getSettings: vi.fn(),
  getConfig: vi.fn(),
  listBackups: vi.fn(),
  getActivity: vi.fn(),
  createUser: vi.fn(),
  testSmtp: vi.fn(),
}));
vi.mock('@/services/admin.service', () => ({ adminService }));
// The status card's check of live connections would open a real socket.
vi.mock('@/services/liveConnectionCheck', () => ({ checkLiveConnection: () => () => undefined }));
vi.mock('@/services/api', () => ({ api: {}, default: {} }));

/** What the server answers when it refuses, with its sentence. */
const refusal = (message: string) =>
  Object.assign(new Error(message), { response: { status: 500, data: { error: 'Internal Server Error', message } } });

const SETTINGS = {
  id: 's1', instanceName: 'Friday Night Table', allowRegistration: true, requireAdminApproval: false, apiKeysEnabled: true,
  themeId: 'cozy-default', customThemeColors: null, fontId: 'default',
  customLogoUrl: null, customFaviconUrl: null, customMascotUrl: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  adminService.getStats.mockResolvedValue({ assetBreakdown: [], totalStorageBytes: 0 });
  adminService.getUsers.mockResolvedValue([]);
  adminService.getSettings.mockResolvedValue(SETTINGS);
  adminService.getConfig.mockResolvedValue({ smtp: { configured: true }, uploadLimits: {}, sessionTimeoutMs: 0, rememberMeTimeoutMs: 0 });
  adminService.listBackups.mockResolvedValue([]);
});

function open(tab: RegExp | string) {
  render(
    <MemoryRouter>
      <AdminPage />
    </MemoryRouter>
  );
  return userEvent.click(screen.getByRole('tab', { name: tab }));
}

/** The alert that holds these words; a panel may hold another. */
async function alertSaying(words: string) {
  const alerts = await screen.findAllByRole('alert');
  expect(alerts.filter((at) => at.textContent?.includes(words))).toHaveLength(1);
}

describe('the Admin Panel reads out what it could not do', () => {
  it.each([
    ['Dashboard', 'getStats'],
    ['Users', 'getUsers'],
    [/Settings/, 'getSettings'],
    ['Backups', 'listBackups'],
    ['Activity', 'getActivity'],
  ] as const)('the %s tab that did not load', async (tab, call) => {
    adminService[call].mockRejectedValue(refusal('The server could not answer.'));
    await open(tab);
    await alertSaying('The server could not answer.');
  });

  it('an account that was not created', async () => {
    adminService.createUser.mockRejectedValue(refusal('That email address is taken.'));
    await open('Users');
    await userEvent.click(await screen.findByRole('button', { name: /Create User/ }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/^Email/), 'new@example.test');
    await userEvent.type(within(dialog).getByLabelText(/^Display Name/), 'New Player');
    await userEvent.click(within(dialog).getByRole('button', { name: /Create User/ }));
    await alertSaying('That email address is taken.');
  });

  it('a test email that was not sent, and one that was in a place that is there already', async () => {
    adminService.testSmtp.mockRejectedValueOnce(refusal('The mail server refused it.'));
    adminService.testSmtp.mockResolvedValueOnce('Test email sent.');
    await open(/Settings/);
    const send = await screen.findByRole('button', { name: /Send Test Email/ });
    // On the page before it says anything, which a screen reader needs to read it.
    const places = screen.getAllByRole('status');

    await userEvent.click(send);
    await alertSaying('The mail server refused it.');

    await userEvent.click(send);
    await screen.findByText(/Test email sent\./);
    expect(places.filter((at) => at.textContent?.includes('Test email sent.'))).toHaveLength(1);
    expect(screen.queryByText(/The mail server refused it\./)).not.toBeInTheDocument();
  });
});
