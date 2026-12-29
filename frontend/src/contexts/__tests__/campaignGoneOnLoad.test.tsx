/**
 * A campaign's page that opens on a campaign the person may not read, or that
 * is gone, says so and goes to the dashboard. That was added after the page,
 * so Back from the dashboard opened the page that could not be read again,
 * which sent the person to the dashboard once more.
 */
import { it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, Route, Routes } from 'react-router';
import AppRouter from '@/AppRouter';
import { goBack, historySettles } from '@/test/leavingAPage';

const getCampaign = vi.hoisted(() => vi.fn());
vi.mock('@/services/campaign.service', () => ({ default: { getCampaign } }));
vi.mock('@/services/api', () => ({ default: {}, api: {} }));
vi.mock('@/services/socket', () => ({
  default: {
    onCharacterHpUpdated: vi.fn(), onGmTransferred: vi.fn(), onMemberRoleChanged: vi.fn(),
    on: vi.fn(), off: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), getSocket: vi.fn().mockReturnValue(null),
  },
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));

import { CampaignProvider, useCampaign } from '../CampaignContext';

/** The page's own words for a campaign it could not read, with its Back to Dashboard. */
function Page() {
  return <><p>{useCampaign().error}</p><Link to="/dashboard">Back to Dashboard</Link></>;
}

afterEach(async () => {
  vi.restoreAllMocks();
  cleanup();
  await act(historySettles);
});

it.each([
  ['may not be read', 403, 'You do not have permission to view this campaign', 'by itself'],
  ['may not be read', 403, 'You do not have permission to view this campaign', 'by its button'],
  ['is gone', 404, 'Campaign not found', 'by itself'],
  ['is gone', 404, 'Campaign not found', 'by its button'],
])('one that %s (%i, %s) is left %s, and Back does not open it again', async (_name, status, words, how) => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  getCampaign.mockRejectedValue({ response: { status, data: {} } });
  window.history.pushState({}, '', '/before');
  window.history.pushState({}, '', '/dashboard');
  render(
    <AppRouter>
      <Routes>
        <Route path="/campaigns/:id" element={<CampaignProvider><Page /></CampaignProvider>} />
        <Route path="*" element={<Link to="/campaigns/c1">Open it</Link>} />
      </Routes>
    </AppRouter>
  );
  // The two seconds the words stay up for go by at once.
  const wait = globalThis.setTimeout;
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void, ms?: number) => wait(run, ms === 2000 ? 30 : ms)) as typeof setTimeout);
  fireEvent.click(screen.getByRole('link', { name: 'Open it' }));
  await screen.findByText(words);

  if (how === 'by its button') fireEvent.click(screen.getByRole('link', { name: 'Back to Dashboard' }));
  await waitFor(() => expect(window.location.pathname).toBe('/dashboard'));
  await act(historySettles);
  await act(goBack);
  expect(window.location.pathname).toBe('/before');
});
