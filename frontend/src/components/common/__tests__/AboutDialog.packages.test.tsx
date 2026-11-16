/**
 * About CozyVTT and the game systems an administrator installed: signed in,
 * each package the server lists has its notice shown after CozyVTT's own
 * credits, as the package gives it and as text only; signed out, the page
 * holds no list, so only the built-in systems' credits are shown.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ListedGameSystem } from '@/types';
import { clearInstalledSystems } from '@/game-systems/installedSystems';
import { GAME_CONTENT_NOTICES } from '@/game-systems/registry';
import { BUILT_IN_ROWS, exampleRow } from '@/test/examplePackage';
import { waitForDialogFocus } from '@/test/dialogFocus';

const auth = vi.hoisted(() => ({ authenticated: true }));
const listGameSystems = vi.hoisted(() => vi.fn());
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@/services/api', () => {
  const api = { listGameSystems: () => listGameSystems() };
  return { default: api, api };
});

import { AboutButton } from '../AboutDialog';
import { InstalledSystemsBridge } from '@/contexts/InstalledSystemsBridge';

const BUILT_IN_NAMES = GAME_CONTENT_NOTICES.map(({ system }) => system);

const SECOND: ListedGameSystem = exampleRow({
  id: 'tide-and-tallow',
  name: 'Tide and Tallow',
  checksum: 'b'.repeat(64),
  licence: { name: 'CC-BY-4.0', notice: 'Tide and Tallow, by an invented studio.\nShared under CC-BY-4.0.' },
});

/** The name of each part of the window, in the order they are shown. */
const partNames = (dialog: HTMLElement) =>
  within(dialog).getAllByRole('region').map((region) => {
    const heading = document.getElementById(region.getAttribute('aria-labelledby') ?? '');
    return heading?.textContent ?? '';
  });

beforeEach(() => {
  auth.authenticated = true;
  listGameSystems.mockReset().mockResolvedValue([...BUILT_IN_ROWS, exampleRow(), SECOND]);
});
afterEach(() => clearInstalledSystems());

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const page = () => (
    <QueryClientProvider client={client}>
      <InstalledSystemsBridge />
      <AboutButton />
    </QueryClientProvider>
  );
  const view = render(page());
  return { rerender: () => view.rerender(page()) };
}

async function openAbout() {
  await userEvent.click(screen.getByRole('button', { name: 'About CozyVTT' }));
  return waitForDialogFocus(screen.getByRole('dialog', { name: 'About CozyVTT' }));
}

describe('About CozyVTT with installed game systems', () => {
  it("signed in with two packages, shows five systems' notices: the three built-in, then the two packages", async () => {
    renderPage();
    await waitFor(() => expect(listGameSystems).toHaveBeenCalled());
    const dialog = await openAbout();

    await waitFor(() => expect(partNames(dialog)).toEqual([
      ...BUILT_IN_NAMES,
      "CozyVTT's own material",
      'Installed game systems',
      'Brine & Bellows',
      'Tide and Tallow',
    ]));
    const installed = within(dialog).getByRole('region', { name: 'Installed game systems' });
    expect(within(installed).getByText(/installed on this server by its administrators/)).toBeInTheDocument();
    const first = within(installed).getByRole('region', { name: 'Brine & Bellows' });
    expect(within(first).getByText(exampleRow().licence?.notice ?? '')).toBeInTheDocument();
    // The line break the package wrote is kept.
    const second = within(installed).getByRole('region', { name: 'Tide and Tallow' });
    const notice = within(second).getByText((_, element) => element?.tagName === 'P' && element.textContent === SECOND.licence?.notice);
    expect(notice).toHaveClass('whitespace-pre-wrap');
  });

  it("signed out, shows the three built-in systems' notices and no installed one", async () => {
    const page = renderPage();
    const dialog = await openAbout();
    await waitFor(() => expect(within(dialog).getByRole('region', { name: 'Tide and Tallow' })).toBeInTheDocument());

    auth.authenticated = false;
    page.rerender();

    await waitFor(() => expect(partNames(dialog)).toEqual([...BUILT_IN_NAMES, "CozyVTT's own material"]));
    expect(within(dialog).queryByText(/installed on this server/)).not.toBeInTheDocument();
  });

  it('shows markup in a package notice as text, with no element or link made from it', async () => {
    const markup = '<b>Bold</b> <a href="https://example.com/x">link</a> <img src=x onerror="alert(1)"> **strong** [text](https://example.com/y)';
    listGameSystems.mockResolvedValue([...BUILT_IN_ROWS, exampleRow({ licence: { name: 'Custom', notice: markup } })]);
    renderPage();
    const dialog = await openAbout();

    const part = await within(dialog).findByRole('region', { name: 'Brine & Bellows' });
    expect(within(part).getByText(markup)).toBeInTheDocument();
    expect(part.querySelector('b, a, img, strong')).toBeNull();
    expect(within(part).queryByRole('link')).not.toBeInTheDocument();
  });

  it('lists a package that gives no notice by its name and its licence name', async () => {
    listGameSystems.mockResolvedValue([...BUILT_IN_ROWS, exampleRow({ licence: { name: 'Free to share', notice: null } })]);
    renderPage();
    const dialog = await openAbout();

    const part = await within(dialog).findByRole('region', { name: 'Brine & Bellows' });
    expect(within(part).getByText('Licence: Free to share')).toBeInTheDocument();
    expect(part.querySelectorAll('p')).toHaveLength(1);
  });

});
