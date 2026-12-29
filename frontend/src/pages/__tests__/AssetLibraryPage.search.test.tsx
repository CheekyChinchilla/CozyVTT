/**
 * The Asset Library's search and sort cover the whole library.
 *
 * They ran in the browser on the one page of 24 the server had sent, so an
 * asset on another page could not be found and Sort by Name sorted 24. Both
 * now go to the server, from the first page. The tag chips still come from
 * the page on screen, and say so.
 */
import { it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { Asset } from '@/types';
import { AssetScope, AssetType } from '@/types';
import { watchRowDraws } from '@/test/rowDraws';
import AssetLibraryPage from '../AssetLibraryPage';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1', platformRole: 'USER', globalAssetManager: false } }),
}));

const cave: Asset = {
  id: 'a1', type: AssetType.MAP, scope: AssetScope.USER, uploadedById: 'u1', campaignId: null,
  filename: 'a1.png', originalName: 'cave.png', mimeType: 'image/png', fileSize: 2048,
  name: 'Cave', description: null, tags: ['underground'], createdAt: '2026-01-01T00:00:00.000Z', canChange: true,
};

const asked = vi.hoisted(() => ({ params: [] as Array<Record<string, unknown>>, assets: null as unknown[] | null }));
vi.mock('@/hooks/queries', () => ({
  useAssetsQuery: (params: Record<string, unknown>) => {
    asked.params.push(params);
    return { data: { assets: asked.assets ?? [cave], pagination: { page: 1, limit: 24, total: 60, totalPages: 3 } }, isPending: false, isError: false };
  },
}));
vi.mock('@/components/assets/AssetUploadModal', () => ({ default: () => null }));
vi.mock('@/services/campaign.service', () => ({ default: { getCampaigns: () => Promise.resolve([]) } }));
vi.mock('@/services/api', () => {
  const api = {
    getAssetUrl: (id: string, dir: string) => `/api/assets/${dir}/${id}`,
    getAssetThumbnailUrl: (id: string, dir: string) => `/api/assets/${dir}/${id}/thumbnail`,
  };
  return { api, default: api };
});

beforeEach(() => {
  asked.params = [];
  asked.assets = null;
});

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <AssetLibraryPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const lastAsked = () => asked.params[asked.params.length - 1];

it('says whose assets are shown', async () => {
  renderPage();
  const pressed = () => within(screen.getByRole('group', { name: 'Whose assets' })).getAllByRole('button', { pressed: true }).map((button) => button.textContent);
  expect(pressed()).toEqual(['All Assets']);
  expect(screen.getByRole('button', { name: 'All Assets' })).toHaveClass('border', 'border-brand-ink');
  await userEvent.click(screen.getByRole('button', { name: 'Personal' }));
  expect(pressed()).toEqual(['Personal']);
});

it('sends the search to the server, from the first page', async () => {
  renderPage();
  await userEvent.click(screen.getByRole('button', { name: /next/i }));
  await waitFor(() => expect(lastAsked()).toMatchObject({ page: 2 }));

  await userEvent.type(screen.getByRole('searchbox'), 'dragon');

  await waitFor(() => expect(lastAsked()).toMatchObject({ search: 'dragon', page: 1 }));
  // The page shows what the server found; it does not search it again.
  expect(screen.getByText('Cave')).toBeInTheDocument();
});

it('sends the sort to the server', async () => {
  renderPage();
  await userEvent.selectOptions(screen.getByDisplayValue('Sort by Date'), 'name');
  await waitFor(() => expect(lastAsked()).toMatchObject({ sort: 'name', page: 1 }));
});

it('says the tag chips are the tags on this page', () => {
  renderPage();
  expect(screen.getByText('Tags on this page:')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'underground' })).toBeInTheDocument();
});

// A picked tag showed by its colour alone.
it('says which tag chips are picked', async () => {
  renderPage();
  const chip = screen.getByRole('button', { name: 'underground' });
  expect(chip).toHaveAttribute('aria-pressed', 'false');

  await userEvent.click(chip);

  expect(chip).toHaveAttribute('aria-pressed', 'true');
});

// Neither list had a name.
it('names the type filter and the sort list', () => {
  renderPage();
  expect(screen.getByRole('combobox', { name: 'Type filter' })).toHaveValue('all');
  expect(screen.getByRole('combobox', { name: 'Sort order' })).toHaveValue('date');
});

// "Search by name or tag..." was cut off in the width the filters leave it.
it('says in a few words what its search looks through', () => {
  renderPage();
  expect(screen.getByRole('searchbox', { name: 'Search assets' })).toHaveAttribute('placeholder', 'Name or tag');
});

// Between 1024 and 1240 pixels the box had 2 pixels for words, its picture
// fell below it and the lists beside it stood as tall as the scope buttons.
it('keeps the width its hint needs, and has the filters under it where a row has no room for all', () => {
  renderPage();
  const box = screen.getByRole('searchbox').parentElement;
  expect(box).toHaveClass('lg:grow', 'lg:basis-56');
  expect(box?.parentElement).toHaveClass('lg:flex-row', 'lg:flex-wrap', 'lg:items-center');
  // The two lists and the view go under it together.
  const filters = screen.getByRole('combobox', { name: 'Type filter' }).parentElement;
  expect(filters?.parentElement).toBe(box?.parentElement);
  expect(filters).toContainElement(screen.getByRole('combobox', { name: 'Sort order' }));
  expect(filters).toContainElement(screen.getByRole('group', { name: 'View mode' }));
  expect(filters).toHaveClass('lg:items-center');
});

// Every card was drawn again at each letter, and as any dialog opened.
it('draws no card again for a letter in the search box', () => {
  const assets = Array.from({ length: 24 }, (_, i): Asset => ({ ...cave, id: `a${i}`, name: `Cave ${i}` }));
  const drawn = watchRowDraws(assets, 'fileSize');
  asked.assets = assets;
  renderPage();
  expect(drawn()).toBe(24);

  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'd' } });
  expect(drawn()).toBe(0);
});

it('opens the details of the card pressed', async () => {
  asked.assets = [cave, { ...cave, id: 'a2', name: 'Bridge' }];
  renderPage();
  fireEvent.click(screen.getByRole('button', { name: 'View Bridge' }));
  expect(await screen.findByRole('dialog', { name: /Bridge/ })).toBeInTheDocument();
});
