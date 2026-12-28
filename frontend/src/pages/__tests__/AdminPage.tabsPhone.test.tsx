/**
 * The Admin Panel's seven tabs need about 820 px, and the row never wrapped,
 * so on a phone every tab's page scrolled sideways. Below 1024 px the row now
 * scrolls in its own strip, the open tab kept in view, and on a touch screen
 * each tab is at least 44 px tall. A long name in the header breaks.
 */
import { it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import AdminPage from '../AdminPage';
import { keepFocusInView } from '@/utils/focusInView';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'admin-1', displayName: 'Root', platformRole: 'ADMIN' } }),
}));
vi.mock('@/contexts/ToastContext', () => ({
  useToast: () => ({ showToast: vi.fn() }),
}));
vi.mock('@/contexts/ThemeContext', () => ({
  useTheme: () => ({ refreshAppearance: vi.fn() }),
}));

// Each tab's data never arrives: only the row of tabs is under test.
const pending = () => new Promise<never>(() => {});
const adminService = vi.hoisted(() => ({
  getStats: vi.fn(),
  getHealth: vi.fn(),
  getActivity: vi.fn(),
  getUsers: vi.fn(),
  getConfig: vi.fn(),
  listBackups: vi.fn(),
}));
vi.mock('@/services/admin.service', () => ({ adminService }));
vi.mock('@/services/api', () => ({
  api: { listAssets: () => new Promise<never>(() => {}), adminListAllCampaigns: () => new Promise<never>(() => {}) },
  default: {},
}));

beforeEach(() => {
  vi.clearAllMocks();
  adminService.getStats.mockImplementation(pending);
  adminService.getHealth.mockImplementation(pending);
  adminService.getActivity.mockImplementation(pending);
  adminService.getUsers.mockImplementation(pending);
  adminService.getConfig.mockImplementation(pending);
  adminService.listBackups.mockImplementation(pending);
});

const classes = (el: Element) => el.className.split(/\s+/);

const renderPage = () =>
  render(
    <MemoryRouter>
      <AdminPage />
    </MemoryRouter>
  );

it('scrolls the row of tabs in its own strip below 1024 px, so the page does not', () => {
  renderPage();
  const strip = screen.getByRole('tablist', { name: 'Admin tabs' });
  expect(classes(strip)).toEqual(expect.arrayContaining(['max-lg:overflow-x-auto']));
  // From 1024 px up all seven fit, and the row is as it was.
  expect(classes(strip)).not.toContain('overflow-x-auto');
  for (const tab of screen.getAllByRole('tab')) expect(classes(tab)).toContain('shrink-0');
});

// Drawn over the foot of the row, it lay on the ring of the open tab.
it('shows no scrollbar in the strip, as the tool rows on a phone show none', () => {
  renderPage();
  expect(classes(screen.getByRole('tablist', { name: 'Admin tabs' }))).toContain('max-lg:[scrollbar-width:none]');
});

it('wraps the row from 1024 px, so eight tabs in a narrow window never widen the page', () => {
  renderPage();
  expect(classes(screen.getByRole('tablist', { name: 'Admin tabs' }))).toContain('lg:flex-wrap');
});

it('makes every tab at least 44 px tall where the pointer is a finger', () => {
  renderPage();
  for (const tab of screen.getAllByRole('tab')) expect(classes(tab)).toContain('pointer-coarse:min-h-11');
});

