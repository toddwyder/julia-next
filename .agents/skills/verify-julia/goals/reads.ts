// The questions a goals run asks the database, each billed for what it returns and not for the whole
// library: the test site's project has 50,000 free document reads a day, and people use the site.

type Call = (url: string, options?: { method?: string; token?: string; body?: unknown }) => Promise<{ status: number; answer: any }>;
export type Document = { name: string; updateTime: string; fields: Record<string, any> };
export type Filter = [field: string, op: 'EQUAL' | 'IN' | 'LESS_THAN' | 'GREATER_THAN_OR_EQUAL' | 'LESS_THAN_OR_EQUAL', value: string | number | string[]];

const value = (of: string | number | string[]): object => Array.isArray(of) ? { arrayValue: { values: of.map(value) } }
  : typeof of === 'number' ? { integerValue: String(of) } : { stringValue: of };

/** The documents under `root` (".../documents"), read as `token`, and how many reads that has cost. */
export function database(call: Call, root: string, token: string) {
  let reads = 0;
  const ask = async (url: string, body?: unknown) => {
    const { status, answer } = await call(url, { method: body ? 'POST' : 'GET', token, body });
    if (status !== 200) throw new Error(`the database answered ${status} ${(Array.isArray(answer) ? answer[0] : answer)?.error?.status ?? ''}`);
    return answer;
  };
  const query = async (collection: string, { where = [] as Filter[], byName = false, after = '', limit = 0 } = {}): Promise<Document[]> => {
    const filters = where.map(([field, op, wanted]) => ({ fieldFilter: { field: { fieldPath: field }, op, value: value(wanted) } }));
    const answer = await ask(`${root}:runQuery`, { structuredQuery: {
      from: [{ collectionId: collection }],
      ...(filters.length ? { where: filters.length === 1 ? filters[0] : { compositeFilter: { op: 'AND', filters } } } : {}),
      ...(byName ? { orderBy: [{ field: { fieldPath: '__name__' } }] } : {}),
      ...(after ? { startAt: { values: [{ referenceValue: after }], before: false } } : {}),
      ...(limit ? { limit } : {}),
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
    /** How many documents the collection holds: one read for every thousand. */
    count: async (collection: string): Promise<number> => {
      const answer = await ask(`${root}:runAggregationQuery`, { structuredAggregationQuery: {
        structuredQuery: { from: [{ collectionId: collection }] }, aggregations: [{ alias: 'all', count: {} }],
      } });
      const total = Number(answer[0].result.aggregateFields.all.integerValue);
      reads += Math.max(1, Math.ceil(total / 1000));
      return total;
    },
    reads: () => reads,
  };
}

/** Each recipe's id and the time of its last write, from the library's one index document (lib/recipe-index.ts). */
export const writtenAt = (index: Document): Record<string, string> =>
  Object.fromEntries(Object.entries(index.fields.v.mapValue.fields as Record<string, { timestampValue: string }>).map(([id, at]) => [id, at.timestampValue]));
