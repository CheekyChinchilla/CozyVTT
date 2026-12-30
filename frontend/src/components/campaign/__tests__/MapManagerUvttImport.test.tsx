/**
 * A Universal VTT import shows the server's answer, however long it takes.
 *
 * Once the upload has arrived, the server can take up to 50 seconds to
 * answer: an import waits up to 20 seconds behind other GMs' imports, then
 * runs for up to 30, and reaching either limit answers 503 with a message
 * saying which. The request used to share every request's 30-second timeout,
 * which counts the upload as well, so the page gave up first and showed only
 * "Failed to import UVTT file.", while an import already running could still
 * save the map.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { AxiosError } from 'axios';
import type { AxiosAdapter, AxiosInstance, AxiosResponse } from 'axios';
import MapManager from '../MapManager';
import { api } from '@/services/api';
import type { CampaignMap } from '@/types';

vi.mock('framer-motion', () => {
  const MotionDiv = (props: Record<string, unknown>) => {
    const { children, ...rest } = props as { children?: unknown } & Record<string, unknown>;
    const plain = Object.fromEntries(Object.entries(rest).filter(([k]) => !/^(initial|animate|exit|transition|layout|whileHover|whileTap)$/.test(k)));
    return <div {...(plain as Record<string, unknown>)}>{children as never}</div>;
  };
  return {
    useReducedMotionConfig: () => false,
    useIsPresent: () => true,
    motion: new Proxy({}, { get: () => MotionDiv }),
    AnimatePresence: ({ children }: { children?: unknown }) => <>{children as never}</>,
  };
});
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({
    campaign: { id: 'campaign-1', name: 'The Hollow Crown', currentMapId: null },
    currentMap: null,
    viewedMap: null,
    setCurrentMap: () => {},
    isPreparing: false,
    updateMap: () => {},
    showTableMap: () => {},
    openToPrepare: () => Promise.resolve(true),
    mayChangeViewedMap: () => Promise.resolve(true),
    upsertCampaignMap: () => {},
    removeCampaignMap: () => {},
  }),
}));
// Edit Map has its own tests; here it saves the map as it is.
vi.mock('../EditMapModal', () => ({
  default: ({ map, onUpdated }: { map: CampaignMap; onUpdated: (saved: CampaignMap) => void }) => (
    <button type="button" onClick={() => onUpdated(map)}>Save map</button>
  ),
}));
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket: null }) }));

const client = (api as unknown as { client: AxiosInstance }).client;

const BUSY = 'Another map import is running on the server. Try again in a minute.';
const TOO_SLOW = 'This map import took longer than 30 seconds and was stopped, so nothing was saved. Try again in a minute.';

/** What the server answers the import with, and how long after it is sent. */
let reply: { afterMs: number; status: number; data: unknown };

/**
 * The network as a browser runs it. The server answers the import after
 * `reply.afterMs`, and the map list at once. A request whose timeout is above
 * zero gives up with no answer once that time has passed, upload included.
 */
const network: AxiosAdapter = (config) => {
  const response = (status: number, data: unknown): AxiosResponse => ({ data, status, statusText: '', headers: {}, config });
  if (config.method === 'get') return Promise.resolve(response(200, { maps: [] }));
  return new Promise((resolve, reject) => {
    const timeout = config.timeout ?? 0;
    if (timeout > 0 && timeout < reply.afterMs) {
      setTimeout(() => reject(new AxiosError(`timeout of ${timeout}ms exceeded`, AxiosError.ECONNABORTED, config)), timeout);
      return;
    }
    setTimeout(() => {
      const answer = response(reply.status, reply.data);
      if (reply.status < 400) resolve(answer);
      else reject(new AxiosError(`Request failed with status code ${reply.status}`, AxiosError.ERR_BAD_RESPONSE, config, undefined, answer));
    }, reply.afterMs);
  });
};

let browserAdapter: typeof client.defaults.adapter;

beforeEach(() => {
  vi.useFakeTimers();
  browserAdapter = client.defaults.adapter;
  client.defaults.adapter = network;
});

afterEach(() => {
  client.defaults.adapter = browserAdapter;
  vi.useRealTimers();
});

