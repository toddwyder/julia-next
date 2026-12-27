/**
 * How long a whole import may take, from the moment the request arrives. The
 * route's `maxDuration` is far longer, so Julia's own answer always goes out
 * before the platform would cut the function off.
 */
export const IMPORT_MS = 25_000;

export function importDeadline(startedAt: number, now: () => number = Date.now) {
  const left = () => Math.max(0, startedAt + IMPORT_MS - now());
  return {
    /** This part's own limit, or what is left of the import if that is less. 0 means start nothing. */
    within: (limitMs: number) => Math.min(limitMs, left()),
    /** The work's answer, or `undefined` if the import's time ran out first. */
    async hold<T>(work: Promise<T>): Promise<T | undefined> {
      let timer: NodeJS.Timeout | number | undefined;
      const late = new Promise<undefined>(resolve => { timer = setTimeout(resolve, left()); });
      try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
    },
  };
}
