'use client';

import { useEffect } from 'react';

// Installs public/sw.js and hands it what this page has already loaded, which it did not see
// being fetched, so that the shopping list opens with no signal after one visit.
export default function KeepOffline() {
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    let current = true;
    const hand = async () => {
      const { active } = await navigator.serviceWorker.ready;
      if (!current) return;
      const loaded = performance.getEntriesByType('resource').map(entry => entry.name);
      const linked = [...document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[src], link[href]')]
        .map(element => ('src' in element ? element.src : element.href));
      active?.postMessage({ type: 'keep', urls: ['/', '/shopping', ...linked, ...loaded] });
    };
    navigator.serviceWorker.register('/sw.js').then(hand).catch(() => {});
    // Again once the page has settled, for what loaded late.
    const later = setTimeout(hand, 3000);
    window.addEventListener('online', hand);
    return () => {
      current = false;
      clearTimeout(later);
      window.removeEventListener('online', hand);
    };
  }, []);
  return null;
}
