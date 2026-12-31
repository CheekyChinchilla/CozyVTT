/**
 * A button of the setup wizard, pressed twice, does nothing to a step nobody
 * has seen.
 *
 * Next and Complete Setup are at one place under the steps, and a step slides
 * away before the next one comes, so the second press of a double press comes
 * before the next step, or as it fades in. The animation is the real one here:
 * the other tests of the wizard stand in for it, and there each step comes at
 * once. The clock is faked before the animation's code takes the page's frames,
 * so a test says to the millisecond when a press comes.
 */

import { it, expect, vi, beforeEach, afterAll } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { pressEnter } from '@/test/pressEnter';
import SetupWizardPage from '../SetupWizardPage';

vi.hoisted(() => { vi.useFakeTimers(); });
afterAll(() => { vi.useRealTimers(); });

vi.mock('@/contexts/ThemeContext', () => ({ useTheme: () => ({ mascotUrl: '/mascot.png' }) }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ adoptSession: vi.fn() }) }));
const setupService = vi.hoisted(() => ({ checkSetupStatus: vi.fn(), initializeSetup: vi.fn() }));
vi.mock('@/services/setup.service', () => ({ setupService, default: setupService }));

const STEPS = ['Welcome to CozyVTT!', 'Create Admin Account', 'System Configuration', 'Review & Confirm'];
/** The gaps between two presses: none, while the step before slides away, as the next one fades in, and a slow double click. */
const GAPS = [0, 150, 320, 500];

/** Lets `ms` go by, a frame at a time: React draws what an `act` brings as that ends, so one long one would bring the next step late. */
async function pass(ms: number) {
  for (let gone = 0; gone < ms; gone += 10) await act(async () => { await vi.advanceTimersByTimeAsync(10); });
}
const button = () => screen.getByRole('button', { name: /^(Next|Complete Setup)$/ });
const press = () => { fireEvent.click(button()); };
const steps = () => screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent);

/** Opens the wizard and goes to the step called `name`, one press at a time. */
async function goTo(name: string) {
  render(<MemoryRouter><SetupWizardPage /></MemoryRouter>);
  await pass(1000);
  for (const step of STEPS) {
    expect(steps()).toEqual([step]);
    if (step === 'Create Admin Account') {
      const account = {
        'Setup token': 'a-token-from-the-log', 'Display Name': 'First Admin', 'Email Address': 'admin@example.com',
        Password: 'FirstAdmin1!Cozy', 'Confirm Password': 'FirstAdmin1!Cozy',
      };
      for (const [label, value] of Object.entries(account)) fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    if (step === name) return;
    press();
    await pass(2000);
  }
}

beforeEach(() => {
  setupService.checkSetupStatus.mockReset().mockResolvedValue({ setupCompleted: false, hasUsers: false, needsSetup: true });
  setupService.initializeSetup.mockReset().mockRejectedValue(new Error('refused'));
});

it.each(STEPS.slice(0, -1).flatMap((step, at) => GAPS.map((gap) => ({ step, next: STEPS[at + 1], gap }))))(
  'goes from $step to $next and no further when pressed again $gap ms later',
  async ({ step, next, gap }) => {
    await goTo(step);

    press();
    await pass(gap);
    press();
    await pass(2000);

    expect(steps()).toEqual([next]);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(setupService.initializeSetup).not.toHaveBeenCalled();
  },
);

it('sends the setup once the review has been seen', async () => {
  await goTo('Review & Confirm');
  press();
  await pass(10);
  expect(setupService.initializeSetup).toHaveBeenCalledTimes(1);
});

// A key held down comes again every 30 ms or so, for as long as the box that has the keyboard is there.
it.each(['Password', 'Confirm Password'])('goes on by one step for an Enter held down in %s', async (label) => {
  await goTo('Create Admin Account');
  const box = screen.getByLabelText(label);
  pressEnter(box);
  for (let held = 0; held < 2000; held += 30) {
    await pass(30);
    // The button is the next step's by now, so in this one's boxes Enter has nothing to press.
    if (box.isConnected) expect(() => pressEnter(box)).toThrow('Enter does nothing here');
  }
  expect(steps()).toEqual(['System Configuration']);
  expect(setupService.initializeSetup).not.toHaveBeenCalled();
});

it('goes on by one step for an Enter held down on the button', async () => {
  await goTo('System Configuration');
  expect(fireEvent.keyDown(button(), { key: 'Enter' })).toBe(true);
  expect(fireEvent.keyDown(button(), { key: 'Enter', repeat: true })).toBe(false);
});
