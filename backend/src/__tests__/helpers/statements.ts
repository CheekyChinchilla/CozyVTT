import { Client } from 'pg';
import * as background from '../../utils/backgroundWork';

/** What `work` came to, and the text of every statement the database was sent meanwhile, in the order they were sent. */
export async function statementsDuring<T>(work: () => PromiseLike<T>): Promise<{ result: T; statements: string[] }> {
  const statements: string[] = [];
  const real = Client.prototype.query;
  const spy = jest.spyOn(Client.prototype, 'query').mockImplementation(function (this: Client, ...args: unknown[]) {
    const [first] = args;
    statements.push(typeof first === 'string' ? first : first && typeof first === 'object' && 'text' in first ? String(first.text) : '');
    return (real as (...a: unknown[]) => unknown).apply(this, args);
  } as never);
  try {
    return { result: await work(), statements };
  } finally {
    spy.mockRestore();
  }
}

/**
 * The statements the database is sent before `request` is answered: what the
 * server starts without the answer waiting for it (utils/backgroundWork.ts)
 * is put off until the answer has come, and is then started.
 */
export async function statementsBeforeAnswer<T>(request: () => PromiseLike<T>): Promise<{ result: T; statements: string[] }> {
  const later: Array<() => void> = [];
  const [now, after] = [background.inBackground, background.inBackgroundAfter];
  const spies = [
    jest.spyOn(background, 'inBackground').mockImplementation((...args) => { later.push(() => now(...args)); }),
    jest.spyOn(background, 'inBackgroundAfter').mockImplementation((...args) => {
      later.push(() => { after(...args); });
      return { cancel: () => undefined };
    }),
  ];
  try {
    return await statementsDuring(request);
  } finally {
    for (const spy of spies) spy.mockRestore();
    for (const work of later) work();
  }
}

/** What `work` came to, and how many bytes the rows of the largest answer the database gave meanwhile are as JSON: what the server holds at once of what it reads. */
export async function largestAnswerDuring<T>(work: () => PromiseLike<T>): Promise<{ result: T; largest: number }> {
  let largest = 0;
  const count = (given: { rows?: unknown[] } | undefined) => { largest = Math.max(largest, JSON.stringify(given?.rows ?? []).length); };
  const real = Client.prototype.query;
  const spy = jest.spyOn(Client.prototype, 'query').mockImplementation(function (this: Client, ...args: unknown[]) {
    // The pool asks with a callback, and a transaction awaits the answer.
    const answered = args[args.length - 1];
    if (typeof answered === 'function') {
      args[args.length - 1] = (error: unknown, given: { rows?: unknown[] } | undefined) => {
        count(given);
        (answered as (...a: unknown[]) => void)(error, given);
      };
    }
    const answer = (real as (...a: unknown[]) => unknown).apply(this, args);
    if (!(answer instanceof Promise)) return answer;
    return answer.then((given: { rows?: unknown[] }) => {
      count(given);
      return given;
    });
  } as never);
  try {
    return { result: await work(), largest };
  } finally {
    spy.mockRestore();
  }
}
