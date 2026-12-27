/**
 * A wrong answer is counted under the key its request came in with, though the
 * request has let go of its body by the time the route says so.
 */

import express, { type Request, type Response } from 'express';
import request from 'supertest';
import { failureLimiter } from '../failureLimiter';

it('counts a wrong answer for the account its request named, once the body is gone', async () => {
  const limiter = failureLimiter({
    windowMs: 60_000,
    max: 2,
    message: 'Too many',
    key: (req) => (typeof req.body?.email === 'string' ? `account:${req.body.email}` : null),
  });
  const app = express();
  app.use(express.json());
  app.post('/sign-in', limiter, (req: Request, res: Response) => {
    req.body = undefined;
    limiter.recordFailure(req);
    res.status(401).end();
  });

  const statuses: number[] = [];
  for (let nth = 0; nth < 3; nth += 1) statuses.push((await request(app).post('/sign-in').send({ email: 'someone@example.test' })).status);
  expect(statuses).toEqual([401, 401, 429]);
  expect(limiter.peek('account:someone@example.test').failures).toBe(2);
});
