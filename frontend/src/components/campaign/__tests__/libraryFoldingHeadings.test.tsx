/**
 * A screen reader says whether a folding heading in the two libraries is open.
 *
 * Filters, Favorites, Advanced Stats, a template's row, Stat Block and the
 * headings inside it showed it by an arrow alone, with nothing to say they
 * fold. Each now has aria-expanded, and names the part it opens.
 */

import { describe, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CreatureTemplate, TokenTemplate } from '@/types';
import { TokenType, TokenDisposition } from '@/types';
import { waitForDialogFocus } from '@/test/dialogFocus';
import { expectFolds } from '@/test/foldingHeading';
import CreatureLibrary from '../CreatureLibrary';
import TokenTemplateLibrary from '../TokenTemplateLibrary';

vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ campaign: { id: 'campaign-1', gameSystem: null }, currentMap: null, viewedMap: null }),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));
vi.mock('@/hooks/queries', () => ({ useServerConfigQuery: () => ({ data: undefined }) }));
vi.mock('@/components/assets/AssetPicker', () => ({ default: () => null }));

const api = vi.hoisted(() => ({
  listCreatures: vi.fn(),
  getSeedStatus: vi.fn(),
  listCreatureFavorites: vi.fn(),
  listTokenTemplates: vi.fn(),
  listCampaigns: vi.fn(),
  storedAssetSrc: (s: string) => s,
}));
vi.mock('@/services/api', () => ({ api, default: api }));

const stored = { imageUrl: null, size: { width: 1, height: 1 }, displayMode: 'pog' as const, campaignId: 'campaign-1', createdById: null, createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
const bat: CreatureTemplate = {
  ...stored, id: 'c1', name: 'Boss Bat', gameSystem: null, source: 'custom', challengeRating: '1', creatureType: null, alignment: null,
  statBlock: { ac: 12, speed: '30 ft.', abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } }, disposition: TokenDisposition.HOSTILE,
};
const guard: TokenTemplate = {
  ...stored, id: 't1', name: 'Gate Guard', type: TokenType.NPC, disposition: TokenDisposition.NEUTRAL, notes: null, hp: null,
  showHpBar: false, statBlock: null, sightRadius: null,
};

beforeEach(() => {
  api.listCreatures.mockResolvedValue({ creatures: [], total: 0 });
  api.getSeedStatus.mockResolvedValue({ srdCount: 1 });
  api.listCreatureFavorites.mockResolvedValue({ favoriteIds: ['c1'], creatures: [bat] });
  api.listTokenTemplates.mockResolvedValue({ templates: [guard], total: 1, limit: 100, offset: 0 });
  api.listCampaigns.mockResolvedValue({ campaigns: [] });
});

describe('the Creature Library', () => {
  beforeEach(async () => {
    render(<CreatureLibrary isOpen onClose={() => {}} />);
    await waitForDialogFocus();
    await screen.findByText('Boss Bat');
  });

  it('says so of Filters', () => expectFolds('Filters', () => screen.getByRole('combobox', { name: 'Source filter' }), false));
  it('says so of Favorites', () => expectFolds(/^Favorites/, () => screen.getByText('Boss Bat'), true));
  it("says so of a creature's row", () => expectFolds(/^B\s*Boss Bat/, () => screen.getByTitle('Edit creature'), false));
  it("says so of the form's Advanced Stats", async () => {
    await userEvent.click(screen.getByRole('button', { name: 'Create Custom' }));
    await expectFolds('Advanced Stats', () => screen.getByRole('textbox', { name: 'Languages' }), false);
  });
});

describe('Token Templates', () => {
  beforeEach(async () => {
    render(<TokenTemplateLibrary isOpen onClose={() => {}} />);
    await waitForDialogFocus();
    await screen.findByText('Gate Guard');
  });

  it("says so of a template's row", () => expectFolds(/^G\s*Gate Guard/, () => screen.getByTitle('Edit template'), false));
  it("says so of the form's Stat Block and the headings in it", async () => {
    await userEvent.click(screen.getByText('Gate Guard'));
    await userEvent.click(screen.getByTitle('Edit template'));
    await expectFolds(/^Stat Block/, () => screen.getByRole('button', { name: 'Clear stat block' }), false);
    await expectFolds('Core Stats', () => screen.getByRole('textbox', { name: 'Creature Type' }), true);
    await expectFolds('Ability Scores', () => screen.getByRole('spinbutton', { name: 'STR' }), true);
    await expectFolds('Defenses & Senses', () => screen.getByRole('textbox', { name: 'Languages' }), false);
    await expectFolds('Traits', () => screen.getByRole('button', { name: /^Add/ }), false);
  });
});
