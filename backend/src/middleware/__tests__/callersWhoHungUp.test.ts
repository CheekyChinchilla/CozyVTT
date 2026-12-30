/**
 * A place a request takes, one of a few at once, is given back when its answer
 * is sent or its connection closes. A caller who had hung up before the place
 * was taken, while the sign-in was read for example, kept it until a restart.
 */

import http from 'http';
import net from 'net';
import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { oneAtATime } from '../../utils/oneAtATime';
import { oneCampaignArchiveAtATime } from '../campaignArchiveLimits';
import { HASHING_PER_ADDRESS, hashingPerAddress } from '../hashingPerAddress';

const CALLER = '203.0.113.7';

const CLAIMS: [what: string, claim: RequestHandler, places: number][] = [
  ['one at a time', oneAtATime(() => 'keeper', 'Wait for the other one.'), 1],
  ['one campaign archive at a time', oneCampaignArchiveAtATime, 1],
  ['so many password checks an address', hashingPerAddress, HASHING_PER_ADDRESS],
];

it.each(CLAIMS)('%s: a caller who hung up before the place was taken keeps none', async (_what, claim, places) => {
  const reached = jest.fn();
  const app = express();
  // As behind the bundled proxy: a closed connection has no address of its own any more.
  app.set('trust proxy', 1);
  // Stands in for reading the sign-in: goes on once this caller has gone.
  app.get('/late', (_req, res, next) => { res.once('close', () => { setImmediate(() => { next(); }); }); });
  app.use(claim, (_req, res) => { reached(); res.json({}); });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  try {
    for (let i = 0; i < places; i++) {
      const gone = new Promise<void>((resolve) => { server.once('connection', (socket) => { socket.once('close', () => { resolve(); }); }); });
      const caller = net.connect((server.address() as net.AddressInfo).port, '127.0.0.1', () => { caller.write(`GET /late HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Forwarded-For: ${CALLER}\r\n\r\n`); });
      server.once('request', () => { caller.destroy(); });
      await gone;
      await new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
    }
    expect((await request(server).get('/').set('X-Forwarded-For', CALLER)).status).toBe(200);
    // What such a caller asked for is not done either: nobody is there to answer.
    expect(reached).toHaveBeenCalledTimes(1);
  } finally {
    server.close();
  }
});