/** Open the Map Library, choose a .uvtt file, and wait `ms` for the answer. */
async function importAndWait(ms: number): Promise<HTMLInputElement> {
  render(<MapManager isOpen onClose={() => {}} />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  const input = screen.getByRole('dialog', { name: 'Map Library' }).querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error('The Map Library has no file input');
  fireEvent.change(input, { target: { files: [new File(['{}'], 'cave.uvtt')] } });
  await act(() => vi.advanceTimersByTimeAsync(0));
  await act(() => vi.advanceTimersByTimeAsync(ms));
  return input;
}

describe('importing a Universal VTT file in the Map Library', () => {
  it('says what was imported in a place that is on the page already', async () => {
    const map = { id: 'map-9', name: 'Cave', width: 20, height: 20, gridSize: 70, imageUrl: null };
    reply = { afterMs: 100, status: 201, data: { map, wallCount: 3, portalCount: 0, totalSegments: 12, lightCount: 0, warnings: [] } };

    await importAndWait(0);
    // On the page before it says anything, which a screen reader needs to read it.
    const places = [...document.querySelectorAll('[aria-live="polite"]')];
    await act(() => vi.advanceTimersByTimeAsync(100));

    expect(places.filter((at) => at.textContent === 'Imported "Cave" with 12 wall segments')).toHaveLength(1);
  });

  // The busy answer comes 20 seconds after the upload, here a 25-second
  // upload; the time-limit answer up to 50 seconds after it, here a 5-second
  // upload, a full wait and a full run.
  it.each([
    ['could not start within 20 seconds', 45_000, BUSY],
    ['ran past its 30 seconds', 55_000, TOO_SLOW],
  ])('shows the server\'s message when the import %s, though it comes after 30 seconds', async (_case, afterMs, message) => {
    reply = { afterMs, status: 503, data: { error: 'Service Unavailable', message } };

    await importAndWait(afterMs);

    expect(screen.getByText(message)).toBeInTheDocument();
    expect(screen.queryByText('Failed to import UVTT file.')).not.toBeInTheDocument();
  });

  it('shows the imported map when the answer comes after 30 seconds', async () => {
    const map = { id: 'map-9', name: 'Cave', width: 20, height: 20, gridSize: 70, imageUrl: null };
    reply = { afterMs: 40_000, status: 201, data: { map, wallCount: 3, portalCount: 0, totalSegments: 12, lightCount: 0, warnings: [] } };

    await importAndWait(40_000);

    expect(screen.getByText('Imported "Cave" with 12 wall segments')).toBeInTheDocument();
    expect(screen.queryByText('Failed to import UVTT file.')).not.toBeInTheDocument();
  });

  // The line saying what was imported goes after five seconds; why the picture
  // is stretched is something to act on, so it stays until the next import.
  it('says why the picture is stretched, until another file is imported', async () => {
    const map = { id: 'map-9', name: 'Cave', width: 20, height: 20, gridSize: 70, imageUrl: null };
    const why = 'The square size this file gives does not fit its picture, so the picture is stretched across the map. You can line the grid up in Edit Map.';
    const counts = { wallCount: 3, portalCount: 0, totalSegments: 12, lightCount: 0 };
    reply = { afterMs: 100, status: 201, data: { map, ...counts, warnings: [why] } };

    const input = await importAndWait(100);
    expect(screen.getByRole('status')).toHaveTextContent(why);
    await act(() => vi.advanceTimersByTimeAsync(6_000));
    expect(screen.queryByText('Imported "Cave" with 12 wall segments')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(why);

    reply = { afterMs: 100, status: 201, data: { map, ...counts, warnings: [] } };
    fireEvent.change(input, { target: { files: [new File(['{}'], 'hall.uvtt')] } });
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(screen.getByText('Imported "Cave" with 12 wall segments')).toBeInTheDocument();
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  describe('the note on why the picture is stretched', () => {
    const WHY = 'The square size this file gives does not fit its picture, so the picture is stretched across the map. You can line the grid up in Edit Map.';
    const imported = (id: string, name: string, warnings: string[]) => {
      const map = { id, name, width: 20, height: 20, gridSize: 70, imageUrl: null };
      reply = { afterMs: 100, status: 201, data: { map, wallCount: 0, portalCount: 0, totalSegments: 0, lightCount: 0, warnings } };
    };
    const status = () => screen.getByRole('status');
    const press = (name: string | RegExp, inside: HTMLElement = document.body) => act(async () => {
      fireEvent.click(within(inside).getByRole('button', { name }));
      await vi.advanceTimersByTimeAsync(0);
    });

    beforeEach(() => imported('map-9', 'Cave', [WHY]));

    it('names the map, and is marked as a caution', async () => {
      await importAndWait(100);
      expect(status()).toHaveTextContent(`Cave: ${WHY}`);
      expect(status().querySelector('.text-warning-ink')).toHaveTextContent(WHY);
      expect(status().querySelector('.text-brand-ink')).toBeNull();
    });

    it('comes into a place that is there before it, so a screen reader reads it', async () => {
      render(<MapManager isOpen onClose={() => {}} />);
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(status()).toBeEmptyDOMElement();
    });

    it('goes when it is dismissed', async () => {
      await importAndWait(100);
      await press('Dismiss', status());
      expect(status()).toBeEmptyDOMElement();
    });

    it('goes when the Library closes', async () => {
      const { rerender } = render(<MapManager isOpen onClose={() => {}} />);
      await act(() => vi.advanceTimersByTimeAsync(0));
      const input = screen.getByRole('dialog', { name: 'Map Library' }).querySelector('input[type="file"]');
      if (!input) throw new Error('The Map Library has no file input');
      fireEvent.change(input, { target: { files: [new File(['{}'], 'cave.uvtt')] } });
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(status()).toHaveTextContent(WHY);
      rerender(<MapManager isOpen={false} onClose={() => {}} />);
      rerender(<MapManager isOpen onClose={() => {}} />);
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(status()).toBeEmptyDOMElement();
    });

    it('goes when the map is saved in Edit Map', async () => {
      await importAndWait(100);
      await press(/^Edit map /);
      await press('Save map');
      expect(status()).toBeEmptyDOMElement();
    });

    it('goes with the map when it is deleted, and stays when the question is cancelled', async () => {
      await importAndWait(100);
      await press(/^Delete map /);
      await press('Cancel', screen.getByRole('dialog', { name: 'Delete Map' }));
      expect(status()).toHaveTextContent(WHY);
      reply = { afterMs: 0, status: 200, data: {} };
      await press(/^Delete map /);
      await press('Delete', screen.getByRole('dialog', { name: 'Delete Map' }));
      await act(() => vi.advanceTimersByTimeAsync(10));
      expect(status()).toBeEmptyDOMElement();
    });
  });
});
