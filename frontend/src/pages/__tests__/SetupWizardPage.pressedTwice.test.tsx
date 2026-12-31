/**
 * Next, pressed twice, passes no step of the setup wizard unseen.
 *
 * A step slides away before the next one comes, and Next works for the step
 * that is on the page. The animation is the real one here: the other tests of
 * the wizard stand in for it, and there each step comes at once.
 */

import { it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import SetupWizardPage from '../SetupWizardPage';

vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ mascotUrl: '/mascot.png' }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ adoptSession: vi.fn() }) }));
const setupService = vi.hoisted(() => ({
  checkSetupStatus: vi.fn().mockResolvedValue({ setupCompleted: false, hasUsers: false, needsSetup: true }),
  initializeSetup: vi.fn(),
}));
vi.mock('@/services/setup.service', () => ({ setupService, default: setupService }));

const pressNext = () => fireEvent.click(screen.getByRole('button', { name: 'Next' }));

it('stays on the system configuration when Next is pressed again before it comes', async () => {
  render(<MemoryRouter><SetupWizardPage /></MemoryRouter>);
  await screen.findByRole('heading', { name: 'Welcome to CozyVTT!' });
  pressNext();
  await screen.findByRole('heading', { name: 'Create Admin Account' });
  const account = {
    'Setup token': 'a-token-from-the-log', 'Display Name': 'First Admin', 'Email Address': 'admin@example.com',
    Password: 'FirstAdmin1!Cozy', 'Confirm Password': 'FirstAdmin1!Cozy',
  };
  for (const [label, value] of Object.entries(account)) fireEvent.change(screen.getByLabelText(label), { target: { value } });

  pressNext();
  pressNext();

  await screen.findByRole('heading', { name: 'System Configuration' });
  expect(screen.queryByRole('button', { name: 'Complete Setup' })).toBeNull();
  pressNext();
  await screen.findByRole('heading', { name: 'Review & Confirm' });
  expect(setupService.initializeSetup).not.toHaveBeenCalled();
});
