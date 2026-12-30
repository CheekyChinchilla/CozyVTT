/**
 * Copying a token template to another campaign says what happened.
 *
 * A copy that worked only closed the menu, with nothing to say it had, and a
 * refused one showed "Failed to copy template" without the server's reason.
 * The menu could also be clicked again while the copy was on its way, making
 * a second copy. The library now names the campaign the template went to,
 * shows the server's reason for a refusal, and sends one copy at a time.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TokenTemplate } from '@/types';
import { TokenType, TokenDisposition, CampaignRole } from '@/types';

vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign: { id: 'campaign-1', gameSystem: 'FIFTH_EDITION' }, currentMap: null, viewedMap: null }),
}));
vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));

const api = vi.hoisted(() => ({
  listTokenTemplates: vi.fn(),
  listCampaigns: vi.fn(),
  copyTokenTemplateToCampaign: vi.fn(),
  storedAssetSrc: (s: string) => s,
}));
vi.mock('@/services/api', () => ({ api, default: api }));

import TokenTemplateLibrary from '../TokenTemplateLibrary';
import { expectFolds } from '@/test/foldingHeading';

const goblin: TokenTemplate = {
  id: 'template-1', name: 'Goblin', imageUrl: null, type: TokenType.NPC, disposition: TokenDisposition.HOSTILE,
  displayMode: 'pog', size: { width: 1, height: 1 }, notes: null, hp: null,
  showHpBar: false, statBlock: null, sightRadius: null, campaignId: 'campaign-1', createdById: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  api.listTokenTemplates.mockResolvedValue({ templates: [goblin], total: 1, limit: 100, offset: 0 });
  api.listCampaigns.mockResolvedValue({ campaigns: [{ id: 'campaign-2', name: 'Curse of the Crow', userRole: CampaignRole.GM }] });
  api.copyTokenTemplateToCampaign.mockResolvedValue({ ...goblin, id: 'copy-1', campaignId: 'campaign-2' });
});

async function openCopyMenu() {
  render(<TokenTemplateLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByText('Goblin'));
  await userEvent.click(screen.getByTitle('Copy to another campaign'));
  return screen.findByRole('button', { name: 'Curse of the Crow' });
}

it('names the campaign the template was copied to', async () => {
  const target = await openCopyMenu();
  // On the page before it says anything, which a screen reader needs to read it.
  const places = screen.getAllByRole('status');
  await userEvent.click(target);
  expect(await screen.findByText('Copied "Goblin" to Curse of the Crow.')).toBeInTheDocument();
  expect(places.filter((at) => at.textContent === 'Copied "Goblin" to Curse of the Crow.')).toHaveLength(1);
  expect(api.copyTokenTemplateToCampaign).toHaveBeenCalledWith('campaign-1', 'template-1', 'campaign-2');
  expect(screen.queryByRole('button', { name: 'Curse of the Crow' })).not.toBeInTheDocument();
});

// The search, waiting for a pause in typing, also ran 300 ms after the
// library opened: it loaded the list a second time and cleared the message,
// so on a slow machine a copy made by then said nothing.
it('loads the list once on opening, and leaves the message of a copy made soon after', async () => {
  await userEvent.click(await openCopyMenu());
  expect(await screen.findByText('Copied "Goblin" to Curse of the Crow.')).toBeInTheDocument();
  await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
  expect(screen.getByText('Copied "Goblin" to Curse of the Crow.')).toBeInTheDocument();
  expect(api.listTokenTemplates).toHaveBeenCalledTimes(1);
});

it('says why a copy was refused', async () => {
  api.copyTokenTemplateToCampaign.mockRejectedValue(Object.assign(new Error('Request failed'), {
    response: { status: 403, data: { error: 'Forbidden', message: 'You must be a GM in the target campaign to copy templates there' } },
  }));
  await userEvent.click(await openCopyMenu());
  expect(await screen.findByText('You must be a GM in the target campaign to copy templates there')).toBeInTheDocument();
});

it('sends one copy at a time', async () => {
  let finish: (value: TokenTemplate) => void = () => {};
  api.copyTokenTemplateToCampaign.mockReturnValue(new Promise<TokenTemplate>((resolve) => { finish = resolve; }));
  const target = await openCopyMenu();
  await userEvent.click(target);
  expect(target).toHaveAttribute('aria-disabled', 'true');
  await userEvent.click(target);
  expect(api.copyTokenTemplateToCampaign).toHaveBeenCalledTimes(1);

  finish({ ...goblin, id: 'copy-1', campaignId: 'campaign-2' });
  await waitFor(() => expect(screen.getByText('Copied "Goblin" to Curse of the Crow.')).toBeInTheDocument());
});

it('tells a screen reader whether Copy\'s list is open, and calls it no menu', async () => {
  render(<TokenTemplateLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByText('Goblin'));
  await waitFor(() => expect(api.listCampaigns).toHaveBeenCalled());
  // A menu would promise items of a menu, and these are plain buttons.
  expect(screen.getByRole('button', { name: 'Copy Goblin to another campaign' })).not.toHaveAttribute('aria-haspopup');
  await expectFolds('Copy Goblin to another campaign', () => screen.getByRole('button', { name: 'Curse of the Crow' }), false);
});

// It said there was no other campaign, which was not known.
it('says so when the campaigns to copy to cannot be loaded, and asks again', async () => {
  api.listCampaigns.mockRejectedValueOnce(new Error('no answer'));
  render(<TokenTemplateLibrary isOpen onClose={() => {}} />);
  await userEvent.click(await screen.findByText('Goblin'));
  await userEvent.click(screen.getByTitle('Copy to another campaign'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Your campaigns could not be loaded.');
  expect(screen.queryByText(/No other campaigns/)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: /^Try again/ }));
  expect(await screen.findByRole('button', { name: 'Curse of the Crow' })).toBeInTheDocument();
});
