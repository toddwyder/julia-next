'use client';

import { useEffect, useRef } from 'react';

// Installs public/sw.js and hands it what this page has already loaded, which it did not see
// being fetched, so that the shopping list opens with no signal after one visit.
export default function KeepOffline({ onFailed }: { onFailed?: (thrown: unknown) => void }) {
  const failed = useRef(onFailed);
  const ready = Boolean(onFailed);
  useEffect(() => { failed.current = onFailed; });
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    let current = true;
    // Each kind of failure once a page, however many files it struck.
    const told = new Set<string>();
    const hear = (event: MessageEvent) => {
      const { type, code } = event.data ?? {};
      if (type !== 'offline-failed' || told.has(code)) return;
      told.add(code);
      failed.current?.({ code });
    };
    navigator.serviceWorker.addEventListener('message', hear);
    navigator.serviceWorker.startMessages();
    const hand = async () => {
      const { active } = await navigator.serviceWorker.ready;
      if (!current) return;
      const loaded = performance.getEntriesByType('resource').map(entry => entry.name);
      const linked = [...document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[src], link[href]')]
        .map(element => ('src' in element ? element.src : element.href));
      active?.postMessage({ type: 'keep', urls: ['/', '/shopping', ...linked, ...loaded] });
    };
    navigator.serviceWorker.register('/sw.js').then(hand).catch(thrown => failed.current?.(thrown));
    // Again once the page has settled, for what loaded late.
    const later = setTimeout(hand, 3000);
    window.addEventListener('online', hand);
    return () => {
      current = false;
      clearTimeout(later);
      navigator.serviceWorker.removeEventListener('message', hear);
      window.removeEventListener('online', hand);
    };
  // Again once there is someone to report to.
  }, [ready]);
  return null;
}
