/**
 * Sending an email ends, whatever the mail server does. An invitation is
 * answered once its email has gone or failed, and one to a server that took the
 * connection and then said nothing was waited for by the page until it gave up,
 * and called an invitation that was then sent a failure.
 */

import { createServer, type AddressInfo, type Server, type Socket } from 'net';
import { soon } from '../../__tests__/helpers/soon';
import { LIVE_CHANGE, longestChange } from '../changeThatWaits';
import { EMAIL_LIMITS, EmailTookTooLong, beforeAnEmail, sendPasswordResetEmail, sendTestEmail } from '../email';

jest.mock('../systemSettings', () => ({ getSystemSettings: async () => ({ instanceName: 'The Cosy Cellar' }) }));

const saved = { ...process.env };
let server: Server;
let connections: Socket[] = [];

/** A mail server that says `greeting` when it is reached, and nothing after it. */
async function silentAfter(greeting: string): Promise<void> {
  server = createServer((socket) => {
    connections.push(socket);
    socket.on('error', () => undefined);
    socket.resume();
    if (greeting) socket.write(greeting);
  });
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  Object.assign(process.env, { SMTP_HOST: '127.0.0.1', SMTP_PORT: String((server.address() as AddressInfo).port), SMTP_USER: 'post', SMTP_PASS: 'post' });
}

afterEach(async () => {
  jest.restoreAllMocks();
  for (const connection of connections) connection.destroy();
  connections = [];
  await new Promise((resolve) => { server.close(resolve); });
  process.env = { ...saved };
});

it.each([['takes the connection and says nothing', ''], ['greets and says no more', '220 mail.example.test ESMTP\r\n']])('gives up on a server that %s', async (_what, greeting) => {
  await silentAfter(greeting);
  jest.replaceProperty(EMAIL_LIMITS, 'answeredMs', 200);
  const began = Date.now();
  await expect(sendTestEmail('wren@example.test', 'Wren')).rejects.toThrow(EmailTookTooLong);
  expect(Date.now() - began).toBeLessThan(1_500);
  // Nothing goes on after it: the connection is closed. On a slow machine the time is over before this server has seen it.
  await soon(() => connections.length > 0 && connections.every(({ destroyed }) => destroyed));
  expect(connections.map(({ destroyed }) => destroyed)).toEqual([true]);
});

it('gives one that nobody waits for longer', async () => {
  await silentAfter('');
  jest.replaceProperty(EMAIL_LIMITS, 'answeredMs', 10);
  const sending = sendPasswordResetEmail('wren@example.test', 'token', 'Wren', 300);
  await expect(Promise.race([sending, new Promise((resolve) => { setTimeout(() => resolve('still sending'), 100); })])).resolves.toBe('still sending');
  await expect(sending).rejects.toThrow(EmailTookTooLong);
  expect(EMAIL_LIMITS.backgroundMs).toBeGreaterThan(60_000);
});

it('leaves a request that sends one after its change with no more time than its page gives it', async () => {
  await silentAfter('');
  // Thirty seconds, with a little for all the rest.
  expect(longestChange(beforeAnEmail()) + EMAIL_LIMITS.answeredMs).toBeLessThanOrEqual(28_000);
  // An invitation, whose account is made with the first of these and taken back with the last.
  expect(longestChange(LIVE_CHANGE) + EMAIL_LIMITS.answeredMs + longestChange(LIVE_CHANGE)).toBeLessThanOrEqual(28_000);
});
