import type { Express } from 'express';
import request from 'supertest';
import type { Asker } from '../../services/platformAdmins';
import { TEST_PASSWORD } from './db';

/** What a request is answered whose sender is signed in no more. */
export const NOT_SIGNED_IN = { status: 401, body: { error: 'Unauthorized', code: 'NOT_SIGNED_IN', message: 'You must be logged in to access this resource' } };

/** Whoever asks a service for something, who is signed in however long it waits. */
export const askedBy = (id: string): Asker => ({ id, stillSentBy: () => Promise.resolve() });

/** Somebody signed in, and how they sign out from another tab. */
export async function signedIn(app: Express, email: string): Promise<{ agent: ReturnType<typeof request.agent>; signOut: () => Promise<void> }> {
  const agent = request.agent(app);
  const res = await agent.post('/api/auth/login').send({ email, password: TEST_PASSWORD });
  expect(res.status).toBe(200);
  const cookie = res.get('Set-Cookie') ?? [];
  return { agent, signOut: async () => { expect((await request(app).post('/api/auth/logout').set('Cookie', cookie)).status).toBe(200); } };
}
