/**
 * A JSON body's keys reach a route as the sender wrote them. Node's
 * JSON.parse, which express.json uses, can read a key written with an
 * escape as one an earlier object held at the same place among the same
 * keys (utils/jsonExact.ts).
 */

import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import request from 'supertest';
import { bodyParsers } from '../bodyParsers';

const app = express();
app.use(bodyParsers());
app.post('/echo', (req, res) => { res.json({ keys: Object.keys(req.body as object) }); });

it('reads an escaped key as itself after an object of the same keys held a backslash there', async () => {
  JSON.parse(JSON.stringify({ bodyKeysExact: 0, '\\': 1 }));
  const res = await request(app).post('/echo').set('Content-Type', 'application/json').send('{"bodyKeysExact":0,"\\u0061":1}');
  expect(res.body.keys).toEqual(['bodyKeysExact', 'a']);
});

it('reads a body sent as UTF-16 the same way', async () => {
  JSON.parse(JSON.stringify({ bodyKeysWide: 0, '\\': 1 }));
  const bytes = Buffer.from('{"bodyKeysWide":0,"\\n":1}', 'utf16le');
  // Sent with Node's own client: the test client writes a Buffer out as JSON
  // and any other body as UTF-8.
  const server = app.listen(0);
  try {
    const { port } = server.address() as AddressInfo;
    const answer = await new Promise<string>((resolve, reject) => {
      const req = http.request(
        { port, path: '/echo', method: 'POST', headers: { 'Content-Type': 'application/json; charset=utf-16le', 'Content-Length': bytes.length } },
        (res) => { let text = ''; res.on('data', (chunk) => { text += chunk; }); res.on('end', () => resolve(text)); }
      );
      req.on('error', reject);
      req.end(bytes);
    });
    expect((JSON.parse(answer) as { keys: string[] }).keys).toEqual(['bodyKeysWide', '\n']);
  } finally {
    server.close();
  }
});

it('answers a body that is not JSON as it did, whatever it holds', async () => {
  const res = await request(app).post('/echo').set('Content-Type', 'application/json').send('{"\\q":1}');
  expect(res.status).toBe(400);
});

it('leaves a body with no backslash as express.json read it', async () => {
  const res = await request(app).post('/echo').set('Content-Type', 'application/json').send('{"plain":1,"keys":2}');
  expect(res.body.keys).toEqual(['plain', 'keys']);
});
