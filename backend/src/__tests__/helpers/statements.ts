import { Client } from 'pg';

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
