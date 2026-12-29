/**
 * A control that goes as it is pressed leaves the keyboard on nothing, and Tab
 * then starts from the top of the page. It was so for the cross that empties a
 * search, on every press.
 *
 * Every page with one is found in the source and tried here, and one that draws
 * a cross of its own is found too: it is ClearSearch (components/common/).
 */

import { it, expect, vi, describe } from 'vitest';
import type { ComponentType } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import AdminPage from '@/pages/AdminPage';
import AssetLibraryPage from '@/pages/AssetLibraryPage';
import CharacterTemplatesPage from '@/pages/CharacterTemplatesPage';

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

vi.mock('@/services/api', () => {
  const api = {
    listAssets: () => Promise.resolve({ assets: [], pagination: { page: 1, limit: 25, total: 0, totalPages: 1 } }),
    adminListAllCampaigns: () => Promise.resolve({ campaigns: [] }),
    listCharacterTemplates: () => Promise.resolve({ templates: [] }),
    getAssetUrl: () => '/a', getAssetThumbnailUrl: () => '/a', getDocumentUrl: () => '/a',
  };
  return { api, default: api };
});

const sources = import.meta.glob<string>(['/src/**/*.tsx', '!/src/**/__tests__/**', '!/src/test/**'], { query: '?raw', import: 'default', eager: true });
const filesWith = (what: RegExp, but = '') => Object.entries(sources).filter(([file, source]) => file !== but && what.test(source)).map(([file]) => file).sort();

/** Each page with a cross, and how its list is reached. */
const PAGES: Record<string, { Page: ComponentType; tab?: string }> = {
  '/src/pages/AdminPage.tsx': { Page: AdminPage, tab: 'Assets' },
  '/src/pages/AssetLibraryPage.tsx': { Page: AssetLibraryPage },
  '/src/pages/CharacterTemplatesPage.tsx': { Page: CharacterTemplatesPage },
};
const withClear = filesWith(/<ClearSearch\b/);

async function open(file: string) {
  const { Page, tab } = PAGES[file];
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><Page /></MemoryRouter>
    </QueryClientProvider>
  );
  if (tab) fireEvent.click(screen.getByRole('tab', { name: tab }));
  await act(async () => { await Promise.resolve(); });
}
/** Presses with the keyboard on the button, as Enter does. */
const pressOn = (button: HTMLElement) => {
  act(() => { button.focus(); });
  fireEvent.click(button);
};

it('finds the pages with a search to clear, and tries each', () => {
  expect(withClear).toHaveLength(3);
  expect(Object.keys(PAGES).sort()).toEqual(withClear);
});

it('has no cross that empties a search but ClearSearch', () => {
  const emptiesASearch = /onClick=\{\(\) => (?:\{\s*)?set\w*(?:Search|Query|Filter)\w*\(''\)|aria-label="Clear (?:the )?(?:search|filter)/;
  expect(filesWith(emptiesASearch, '/src/components/common/ClearSearch.tsx')).toEqual([]);
});

describe.each(withClear)('%s', (file) => {
  it('has the keyboard in the search box once it is cleared', async () => {
    await open(file);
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
