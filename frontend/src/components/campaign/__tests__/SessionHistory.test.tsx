/**
 * Past sessions, and the GM's ability to edit them.
 *
 * The editing control is the remedy for a specific exposure: session notes were
 * saved for as long as the end-session box has existed, but nothing displayed
 * them, so switching the panel on publishes every recap ever written — including
 * any a GM wrote as a private reminder. The pencil has to be there for the GM
 * and absent for everyone else, which is what these pin.
 *
 * The server is the actual boundary; hiding the button is not a permission
 * check. That side is covered in sessionHistory.e2e.test.ts.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import SessionHistory from '../SessionHistory';
import type { SessionSummary } from '@/types';
import { watchRowDraws } from '@/test/rowDraws';

const campaignState = {
  campaign: { id: 'camp-1' } as { id: string } | null,
  activeSession: null as { id: string } | null,
  userRole: 'GM' as string | null,
};

vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => campaignState,
}));

vi.mock('@/services/api', () => {
  const client = { listSessions: vi.fn(), updateSessionNotes: vi.fn() };
  return { api: client, default: client };
});

import api from '@/services/api';

const listSessions = api.listSessions as ReturnType<typeof vi.fn>;
const updateSessionNotes = api.updateSessionNotes as ReturnType<typeof vi.fn>;

const session = (over: Partial<SessionSummary> = {}): SessionSummary => ({
  id: 's1',
  sessionNumber: 1,
  startedAt: '2026-01-01T18:00:00.000Z',
  endedAt: '2026-01-01T22:00:00.000Z',
  notes: 'The party met the twisted tree.',
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  campaignState.userRole = 'GM';
  listSessions.mockResolvedValue({ sessions: [session()] });
  updateSessionNotes.mockImplementation((_c: string, _id: string, notes: string) =>
    Promise.resolve({ session: session({ notes: notes.trim() ? notes.trim() : null }) })
  );
});

const editButton = () => screen.queryByLabelText('Edit notes for session 1');

describe('SessionHistory', () => {
  it('shows a past session and its notes', async () => {
    render(<SessionHistory />);
    expect(await screen.findByText('The party met the twisted tree.')).toBeInTheDocument();
  });

  it('offers the GM an edit button', async () => {
    render(<SessionHistory />);
    await waitFor(() => expect(editButton()).toBeInTheDocument());
  });

  it('keeps the notes typed for one session while another\'s are opened, folded away with the panel too', async () => {
    listSessions.mockResolvedValue({ sessions: [session({ id: 's2', sessionNumber: 2, notes: 'They rowed on.' }), session()] });
    render(<SessionHistory />);
    fireEvent.click(await screen.findByLabelText('Edit notes for session 1'));
    fireEvent.change(screen.getByLabelText('Notes for session 1'), { target: { value: 'They met the tree.' } });
    fireEvent.click(screen.getByLabelText('Edit notes for session 2'));
    fireEvent.change(screen.getByLabelText('Notes for session 2'), { target: { value: 'They rowed home.' } });
    const panel = screen.getByRole('button', { name: /^Past Sessions/ });
    fireEvent.click(panel);
    fireEvent.click(panel);
    expect(screen.getByLabelText('Notes for session 1')).toHaveValue('They met the tree.');
    expect(screen.getByLabelText('Notes for session 2')).toHaveValue('They rowed home.');
    fireEvent.click(screen.getByLabelText('Cancel editing the notes for session 2'));
    fireEvent.click(screen.getByLabelText('Save notes for session 1'));
    await waitFor(() => expect(updateSessionNotes).toHaveBeenCalledWith('camp-1', 's1', 'They met the tree.'));
    expect(updateSessionNotes).toHaveBeenCalledTimes(1);
    expect(screen.getByText('They rowed on.')).toBeInTheDocument();
  });

  it.each(['PLAYER', 'SPECTATOR', null])('does not offer one to %s', async (role) => {
    campaignState.userRole = role;
    render(<SessionHistory />);
    await screen.findByText('The party met the twisted tree.');
    expect(editButton()).not.toBeInTheDocument();
  });

  it('saves a rewritten recap', async () => {
    render(<SessionHistory />);
    await waitFor(() => expect(editButton()).toBeInTheDocument());
    fireEvent.click(editButton()!);

    fireEvent.change(screen.getByLabelText('Notes for session 1'), {
      target: { value: 'A tidier account.' },
    });
    fireEvent.click(screen.getByLabelText('Save notes for session 1'));

    await waitFor(() =>
      expect(updateSessionNotes).toHaveBeenCalledWith('camp-1', 's1', 'A tidier account.')
    );
    expect(await screen.findByText('A tidier account.')).toBeInTheDocument();
  });

  it('clears the recap when saved empty', async () => {
    render(<SessionHistory />);
    await waitFor(() => expect(editButton()).toBeInTheDocument());
    fireEvent.click(editButton()!);

    fireEvent.change(screen.getByLabelText('Notes for session 1'), { target: { value: '' } });
    // The panel says what saving empty will do, rather than leaving it to be
    // discovered.
    expect(screen.getByText('Saving empty will clear these notes.')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Save notes for session 1'));
    await waitFor(() => expect(updateSessionNotes).toHaveBeenCalledWith('camp-1', 's1', ''));
    expect(await screen.findByText('No notes were written.')).toBeInTheDocument();
  });

  it('cancels without sending anything', async () => {
    render(<SessionHistory />);
    await waitFor(() => expect(editButton()).toBeInTheDocument());
    fireEvent.click(editButton()!);

    fireEvent.change(screen.getByLabelText('Notes for session 1'), {
      target: { value: 'discard me' },
    });
    fireEvent.click(screen.getByLabelText('Cancel editing the notes for session 1'));

    expect(updateSessionNotes).not.toHaveBeenCalled();
    expect(screen.getByText('The party met the twisted tree.')).toBeInTheDocument();
  });

  it('keeps the text on screen when the save fails', async () => {
    updateSessionNotes.mockRejectedValue(new Error('nope'));
    render(<SessionHistory />);
    await waitFor(() => expect(editButton()).toBeInTheDocument());
    fireEvent.click(editButton()!);

    fireEvent.change(screen.getByLabelText('Notes for session 1'), {
      target: { value: 'worth keeping' },
    });
    fireEvent.click(screen.getByLabelText('Save notes for session 1'));

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save those notes.');

    // Still in the editor, with what was typed, rather than silently reverted.
    await waitFor(() =>
      expect(screen.getByLabelText('Notes for session 1')).toHaveValue('worth keeping')
    );
  });
});

it('draws no other session again while notes are typed', async () => {
  const many = Array.from({ length: 40 }, (_, i) => session({ id: `s${i + 1}`, sessionNumber: i + 1 }));
  const drawn = watchRowDraws(many, 'startedAt');
  listSessions.mockResolvedValue({ sessions: many });
  render(<SessionHistory />);
  fireEvent.click(await screen.findByLabelText('Edit notes for session 1'));
  drawn();

  fireEvent.change(screen.getByLabelText('Notes for session 1'), { target: { value: 'They ran.' } });
  expect(screen.getByLabelText('Notes for session 1')).toHaveValue('They ran.');
  expect(drawn()).toBeLessThanOrEqual(1);
});

it('keeps typed notes while the panel is folded away, and drops them on Cancel', async () => {
  render(<SessionHistory />);
  await waitFor(() => expect(editButton()).toBeInTheDocument());
  fireEvent.click(editButton()!);
  fireEvent.change(screen.getByLabelText('Notes for session 1'), { target: { value: 'They ran.' } });

  const heading = screen.getByRole('button', { name: /^Past Sessions/ });
  fireEvent.click(heading);
  expect(screen.queryByLabelText('Notes for session 1')).toBeNull();
  fireEvent.click(heading);
  expect(screen.getByLabelText('Notes for session 1')).toHaveValue('They ran.');

  fireEvent.click(screen.getByLabelText('Cancel editing the notes for session 1'));
  fireEvent.click(editButton()!);
  expect(screen.getByLabelText('Notes for session 1')).toHaveValue('The party met the twisted tree.');
});
