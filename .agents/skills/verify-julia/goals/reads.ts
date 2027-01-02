// The questions a goals run asks the database, each billed for what it returns and not for the whole
// library: the test site's project has 50,000 free document reads a day, and people use the site.

import { isDeepStrictEqual } from 'node:util';

import { expect } from 'e2e';

type Call = (url: string, options?: { method?: string; token?: string; body?: unknown }) => Promise<{ status: number; answer: any }>;
export type Document = { name: string; updateTime: string; fields: Record<string, any> };
export type Filter = [field: string, op: 'LESS_THAN', value: number];

/**
 * Waits until `read` answers `wanted`. A failure says `message` and neither value: a copy's title, lines
 * and id are private (goals/real.ts) and go in no report.
 */
export const same = <T>(read: () => T | Promise<T>, wanted: T, message: string) =>
  expect.poll(async () => isDeepStrictEqual(await read(), wanted), { message }).toBe(true);

/** The documents under `root` (".../documents"), read as `token`, and how many reads that has cost. */
export function database(call: Call, root: string, token: string) {
  let reads = 0;
  const ask = async (url: string, body?: unknown) => {
    const { status, answer } = await call(url, { method: body ? 'POST' : 'GET', token, body });
    if (status !== 200) throw new Error(`the database answered ${status} ${(Array.isArray(answer) ? answer[0] : answer)?.error?.status ?? ''}`);
    return answer;
  };
  const query = async (collection: string, { where = [] as Filter[] } = {}): Promise<Document[]> => {
    const filters = where.map(([field, op, wanted]) => ({ fieldFilter: { field: { fieldPath: field }, op, value: { integerValue: String(wanted) } } }));
    const answer = await ask(`${root}:runQuery`, { structuredQuery: {
      from: [{ collectionId: collection }],
      ...(filters.length ? { where: filters.length === 1 ? filters[0] : { compositeFilter: { op: 'AND', filters } } } : {}),
    } });
    const found = (answer as { document?: Document }[]).flatMap(row => row.document ?? []);
    // A query that finds nothing is billed as one read.
    reads += Math.max(1, found.length);
    return found;
  };
  return {
    query,
    get: async (path: string): Promise<Document> => {
      reads += 1;
      return ask(`${root}/${path}`);
    },
    reads: () => reads,
  };
}

/** Each recipe's id and the time of its last write, from the library's one index document (lib/recipe-index.ts). */
export const writtenAt = (index: Document): Record<string, string> =>
  Object.fromEntries(Object.entries(index.fields.v.mapValue.fields as Record<string, { timestampValue: string }>).map(([id, at]) => [id, at.timestampValue]));
