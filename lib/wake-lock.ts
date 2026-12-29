// Keeps the screen from dimming or locking until the returned function is called. The browser
// takes the lock back whenever the page is hidden, so it is asked for again each time the page
// is seen. A browser with no wake lock is left alone.
export function keepScreenAwake(failed: (thrown: unknown) => void): () => void {
  if (!('wakeLock' in navigator)) return () => {};
  const asked: Promise<WakeLockSentinel | void>[] = [];
  const ask = () => {
    if (document.visibilityState === 'visible') asked.push(navigator.wakeLock.request('screen').catch(failed));
  };
  ask();
  document.addEventListener('visibilitychange', ask);
  return () => {
    document.removeEventListener('visibilitychange', ask);
    // A lock still on its way is let go when it arrives.
    for (const request of asked) void request.then(lock => lock?.release());
  };
}
