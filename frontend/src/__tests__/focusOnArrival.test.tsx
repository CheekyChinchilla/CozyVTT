/**
 * Where the keyboard is on a page the person arrives at.
 *
 * Every move between pages took away the control that had the focus and left
 * it on nothing, a page changed for the person included: removed from a
 * campaign, they were on the dashboard with nothing read out and Tab at the
 * top. One hook, drawn once by the app, puts it on the page's title, so every
 * page the app has needs one.
 */
import ts from 'typescript';
import { lazy, Suspense, type ComponentType } from 'react';
import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Navigate, Route, Routes, useNavigate } from 'react-router';
import AppRouter from '@/AppRouter';
import { useFocusOnArrival } from '@/hooks/useFocusOnArrival';
import { historySettles } from '@/test/leavingAPage';
import { SOURCES } from '@/test/caughtErrors';
import { parsed } from '@/test/nestedColours';
import appSource from '@/App.tsx?raw';

const sources = import.meta.glob<string>(['/src/pages/**/*.tsx', '/src/components/campaign/**/*.tsx', '!/src/**/__tests__/**'], { query: '?raw', import: 'default', eager: true });

let go: ReturnType<typeof useNavigate>;
function Watch() {
  useFocusOnArrival();
  go = useNavigate();
  return null;
}
let arrivePage: () => void;
function start(path = '/dashboard') {
  window.history.pushState({}, '', path);
  const Slow = lazy(() => new Promise<{ default: ComponentType }>((resolve) => {
    arrivePage = () => resolve({ default: () => <h1>Slow page</h1> });
  }));
  // Keyed, since each page of the app is a component of its own.
  return render(
    <AppRouter>
      <Watch />
      <Suspense fallback={<p>Loading page</p>}>
        <Routes>
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<main key="dashboard"><h1>Dashboard</h1><button type="button" onClick={() => go('/slow')}>Go</button></main>} />
          <Route path="/campaign" element={<main key="campaign"><h1>Campaign</h1><button type="button">Roll</button></main>} />
          <Route path="/form" element={<main key="form"><h1>Sign in</h1><input aria-label="Email" autoFocus /></main>} />
          <Route path="/refused" element={<Navigate to="/dashboard" replace />} />
          <Route path="/slow" element={<Slow />} />
        </Routes>
      </Suspense>
    </AppRouter>
  );
}
const title = (name: string) => screen.getByRole('heading', { name });
const aWhile = () => act(() => new Promise((resolve) => { setTimeout(resolve, 80); }));

beforeEach(() => { vi.restoreAllMocks(); });
afterEach(async () => {
  cleanup();
  await act(historySettles);
});

it('is on the title of a page changed for the person', async () => {
  start('/campaign');
  await aWhile();
  screen.getByRole('button', { name: 'Roll' }).focus();
  act(() => { void go('/dashboard', { replace: true }); });
  await waitFor(() => expect(title('Dashboard')).toHaveFocus());
  // An address that sends the person on to another page.
  act(() => { void go('/campaign'); });
  await waitFor(() => expect(title('Campaign')).toHaveFocus());
  act(() => { void go('/refused'); });
  await waitFor(() => expect(title('Dashboard')).toHaveFocus());
});

it('is on the title of a page that was still loading, once it is drawn', async () => {
  start();
  await aWhile();
  const button = screen.getByRole('button', { name: 'Go' });
  button.focus();
  fireEvent.click(button);
  await screen.findByText('Loading page');
  await act(async () => arrivePage());
  await waitFor(() => expect(title('Slow page')).toHaveFocus());
});

it('stays where the page puts it, and where the person has gone meanwhile', async () => {
  start();
  await aWhile();
  act(() => { void go('/form'); });
  await aWhile();
  expect(screen.getByLabelText('Email')).toHaveFocus();

  act(() => { void go('/dashboard'); });
  fireEvent.keyDown(document.body, { key: 'Tab' });
  await aWhile();
  expect(document.body).toHaveFocus();
});

it('is left to the browser on the page it loaded', async () => {
  start();
  await screen.findByRole('heading', { name: 'Dashboard' });
  await aWhile();
  expect(document.body).toHaveFocus();
});

it.each(['/', '/refused'])('is on the title of the page %s sent the person on to, though it drew none itself', async (address) => {
  start(address);
  await waitFor(() => expect(title('Dashboard')).toHaveFocus());
});

it('has a title to go to on every page, and is watched by the app', () => {
  expect(appSource).toContain('<FocusOnArrival />');
  const pages = [...appSource.matchAll(/lazy\(\(\) => import\('@(\/pages\/[^']+)'\)\)/g)].map(([, page]) => `/src${page}.tsx`);
  expect(pages.length).toBeGreaterThan(15);
  // The table's title is in the header of each layout.
  const drawnBy: Record<string, string[]> = {
    '/src/pages/CampaignPage.tsx': ['/src/components/campaign/DesktopTable.tsx', '/src/components/campaign/compact/CompactHeader.tsx'],
  };
  expect(pages.flatMap((page) => drawnBy[page] ?? [page]).filter((file) => !/<h1\b/.test(sources[file] ?? ''))).toEqual([]);
});

it('has a title in all that a page may show, a refusal in its place included', () => {
  const files = Object.entries(SOURCES).filter(([path]) => path.endsWith('.tsx'));
  /** The files a part of the app is written in, by its name. */
  const writtenIn = (name: string) => files.filter(([path]) => path.endsWith(`/${name}.tsx`)).map(([, source]) => source);
  const pages: { at: string; page: string }[] = [];
  for (const [path, source] of files.filter(([, text]) => text.includes('<main'))) {
    const file = parsed(source);
    // The whole of what is drawn with it: a title may stand in the header over it.
    const look = (node: ts.Node, whole: ts.Node | null): void => {
      const drawn = whole ?? (ts.isJsxElement(node) || ts.isJsxFragment(node) ? node : null);
      if (drawn && ts.isJsxOpeningElement(node) && node.tagName.getText(file) === 'main') {
        pages.push({ at: `${path}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`, page: drawn.getText(file) });
      }
      ts.forEachChild(node, (inner) => look(inner, drawn));
    };
    look(file, null);
  }
  expect(pages.length).toBeGreaterThan(20);
  const untitled = pages.filter(({ page }) => {
    const parts = [...page.matchAll(/<([A-Z]\w+)/g)].flatMap(([, name]) => writtenIn(name));
    return ![page, ...parts].some((source) => /<h1\b/.test(source));
  });
  // Drawn while the page loads: the focus waits for the title that comes after.
  const isLoading = (page: string) => /Skeleton\b|animate-spin/.test(page) && !page.includes('<button') && !page.includes('<Button');
  expect(untitled.filter(({ page }) => !isLoading(page)).map(({ at }) => at)).toEqual([]);
});
