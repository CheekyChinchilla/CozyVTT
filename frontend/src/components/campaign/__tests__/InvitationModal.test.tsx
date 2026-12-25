/**
 * Which characters the invitation offers to bring along.
 *
 * The same rule the server applies when the invitation is accepted, and when
 * a character is assigned from the Characters page: a character joins only a
 * campaign of its own game system, and a Flexible character only a Flexible
 * campaign. The dialog offered Flexible characters to every campaign and
 * every character to a Flexible one, which the server now refuses.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import InvitationModal from '../InvitationModal';
import { CampaignStatus, GameSystem, InvitationStatus, type CampaignInvitation, type Character, type SystemId } from '@/types';
import { clearInstalledSystems, holdListedSystems } from '@/game-systems/installedSystems';
import { EXAMPLE_ID, exampleRow } from '@/test/examplePackage';

vi.mock('@/services/api', () => {
  const client = { listCharacters: vi.fn(), acceptInvitation: vi.fn(), declineInvitation: vi.fn() };
  return { api: client, default: client };
});
import { api } from '@/services/api';
const listCharacters = api.listCharacters as ReturnType<typeof vi.fn>;

const character = (name: string, gameSystem: SystemId | null, campaignId: string | null = null) =>
  ({ id: `c-${name}`, name, gameSystem, campaignId, tokenImageUrl: null }) as unknown as Character;

const invitationTo = (gameSystem: SystemId | null): CampaignInvitation => ({
  id: 'inv-1',
  campaignId: 'camp-1',
  userId: 'u1',
  status: InvitationStatus.PENDING,
  createdAt: '2026-09-28T00:00:00.000Z',
  expiresAt: null,
  campaign: { id: 'camp-1', name: 'The Table', description: null, gameSystem, status: CampaignStatus.ACTIVE },
});

const offered = async (gameSystem: SystemId | null) => {
  render(<InvitationModal invitation={invitationTo(gameSystem)} onClose={vi.fn()} onAccept={vi.fn()} onDecline={vi.fn()} />);
  await screen.findByText('Select Characters (Optional)');
  await vi.waitFor(() => expect(screen.queryByText('Loading characters...')).toBeNull());
  return ['Dwarf', 'Wanderer', 'Oracle', 'Taken', 'Pilot'].filter((name) => screen.queryByText(name) !== null);
};

beforeEach(() => {
  vi.clearAllMocks();
  listCharacters.mockResolvedValue({
    characters: [
      character('Dwarf', GameSystem.FIFTH_EDITION),
      character('Wanderer', null),
      character('Oracle', GameSystem.FANTASY_D20),
      character('Taken', GameSystem.FIFTH_EDITION, 'elsewhere'),
      character('Pilot', EXAMPLE_ID),
    ],
  });
});

describe('InvitationModal', () => {
  it('offers a 5E campaign only unassigned 5E characters', async () => {
    expect(await offered(GameSystem.FIFTH_EDITION)).toEqual(['Dwarf']);
  });

  it('offers a Flexible campaign only unassigned Flexible characters', async () => {
    expect(await offered(null)).toEqual(['Wanderer']);
  });

  // A campaign stored with a system this build does not have, such as the
  // value of one CozyVTT no longer supports, takes characters as one with none.
  it('offers a campaign of a system this build does not have what it offers a Flexible one', async () => {
    expect(await offered('SOMETHING_ELSE')).toEqual(['Wanderer']);
  });

  // The server takes a character of the campaign's own package and no other.
  it('offers a campaign on an installed package only unassigned characters of that package, and names it', async () => {
    holdListedSystems([exampleRow()]);
    expect(await offered(EXAMPLE_ID)).toEqual(['Pilot']);
    expect(screen.getAllByText('Brine & Bellows').length).toBeGreaterThan(0);
    clearInstalledSystems();
  });

  // A disabled package is not listed, and the page holds it only once a
  // sheet on it was opened; the server still takes the package's characters
  // into a campaign already on it, and no others.
  it('offers a campaign on a package the page does not hold only characters of that package', async () => {
    expect(await offered(EXAMPLE_ID)).toEqual(['Pilot']);
  });

  it('offers a character of one package no campaign on another', async () => {
    expect(await offered('tide-and-tallow')).toEqual([]);
  });

  // A failed load showed "No compatible characters available", as if the
  // player had none, and wrote the reason to the console alone.
  it('says the characters could not be loaded, and why', async () => {
    listCharacters.mockRejectedValue({ response: { status: 429, data: { message: 'Too many requests, please slow down' } } });
    render(<InvitationModal invitation={invitationTo(GameSystem.FIFTH_EDITION)} onClose={vi.fn()} onAccept={vi.fn()} onDecline={vi.fn()} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Your characters could not be loaded: Too many requests, please slow down');
    expect(screen.queryByText('No compatible characters available')).toBeNull();
  });

  // It named the campaign's owner, who no longer runs a game handed over.
  it('names the member who runs the campaign as its GM', async () => {
    const handedOver = invitationTo(GameSystem.FIFTH_EDITION);
    handedOver.campaign = { ...handedOver.campaign!, owner: { displayName: 'Olwen the Owner' }, gm: { displayName: 'Dara the GM' } };
    render(<InvitationModal invitation={handedOver} onClose={vi.fn()} onAccept={vi.fn()} onDecline={vi.fn()} />);
    expect(await screen.findByText('Dara the GM')).toBeTruthy();
    expect(screen.queryByText('Olwen the Owner')).toBeNull();
  });
});
