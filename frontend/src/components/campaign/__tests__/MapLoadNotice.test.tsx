/**
 * The notice over a map the page gave up reading: it says so, and its button
 * has the page read the map again.
 */

import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useGameStore } from '@/stores/gameStore';

const h = vi.hoisted(() => ({ readMapAgain: vi.fn(), showToast: vi.fn() }));
vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => ({ readMapAgain: h.readMapAgain }) }));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast: h.showToast }) }));

import MapLoadNotice from '../MapLoadNotice';

const store = () => useGameStore.getState();
const button = () => screen.queryByRole('button', { name: 'Try again' });

beforeEach(() => {
  store().clearGameState();
  h.readMapAgain.mockReset().mockResolvedValue(undefined);
  h.showToast.mockReset();
});

it('says nothing of a map that was read', () => {
  render(<MapLoadNotice />);
  act(() => { store().setTokens([], 'crypt'); });
  expect(screen.getByRole('alert')).toBeEmptyDOMElement();
});

it('says that the map could not be loaded, until it comes', () => {
  render(<MapLoadNotice />);
  act(() => { store().tokensNotRead('crypt'); });
  expect(screen.getByRole('alert')).toHaveTextContent('The map could not be loaded in full, so tokens may be missing or out of place.');
  act(() => { store().setTokens([], 'crypt'); });
  expect(button()).toBeNull();
});

it('has it read again, and puts the keyboard on the map once it was', async () => {
  render(<><MapLoadNotice /><div role="application" aria-label="Map" tabIndex={-1} /></>);
  act(() => { store().tokensNotRead('crypt'); });
  button()?.focus();
  h.readMapAgain.mockImplementation(() => { store().setTokens([], 'crypt'); return Promise.resolve(); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); await Promise.resolve(); });
  expect(h.readMapAgain).toHaveBeenCalledTimes(1);
  expect(button()).toBeNull();
  expect(screen.getByRole('application')).toHaveFocus();
  expect(h.showToast).not.toHaveBeenCalled();
});

it('stays, and says so, where it still could not be', async () => {
  render(<MapLoadNotice />);
  act(() => { store().tokensNotRead('crypt'); });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); await Promise.resolve(); });
  expect(h.showToast).toHaveBeenCalledWith(expect.stringContaining('still could not be loaded'), 'error');
  expect(button()).toBeEnabled();
});
