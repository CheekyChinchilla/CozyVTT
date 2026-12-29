/**
 * What a request, or an event, is counted as keeping while its change waits,
 * wherever it goes on to, and that a request keeps no body then.
 */

import { EventEmitter } from 'events';
import express, { type Request, type Response } from 'express';
import request from 'supertest';
import { changeThatWaits, turnThatIsWaitedFor, untilFree } from '../../services/changeThatWaits';
import { bytesHeld } from '../bytesHeld';
import { bodyKeptUntilAChange, eventCameWith, keptWhileItWaits } from '../keptMeanwhile';
import { serialQueue } from '../serialQueue';
import { createTurnQueue } from '../turnQueue';
import { failureLimiter } from '../../middleware/failureLimiter';

jest.mock('../../config/database', () => ({
  prisma: { $transaction: (run: (tx: unknown) => Promise<unknown>) => run({ $executeRawUnsafe: () => Promise.resolve(0) }) },
}));

describe('what came', () => {
  it('goes with whatever is waited for, each its own', async () => {
    const seen = await Promise.all(['a', 'bb'].map((text) => eventCameWith([text], async () => {
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      return keptWhileItWaits();
    })));
    expect(seen).toEqual([bytesHeld(['a']), bytesHeld(['bb'])]);
    expect(keptWhileItWaits()).toBe(0);
  });

  it('is that of whoever asked, though what they wait for comes from elsewhere', async () => {
    const elsewhere = new EventEmitter();
    const asked = eventCameWith(['mine'], async () => {
      await new Promise((resolve) => { elsewhere.once('here', resolve); });
      return keptWhileItWaits();
    });
    eventCameWith(['x'.repeat(50)], () => elsewhere.emit('here'));
    expect(await asked).toBe(bytesHeld(['mine']));
  });

  it('is that of whoever asked for a piece of work, though the end of another\'s starts it', async () => {
    const queue = serialQueue();
    let letGo!: () => void;
    const free = new Promise<void>((resolve) => { letGo = resolve; });
    const kept = ['a', 'bb', 'ccc'].map((text) => eventCameWith([text], () => queue(async () => {
      await free;
      return keptWhileItWaits();
    })));
    letGo();
    expect(await Promise.all(kept)).toEqual(['a', 'bb', 'ccc'].map((text) => bytesHeld([text])));
  });

  it('is its own request\'s where that waited for another\'s password to be checked', async () => {
    let letGo!: () => void;
    const free = new Promise<void>((resolve) => { letGo = resolve; });
    const app = express().use(express.json(), bodyKeptUntilAChange, failureLimiter({ windowMs: 60_000, max: 1, message: 'Too many' }), async (req: Request, res: Response) => {
      await free;
      res.json({ kept: keptWhileItWaits(), body: req.body ?? null });
    });
    const answers = ['a', 'bb'].map((password) => request(app).post('/').send({ password }).then(({ body }) => body as unknown));
    // One is checked at a time, so the other waits for its answer.
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    letGo();
    expect(await Promise.all(answers)).toEqual(['a', 'bb'].map((password) => ({ kept: bytesHeld({ password }), body: null })));
  });

  it('is on its request until a change of it may wait, and counted all the same after', () => {
    const body = { name: 'Ada', unread: [{}, {}, {}] };
    const came = bytesHeld(body);
    const req = { body } as Request;
    bodyKeptUntilAChange(req, {} as Response, () => {
      expect(req.body).toBe(body);
      expect(keptWhileItWaits()).toBe(came);
      // Whoever has a name for it keeps nothing of it either.
      expect([req.body, body]).toEqual([undefined, {}]);
      expect(keptWhileItWaits()).toBe(came);
    });
    expect.assertions(4);
  });

  it('is taken out of an event, whose handler keeps what it was given', () => {
    const [message, list, picture, ack] = [{ mapId: 'a map', unread: [{}] }, [1, 2], Buffer.from('ab'), jest.fn()];
    eventCameWith([message, list, picture, 'a text', null, ack], () => { keptWhileItWaits(); });
    expect([message, list, picture]).toEqual([{}, [], Buffer.from('ab')]);
  });

  it('is let go of by any change, and by one that waits for its turn', async () => {
    const turns = createTurnQueue();
    for (const change of [
      () => changeThatWaits('someone', () => Promise.resolve()),
      () => untilFree('someone', () => Promise.resolve(), { until: Date.now(), isHeld: () => false, pauseMs: 1 }),
      async () => (await turnThatIsWaitedFor('someone', turns, 'a file', Date.now() + 1_000))(),
    ]) {
      const req = { body: { name: 'Ada' } } as Request;
      await new Promise<void>((resolve, reject) => {
        bodyKeptUntilAChange(req, {} as Response, () => { change().then(() => resolve(), reject); });
      });
      expect(req.body).toBeUndefined();
    }
  });
});
