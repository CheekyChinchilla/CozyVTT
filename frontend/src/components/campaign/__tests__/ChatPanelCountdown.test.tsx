/**
 * The chat box's countdown, in a campaign with a message cooldown.
 *
 * It starts as a message is sent, so a second one is not sent into the
 * cooldown. Only a message that was stored starts the server's, so the box
 * is free again at once when the server refuses the message, unless it is
 * for the cooldown itself.
 */

import { it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { ChatMessageAck, ChatMessageEvent } from '@/types';

vi.mock('react-router', () => ({ useParams: () => ({ id: 'campaign-1' }) }));
vi.mock('@/contexts/CampaignContext', () => ({
  useCampaign: () => ({ userRole: 'PLAYER', campaign: { id: 'campaign-1', status: 'ACTIVE', memberships: [], characters: [], chatCooldownEnabled: true, chatCooldownSeconds: 30 } }),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'me', displayName: 'Me' } }) }));
const sendChatMessage = vi.fn<(data: ChatMessageEvent) => Promise<ChatMessageAck>>();
const socket = { onChatMessage: vi.fn(), onChatSystem: vi.fn(), off: vi.fn(), sendChatMessage: (data: ChatMessageEvent) => sendChatMessage(data) };
vi.mock('@/contexts/WebSocketContext', () => ({ useWebSocket: () => ({ socket, joinedEpoch: 1 }) }));
vi.mock('@/services/message.service', () => ({ getMessages: () => Promise.resolve({ messages: [], pagination: { hasMore: false, nextCursor: null } }) }));
vi.mock('@/services/api', () => ({ api: {}, default: {} }));

import ChatPanel from '../ChatPanel';

const COUNTDOWN = /^Wait \d+s before sending another message$/;
const BUSY: ChatMessageAck = { ok: false, error: 'Someone else is changing this, so your change was not made. Try again in a moment.' };
const COOLING: ChatMessageAck = { ok: false, error: 'Rate limit: wait 30s between messages.' };

async function send(text: string) {
  const box = await screen.findByRole('textbox', { name: 'Chat message' });
  fireEvent.change(box, { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
}

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'scrollTo', { value: () => undefined, configurable: true });
});
beforeEach(() => {
  sendChatMessage.mockReset();
  render(<ChatPanel />);
});

it('ends as the server refuses the message, and the next one can be sent', async () => {
  sendChatMessage.mockResolvedValueOnce(BUSY).mockResolvedValueOnce({ ok: true, id: 'm-1' });
  await send('Hello');
  expect(screen.getByText(COUNTDOWN)).toBeInTheDocument();

  await screen.findByText(/Not sent/);

  expect(screen.queryByText(COUNTDOWN)).toBeNull();
  await send('Hello again');
  expect(sendChatMessage).toHaveBeenCalledTimes(2);
});

it('goes on where the cooldown is what refused it', async () => {
  sendChatMessage.mockResolvedValueOnce(COOLING);
  await send('Too soon');

  await screen.findByText(/Not sent/);

  expect(screen.getByText(COUNTDOWN)).toBeInTheDocument();
});

it('starts again with a message sent by Retry, however soon after the refusal', async () => {
  sendChatMessage.mockResolvedValueOnce(BUSY).mockResolvedValueOnce({ ok: true, id: 'm-1' });
  await send('Hello');
  // Pressed as the button is put in the page, before React runs the effects of that.
  await waitFor(() => { fireEvent.click(screen.getByRole('button', { name: 'Retry' })); });

  expect(sendChatMessage).toHaveBeenCalledTimes(2);
  expect(screen.getByText(COUNTDOWN)).toBeInTheDocument();
});

it('goes on for the message that started it when another is refused', async () => {
  sendChatMessage.mockResolvedValueOnce(BUSY).mockResolvedValueOnce({ ok: true, id: 'm-1' }).mockResolvedValueOnce(BUSY);
  await send('First');
  await screen.findByText(/Not sent/);
  await send('Second');
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
  await vi.waitFor(() => expect(sendChatMessage).toHaveBeenCalledTimes(3));
  await screen.findByText(/Not sent/);

  expect(screen.getByText(COUNTDOWN)).toBeInTheDocument();
});
