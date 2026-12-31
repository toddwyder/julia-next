// Sees a shopping-list change that reaches the household late (JUL-513): a write the server takes
// long to answer ("sending"), or an item this phone hears of long after it was added ("hearing").
// The cause seen on the live site is the second one: the server held the change from a phone that
// had just opened its list.

export const SLOW_AFTER = 10_000;
/** Older than this it was kept on a phone with no signal, not slow on its way. */
export const TOO_LATE = 5 * 60_000;

export type Half = 'sending' | 'hearing';

/** The whole seconds a change took, or null when that was not slow. */
export const slowSeconds = (took: number): number | null => took > SLOW_AFTER && took < TOO_LATE ? Math.round(took / 1000) : null;

/**
 * Watches the items one open list hears of. Only an item added after this phone began looking
 * counts, so an old list, or what was added while it was asleep or had no signal, says nothing.
 */
export function arrivals(now: () => number = Date.now) {
  let since = now();
  const heard = new Set<string>();
  return {
    /** The phone is looking again: it woke, or its signal came back. */
    restart() { since = now(); },
    /** How late each item not heard of before is, in seconds, for the slow ones. */
    hear(items: readonly { id: string; createdAt: string }[]): number[] {
      return items.flatMap(item => {
        if (heard.has(item.id)) return [];
        heard.add(item.id);
        const added = Date.parse(item.createdAt);
        const seconds = added >= since ? slowSeconds(now() - added) : null;
        return seconds === null ? [] : [seconds];
      });
    },
  };
}

/** Calls `lost` when this page stops looking: no signal, or put away. Returns how to stop. */
export function onInterrupted(lost: () => void): () => void {
  const hidden = () => { if (document.visibilityState === 'hidden') lost(); };
  window.addEventListener('offline', lost);
  document.addEventListener('visibilitychange', hidden);
  return () => {
    window.removeEventListener('offline', lost);
    document.removeEventListener('visibilitychange', hidden);
  };
}

/** Runs `back` when this page is looking again. Returns how to stop. */
export function onReturned(back: () => void): () => void {
  const shown = () => { if (document.visibilityState === 'visible') back(); };
  window.addEventListener('online', back);
  document.addEventListener('visibilitychange', shown);
  return () => {
    window.removeEventListener('online', back);
    document.removeEventListener('visibilitychange', shown);
  };
}

/** Times a write until the server answers it. A write made or left waiting without a signal is not timed. */
export function timeWrite(write: Promise<void>, slow: (seconds: number) => void, now: () => number = Date.now): void {
  const began = now();
  let interrupted = !navigator.onLine;
  const stop = onInterrupted(() => { interrupted = true; });
  write.then(() => {
    const seconds = slowSeconds(now() - began);
    if (!interrupted && seconds !== null) slow(seconds);
    // unreported: a refused write is the shopping source's to report
  }).catch(() => {}).finally(stop);
}
