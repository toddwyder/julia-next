/**
 * How long a whole import may take, from the moment the request arrives. The
 * route's `maxDuration` is far longer, so Julia's own answer always goes out
 * before the platform would cut the function off.
 */
export const IMPORT_MS = 25_000;

export function importDeadline(startedAt: number, now: () => number = Date.now) {
  return {
    /** This part's own limit, or what is left of the import if that is less. */
    within: (limitMs: number) => Math.max(1, Math.min(limitMs, startedAt + IMPORT_MS - now())),
  };
}
