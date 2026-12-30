/**
 * A campaign's card says your role in it in a pill at its corner. The pill has
 * the role's tint, edge and words together: the tint was behind the word alone,
 * a box inside a clear pill with an edge of the default grey.
 */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { CampaignRole, CampaignStatus, type Campaign } from '@/types';
import CampaignCard from '../CampaignCard';

const campaign: Campaign = {
  id: 'c-1', name: 'The Drowned Bell', description: null, ownerId: 'u-1', gameSystem: null, status: CampaignStatus.ACTIVE, currentMapId: null, vibeSettings: { periods: [] }, currentVibe: null,
  spiritLayerEnabled: false, spiritLayerStyle: 'ethereal', chatCooldownEnabled: false, chatCooldownSeconds: 0, playersMayDraw: true,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z', lastPlayedAt: null, memberships: [],
};

describe('the role on a campaign\'s card', () => {
  it.each([
    [CampaignRole.GM, 'GM', ['bg-moss-green/15', 'text-brand-ink', 'border-moss-green/40']],
    [CampaignRole.PLAYER, 'Player', ['bg-spirit-purple/15', 'text-spirit-ink', 'border-spirit-purple/40']],
    [CampaignRole.SPECTATOR, 'Spectator', ['bg-warm-amber/15', 'text-accent-ink', 'border-warm-amber/40']],
  ])('is one pill in the colours of %s, its icon and edge with it', (role, words, classes) => {
    render(<CampaignCard campaign={campaign} called={campaign.name} userRole={role} />, { wrapper: MemoryRouter });

    // Its own words only: "GM:" is on the card as well, for who runs the campaign.
    const word = screen.getByText(words);
    const pill = word.parentElement;
    expect(pill).toHaveClass('rounded-full', 'border', ...classes);
    expect(pill?.querySelector('svg')).not.toBeNull();
    expect(word.className).toBe('');
  });
});