it('scrolls the strip to show a tab opened past its edge, and back for one before it', () => {
  renderPage();
  const strip = screen.getByRole('tablist', { name: 'Admin tabs' });
  const tabs = screen.getAllByRole('tab');

  // A phone 360 px wide: the strip shows 0 to 360, the tabs 120 px apart.
  let scrollLeft = 0;
  Object.defineProperty(strip, 'scrollLeft', { get: () => scrollLeft, set: (v: number) => { scrollLeft = v; }, configurable: true });
  const rect = (left: number, width: number) => ({ left, right: left + width, top: 0, bottom: 40, width, height: 40, x: left, y: 0, toJSON: () => ({}) });
  vi.spyOn(strip, 'getBoundingClientRect').mockImplementation(() => rect(0, 360));
  tabs.forEach((tab, i) => vi.spyOn(tab, 'getBoundingClientRect').mockImplementation(() => rect(i * 120 - scrollLeft, 110)));

  fireEvent.click(screen.getByRole('tab', { name: 'Activity' }));
  expect(screen.getByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true');
  // Activity is the seventh, 720 to 830: the strip scrolls 470 to end at it, and 6 for its ring.
  expect(scrollLeft).toBe(476);

  fireEvent.click(screen.getByRole('tab', { name: 'Users' }));
  // Users is the second, 120 to 230, which is now left of the strip.
  expect(scrollLeft).toBe(114);

  // One already in view moves nothing.
  fireEvent.click(screen.getByRole('tab', { name: 'Assets' }));
  expect(scrollLeft).toBe(114);

  // Tab from the keyboard to one half past the edge brings it into view,
  // though it is not open until it is pressed.
  strip.style.overflowX = 'auto';
  Object.defineProperty(strip, 'scrollWidth', { get: () => 960, configurable: true });
  Object.defineProperty(strip, 'clientWidth', { get: () => 360, configurable: true });
  Object.defineProperty(strip, 'offsetWidth', { get: () => 360, configurable: true });
  const stop = keepFocusInView();
  const backups = screen.getByRole('tab', { name: 'Backups' });
  fireEvent.keyDown(document.body, { key: 'Tab' });
  act(() => backups.focus());
  stop();
  expect(scrollLeft).toBe(356);
  expect(screen.getByRole('tab', { name: 'Assets' })).toHaveAttribute('aria-selected', 'true');
});

it('lets a long name after Signed in as break, so it never widens the header', () => {
  // A name of one long word, such as 30 letters, ran 90 px past a 360 px phone.
  renderPage();
  const name = screen.getByText('Root');
  expect(name.parentElement).toHaveTextContent('Signed in as Root');
  expect(classes(name.parentElement as HTMLElement)).toEqual(expect.arrayContaining(['min-w-0', 'wrap-anywhere']));
});

it('fades and marks the edge of the row past which more tabs lie, and neither edge where all fit', () => {
  // On a Pixel 10 the row stopped with Assets whole and nothing of Settings,
  // so it read as three tabs. A fade says there are more, on that side only.
  renderPage();
  const strip = screen.getByRole('tablist', { name: 'Admin tabs' });
  const fade = () => classes(strip).filter((c) => c.includes('mask-image'));
  // A chevron on each side with more, for the eye only.
  const marks = () => [...(strip.parentElement as HTMLElement).querySelectorAll(':scope > svg')].map((svg) => {
    const svgClasses = (svg.getAttribute('class') ?? '').split(/\s+/);
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svgClasses).toContain('pointer-events-none');
    return svgClasses.includes('lucide-chevron-left') ? 'left' : 'right';
  });
  let scrollLeft = 0;
  let scrollWidth = 360;
  Object.defineProperty(strip, 'scrollLeft', { get: () => scrollLeft, set: (v: number) => { scrollLeft = v; }, configurable: true });
  Object.defineProperty(strip, 'scrollWidth', { get: () => scrollWidth, configurable: true });
  Object.defineProperty(strip, 'clientWidth', { get: () => 360, configurable: true });
  const at = (left: number) => { scrollLeft = left; fireEvent.scroll(strip); };

  at(0);
  expect(fade()).toEqual([]);
  expect(marks()).toEqual([]);

  // Seven tabs, 853 px, in a 360 px strip.
  scrollWidth = 853;
  at(0);
  expect(fade()).toHaveLength(1);
  expect(fade()[0]).toMatch(/^max-lg:/);
  expect(fade()[0]).toContain('to_left');
  expect(marks()).toEqual(['right']);

  at(200);
  expect(fade()).toHaveLength(1);
  expect(fade()[0]).toMatch(/^max-lg:/);
  expect(fade()[0]).toContain('to_right');
  expect(fade()[0]).toContain('calc');
  expect(marks()).toEqual(['left', 'right']);

  at(493);
  expect(fade()).toHaveLength(1);
  expect(fade()[0]).toContain('to_right');
  expect(fade()[0]).not.toContain('calc');
  expect(marks()).toEqual(['left']);
});

// The row was tabs to a screen reader but answered no keys, and every tab was
// a stop for Tab. The open tab is the one stop now, and the arrows, Home and
// End open another, as on a sheet and the session rail.
it('is one stop for Tab, and opens another tab on an arrow, Home or End', () => {
  renderPage();
  const tab = (name: string) => screen.getByRole('tab', { name: new RegExp(name) });
  expect(tab('Dashboard')).toHaveAttribute('tabindex', '0');
  expect(tab('Users')).toHaveAttribute('tabindex', '-1');

  fireEvent.keyDown(tab('Dashboard'), { key: 'ArrowRight' });
  expect(tab('Users')).toHaveAttribute('aria-selected', 'true');
  expect(tab('Users')).toHaveFocus();
  expect(tab('Users')).toHaveAttribute('tabindex', '0');

  fireEvent.keyDown(tab('Users'), { key: 'End' });
  const all = screen.getAllByRole('tab');
  expect(all[all.length - 1]).toHaveAttribute('aria-selected', 'true');
  expect(all[all.length - 1]).toHaveFocus();

  fireEvent.keyDown(all[all.length - 1], { key: 'ArrowRight' });
  expect(all[0]).toHaveAttribute('aria-selected', 'true');
  fireEvent.keyDown(all[0], { key: 'ArrowLeft' });
  expect(all[all.length - 1]).toHaveAttribute('aria-selected', 'true');
  fireEvent.keyDown(all[all.length - 1], { key: 'Home' });
  expect(all[0]).toHaveFocus();
});

// On a Pixel 10, 360 px wide, Users' heading and its row of Invite User,
// Create User and Refresh never wrapped: the page was 433 px wide and
// scrolled sideways, and every window centred in that width ran off the
// right edge. The heading's row and the row of buttons wrap now; Backups'
// row, a heading and two buttons, is laid out the same way.
it.each([
  ['Users', 'Create User'],
  ['Backups', 'Create Backup'],
])('wraps the row of buttons on the %s tab, so it never widens the page', (tabName, buttonName) => {
  renderPage();
  fireEvent.click(screen.getByRole('tab', { name: new RegExp(tabName) }));
  const buttons = screen.getByRole('button', { name: buttonName }).parentElement as HTMLElement;
  expect(classes(buttons)).toContain('flex-wrap');
  const row = buttons.parentElement as HTMLElement;
  expect(classes(row)).toEqual(expect.arrayContaining(['flex-wrap', 'justify-between']));
  expect(row.querySelector('h2')).not.toBeNull();
});
