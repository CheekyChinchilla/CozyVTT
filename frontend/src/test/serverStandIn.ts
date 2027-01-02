/**
 * A server stood in for behind the real API client: requests pass through its
 * interceptors, so what a 401 does to the page is what it does in a browser.
 * Nothing leaves the test.
 */
import { AxiosError, type AxiosAdapter, type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';
import { api } from '@/services/api';
import { reportSignedIn } from '@/services/signInEnded';

export interface Asked {
  method: string;
  path: string;
  body: unknown;
}

/** What the server answers a request of somebody signed in. */
type Answers = (asked: Asked) => unknown;

export interface ServerStandIn {
  /** Every request that came, in order. */
  asked: Asked[];
  /** Whether the browser is signed in. Signed out, every request is answered 401. */
  signedIn: boolean;
  /** What that 401 says, where it is another than the one for nobody signed in: a wrong password's. */
  refuseWith?: { error: string; message: string };
  /** The requests of `method` whose path holds `path`. */
  requests: (method: string, path: string) => Asked[];
  /** Puts the real adapter back, and the page back to being signed in. */
  restore: () => void;
}

const client = (api as unknown as { client: AxiosInstance }).client;

export function standInServer(answers: Answers): ServerStandIn {
  const before = client.defaults.adapter;
  const server: ServerStandIn = {
    asked: [],
    signedIn: true,
    requests: (method, path) => server.asked.filter((one) => one.method === method && one.path.includes(path)),
    restore: () => {
      client.defaults.adapter = before;
      reportSignedIn();
    },
  };
  const adapter: AxiosAdapter = async (config: InternalAxiosRequestConfig) => {
    const asked: Asked = { method: (config.method ?? 'get').toUpperCase(), path: config.url ?? '', body: typeof config.data === 'string' ? JSON.parse(config.data) : config.data };
    server.asked.push(asked);
    if (!server.signedIn) {
      const data = server.refuseWith ?? { error: 'Unauthorized', code: 'NOT_SIGNED_IN', message: 'You must be logged in to access this resource' };
      throw new AxiosError('Request failed with status code 401', 'ERR_BAD_REQUEST', config, null, { status: 401, statusText: 'Unauthorized', data, headers: {}, config });
    }
    return { status: 200, statusText: 'OK', data: answers(asked), headers: {}, config };
  };
  client.defaults.adapter = adapter;
  return server;
}
