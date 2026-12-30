/**
 * What the dashboard shows first: pending invitations, then the user's
 * campaigns, above the cards that open the character, asset, document and
 * template pages, which used to fill the first screen.
 */

import type { ReactNode } from 'react';
import { it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CampaignStatus, InvitationStatus, type CampaignInvitation } from '@/types';

const invitation: CampaignInvitation = {
  id: 'inv-1', campaignId: 'camp-1', userId: 'me', status: InvitationStatus.PENDING,
  createdAt: '2026-10-18T00:00:00.000Z', expiresAt: null,
  campaign: {
    id: 'camp-1', name: 'The Hollow Crown', description: null, gameSystem: null, status: CampaignStatus.ACTIVE,
    owner: { displayName: 'Olwen' }, gm: { displayName: 'Dara' },
  },
};

const campaigns = vi.hoisted(() => ({ error: null as Error | null }));
vi.mock('@/hooks/queries', () => ({
  useCampaignsQuery: () => ({ data: [], isPending: false, error: campaigns.error, refetch: vi.fn() }),
  useCharactersQuery: () => ({ data: [], isPending: false, error: null, refetch: vi.fn() }),
  usePendingInvitationsQuery: () => ({ data: [invitation], isPending: false, error: null, refetch: vi.fn() }),
  queryKeys: { campaigns: ['campaigns'], characters: ['characters'], pendingInvitations: ['invitations'] },
}));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock('react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ to, className, children }: { to: string; className?: string; children: ReactNode }) => <a href={to} className={className}>{children}</a>,
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me', displayName: 'Me', platformRole: 'USER' }, logout: vi.fn() }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: vi.fn() }) }));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ mascotUrl: '' }) }));
vi.mock('@/components/LeftCampaignNotes', () => ({ default: () => null }));
vi.mock('@/components/campaign/CampaignImportDialog', () => ({ default: () => null }));
vi.mock('@/components/CreateCampaignModal', () => ({ default: () => null }));

import DashboardPage from '../DashboardPage';

const follows = (earlier: Element, later: Element) => Boolean(earlier.compareDocumentPosition(later) & Node.DOCUMENT_POSITION_FOLLOWING);

it('shows pending invitations, then the campaigns, before every tool card', () => {
  render(<DashboardPage />);
  const headings = (names: string[]) => names.map((name) => screen.getByRole('heading', { name }));
  const [invitations, campaigns, ...cards] = headings(['Pending Invitations', 'Your Campaigns', 'Your Characters', 'Asset Library']);

  expect(follows(invitations, campaigns)).toBe(true);
  for (const card of cards) expect(follows(campaigns, card), card.textContent ?? '').toBe(true);
  // Nothing of the page's content comes before the invitations.
  const main = screen.getByRole('main');
  expect(main.querySelector('h2')).toBe(invitations);
});

it('has a list of campaigns that does not load read out', () => {
  campaigns.error = new Error('offline');
  render(<DashboardPage />);

  expect(screen.getByRole('alert')).toHaveTextContent(/Failed to load/);
  campaigns.error = null;
});

// The heading and its two buttons need more than the 288 px a phone 320 px
// wide leaves them, and the page scrolled sideways.
it('lets the buttons beside Your Campaigns go to a line of their own', () => {
  render(<DashboardPage />);
  const row = screen.getByRole('heading', { name: 'Your Campaigns' }).parentElement;
  expect(row).toContainElement(screen.getByRole('button', { name: /Create Campaign/ }));
  expect(row).toHaveClass('flex', 'flex-wrap');
});

it('makes a link of each card that goes to a page, for the keyboard to reach', () => {
  render(<DashboardPage />);
  for (const [name, page] of [['Manage Your Assets', '/assets'], ['Read Without Leaving the Table', '/documents'], ['Start From a Template', '/character-templates']]) {
    expect(screen.getByRole('link', { name: new RegExp(`^${name}`) })).toHaveAttribute('href', page);
  }
});
