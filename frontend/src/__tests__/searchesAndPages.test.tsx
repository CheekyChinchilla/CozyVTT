/**
 * A control that goes, or turns off, as it is pressed leaves the keyboard on
 * nothing, and Tab then starts from the top of the page. It was so for the
 * cross that empties a search, on every press, and for Next and Previous at
 * the last page and the first.
 * Both are ClearSearch and Pager (components/common/).
 */

import { it, expect, vi, describe, beforeEach } from 'vitest';
import type { ComponentType } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AdminPage from '@/pages/AdminPage';
import AssetLibraryPage from '@/pages/AssetLibraryPage';
import CharacterTemplatesPage from '@/pages/CharacterTemplatesPage';
import DocumentsPage from '@/pages/DocumentsPage';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1', displayName: 'Root', platformRole: 'ADMIN' } }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: () => '' }) }));
vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ refreshAppearance: vi.fn() }) }));
vi.mock('@/services/liveConnectionCheck', () => ({ checkLiveConnection: () => () => undefined }));
vi.mock('@/services/admin.service', () => ({
  adminService: {
    getStats: () => Promise.resolve({ assetBreakdown: [], totalStorageBytes: 0 }),
    getHealth: () => Promise.reject(new Error('not asked')),
    getUsers: () => Promise.resolve([]),
    getConfig: () => Promise.resolve({ smtp: { configured: false } }),
  },
}));
vi.mock('@/components/assets/AssetUploadModal', () => ({ default: () => null }));
vi.mock('@/services/campaign.service', () => ({ default: { getCampaigns: () => Promise.resolve([]) } }));

const h = vi.hoisted(() => ({ waiting: [] as Array<() => void>, held: false }));
const PAGES_IN_ALL = 3;
vi.mock('@/services/api', () => {
  const api = {
    listAssets: ({ page = 1, limit = 25 }: { page?: number; limit?: number }) => new Promise((resolve) => {
      const answer = () => resolve({
        assets: [{
          id: `a-${page}`, type: 'DOCUMENT', scope: 'USER', uploadedById: 'u1', campaignId: null, campaign: null, uploadedBy: { id: 'u1', displayName: 'Root' },
          filename: 'a.md', originalName: 'a.md', mimeType: 'text/markdown', fileSize: 1, name: `Asset on page ${page}`, description: null, tags: [], createdAt: '2026-01-01T00:00:00.000Z',
        }],
        pagination: { page, limit, total: limit * PAGES_IN_ALL, totalPages: PAGES_IN_ALL },
      });
      if (h.held) h.waiting.push(answer);
      else answer();
    }),
    adminListAllCampaigns: () => Promise.resolve({ campaigns: [] }),
    listCharacterTemplates: () => Promise.resolve({ templates: [] }),
    getAssetUrl: () => '/a', getAssetThumbnailUrl: () => '/a', getDocumentUrl: () => '/a',
  };
  return { api, default: api };
});

/** The pages with a search to clear or pages to turn, and the tab the list is under. */
const PAGES: Record<string, { Page: ComponentType; tab?: string }> = {
  'the Admin Panel': { Page: AdminPage, tab: 'Assets' },
  'the Asset Library': { Page: AssetLibraryPage },
  'Character Templates': { Page: CharacterTemplatesPage },
  Documents: { Page: DocumentsPage },
};

beforeEach(() => {
  h.waiting = [];
  h.held = false;
});

async function open(page: string) {
  const { Page, tab } = PAGES[page];
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><Page /></MemoryRouter>
    </QueryClientProvider>
  );
  if (tab) fireEvent.click(screen.getByRole('tab', { name: tab }));
  await act(async () => { await Promise.resolve(); });
}
const answered = () => act(async () => { h.waiting.splice(0).forEach((answer) => answer()); await Promise.resolve(); });
const arrow = (name: string) => screen.getByRole('button', { name });
/** Presses with the keyboard on the button, as Enter does. */
const pressOn = (button: HTMLElement) => {
  act(() => { button.focus(); });
  fireEvent.click(button);
};

describe.each(['the Admin Panel', 'the Asset Library', 'Character Templates'])('%s', (page) => {
  it('has the keyboard in the search box once it is cleared', async () => {
    await open(page);
    // The box the cross is drawn beside: a page may search more than one list.
    const boxes = screen.getAllByPlaceholderText(/search|name or tag/i);
    fireEvent.change(boxes[boxes.length - 1], { target: { value: 'cave' } });
    const cross = await screen.findByRole('button', { name: 'Clear search' });
    pressOn(cross);

    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
    expect(boxes[boxes.length - 1]).toHaveFocus();
    expect(boxes[boxes.length - 1]).toHaveValue('');
  });
});

describe.each(['the Admin Panel', 'the Asset Library', 'Documents'])('%s', (page) => {
  it('keeps the keyboard on the arrows from the first page to the last and back', async () => {
    await open(page);
    await screen.findByText('Page 1 of 3');
    expect(arrow('Previous page')).toBeDisabled();
    h.held = true;

    pressOn(arrow('Next page'));
    // While the page is read, and once it has come.
    expect(arrow('Next page')).toHaveFocus();
    await waitFor(() => expect(h.waiting).not.toHaveLength(0));
    expect(arrow('Next page')).toHaveFocus();
    await answered();
    expect(arrow('Next page')).toHaveFocus();

    pressOn(arrow('Next page'));
    expect(screen.getByText('Page 3 of 3')).toBeInTheDocument();
    expect(arrow('Next page')).toBeDisabled();
    expect(arrow('Previous page')).toHaveFocus();
    await answered();
    expect(arrow('Previous page')).toHaveFocus();

    pressOn(arrow('Previous page'));
    expect(arrow('Previous page')).toHaveFocus();
    pressOn(arrow('Previous page'));
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
    expect(arrow('Next page')).toHaveFocus();
    await answered();
  });
});

it('turns one page a press, with Enter held down', async () => {
  await open('Documents');
  const next = await screen.findByRole('button', { name: 'Next page' });
  expect(fireEvent.keyDown(next, { key: 'Enter' })).toBe(true);
  expect(fireEvent.keyDown(next, { key: 'Enter', repeat: true })).toBe(false);
});
