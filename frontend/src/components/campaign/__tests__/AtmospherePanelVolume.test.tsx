/**
 * The ambient volume slider tells the table when it is let go, not at every
 * step of the drag.
 *
 * Each step sent the new volume to the server, which rewrote the campaign's
 * atmosphere settings and sent the change to every player, whose sound then
 * started a fresh fade. Dragging from silent to full was twenty of each.
 *
 * A browser fires `input` at each step and `change` when the value is
 * committed: a drag let go, a key pressed, or a value set by touch or a
 * screen reader. The volume is sent on `change`; it was sent on pointer-up
 * and key-up, which a screen reader setting the value fires neither of.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const changeAtmosphereAudio = vi.fn((_to: object): Promise<{ ok: true } | { ok: false; error: string }> => Promise.resolve({ ok: true }));
const showToast = vi.fn();

// One object, as the real context holds: the panel takes its volume from
// the playing track whenever that changes.
const playing = {
  campaign: { id: 'c1', name: 'The Table' },
  activeAtmosphereEffect: null,
  activeAtmosphereAudio: { assetId: 'rain', volume: 0.5, loop: true },
};
vi.mock('@/contexts/CampaignContext', () => ({ useCampaign: () => playing }));
vi.mock('@/contexts/WebSocketContext', () => ({
  useWebSocket: () => ({ socket: { changeAtmosphereAudio, emitAtmosphereAudioSet: vi.fn(), emitAtmosphereEffectSet: vi.fn() }, isConnected: true }),
}));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'dm', platformRole: 'USER' } }),
}));
vi.mock('@/contexts/ToastContext', () => ({ useToast: () => ({ showToast }) }));
vi.mock('@/services/api', () => {
  const client = { listAssets: vi.fn().mockResolvedValue({ assets: [], pagination: { page: 1, limit: 25, total: 0 } }) };
  return { api: client, default: client };
});

import AtmospherePanel from '../AtmospherePanel';

beforeEach(() => {
  changeAtmosphereAudio.mockClear();
  showToast.mockClear();
});

describe('the ambient volume slider', () => {
  it('sends the volume once, where it was let go', () => {
    render(<AtmospherePanel isOpen onClose={() => {}} />);
    const slider = screen.getByTitle('Volume');

    for (const step of [0.55, 0.6, 0.65, 0.7, 0.75, 0.8]) fireEvent.input(slider, { target: { value: String(step) } });
    expect(changeAtmosphereAudio).not.toHaveBeenCalled();
    expect(screen.getByText('80%')).toBeTruthy();

    fireEvent.pointerUp(slider);
    fireEvent.change(slider);
    expect(changeAtmosphereAudio).toHaveBeenCalledTimes(1);
    expect(changeAtmosphereAudio).toHaveBeenCalledWith({ assetId: 'rain', volume: 0.8, loop: true });
  });

  it('sends the volume when a key moves it', () => {
    render(<AtmospherePanel isOpen onClose={() => {}} />);
    const slider = screen.getByTitle('Volume');

    fireEvent.input(slider, { target: { value: '0.45' } });
    fireEvent.change(slider);
    fireEvent.keyUp(slider, { key: 'ArrowLeft' });
    expect(changeAtmosphereAudio).toHaveBeenCalledTimes(1);
    expect(changeAtmosphereAudio).toHaveBeenCalledWith({ assetId: 'rain', volume: 0.45, loop: true });
  });

  it('sends a volume set without a pointer or a key, as a screen reader sets it', () => {
    render(<AtmospherePanel isOpen onClose={() => {}} />);
    fireEvent.change(screen.getByTitle('Volume'), { target: { value: '0.3' } });
    expect(changeAtmosphereAudio).toHaveBeenCalledTimes(1);
    expect(changeAtmosphereAudio).toHaveBeenCalledWith({ assetId: 'rain', volume: 0.3, loop: true });
  });
});

// They showed only an icon, or a bare slider, with the name in a tooltip.
describe('the ambient audio controls', () => {
  it('are named as their tooltips are', () => {
    render(<AtmospherePanel isOpen onClose={() => {}} />);

    for (const title of ['Stop audio', 'Mute', 'Volume']) {
      expect(screen.getByTitle(title)).toHaveAttribute('aria-label', title);
    }
  });
});

// It was a bare button: no name, and nothing saying it was a switch or whether it was on.
describe('the Loop track switch', () => {
  it('is a switch named Loop track that says whether it is on, and turning it off tells the table', () => {
    render(<AtmospherePanel isOpen onClose={() => {}} />);
    const loop = screen.getByRole('switch', { name: 'Loop track' });
    expect(loop).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(loop);

    expect(loop).toHaveAttribute('aria-checked', 'false');
    expect(changeAtmosphereAudio).toHaveBeenCalledWith({ assetId: 'rain', volume: 0.5, loop: false });
  });
});

// The panel shows a change as it is made, and went on showing one the server refused.
describe('a change that the server refuses', () => {
  const refusal = 'Someone else is changing this, so your change was not made. Try again in a moment.';
  beforeEach(() => { changeAtmosphereAudio.mockResolvedValueOnce({ ok: false, error: refusal }); });

  it('puts the volume back to what the table hears, and says why', async () => {
    render(<AtmospherePanel isOpen onClose={() => {}} />);
    fireEvent.change(screen.getByTitle('Volume'), { target: { value: '0.9' } });
    expect(await screen.findByText('50%')).toBeTruthy();
    expect(showToast).toHaveBeenCalledExactlyOnceWith(refusal, 'error');
  });

  it('turns the sound back on where it was muted', async () => {
    render(<AtmospherePanel isOpen onClose={() => {}} />);
    fireEvent.click(screen.getByTitle('Mute'));
    expect(screen.getByTitle('Unmute')).toBeTruthy();
    expect(await screen.findByTitle('Mute')).toBeTruthy();
    expect(screen.getByText('50%')).toBeTruthy();
  });

  it('turns the loop back on', async () => {
    render(<AtmospherePanel isOpen onClose={() => {}} />);
    const loop = screen.getByRole('switch', { name: 'Loop track' });
    fireEvent.click(loop);
    expect(loop).toHaveAttribute('aria-checked', 'false');
    await waitFor(() => expect(loop).toHaveAttribute('aria-checked', 'true'));
  });
});
