/**
 * How many rows each statement that makes many of them writes, by its table.
 *
 * Put in place before the modules that use the database load:
 *
 *   jest.mock('../../config/prismaClient', () => jest.requireActual('../../__tests__/helpers/rowsWritten').notedClients());
 */

import type * as prismaClient from '../../config/prismaClient';

let statements: Array<{ table: string; rows: number }> = [];

/** config/prismaClient.ts, with every `createMany` of its clients noted. */
export function notedClients(): object {
  const real = jest.requireActual<typeof prismaClient>('../../config/prismaClient');
  const createPrismaClient = (...args: Parameters<typeof real.createPrismaClient>) => real.createPrismaClient(...args).$extends({
    query: {
      $allModels: {
        async createMany({ model, args: asked, query }) {
          const { data } = asked;
          statements.push({ table: model, rows: Array.isArray(data) ? data.length : 1 });
          return query(asked);
        },
      },
    },
  });
  return { ...real, createPrismaClient };
}

/** The rows of each statement on `table` since the last noteAfresh, in their order. */
export const rowsWrittenTo = (table: string): number[] => statements.filter((made) => made.table === table).map(({ rows }) => rows);

export function noteAfresh(): void {
  statements = [];
}
