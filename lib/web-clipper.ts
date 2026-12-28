// The bookmark button a person presses on a recipe page in a computer's browser.
// It opens Julia and hands her the page that browser already read, from one tab to
// the other. It holds no sign-in: the tab it opens is signed in or asks to be.
// Any site can open Julia, so the button carries a secret made in this browser,
// and Julia hears nobody who does not know it. A site that cuts the two tabs apart
// leaves Julia with the link alone, which she reads as if it had been pasted.

import type { RecipeEvent } from './recipe-events.ts';

/** Room for a long recipe page with its comments, and under what the platform takes. */
export const MAX_REQUEST_BYTES = 2 * 1024 * 1024;

const KEY = 'julia.clip-key.v1';
const READY = 'julia-ready';
/** How long Julia waits for the page before reading the link herself. */
const PAGE_WAIT_MS = 5000;

export type ClippedPage = { url: string; html: string };

// Runs on the recipe site, so it is a string: nothing the build adds can come with it.
const PRESS = `(julia, key) => {
  const link = location.href;
  const page = document.documentElement.cloneNode(true);
  // A consent box's hidden heading would pass for the title, and only the live page knows what is hidden.
  const headings = page.querySelectorAll('h1');
  document.querySelectorAll('h1').forEach((heading, at) => { if (!heading.checkVisibility({ checkVisibilityCSS: true })) headings[at]?.remove(); });
  page.querySelectorAll('script:not([type="application/ld+json"]),style,svg,noscript,iframe,template,link').forEach(part => part.remove());
  page.querySelectorAll('[src^="data:"],[srcset*="data:"]').forEach(part => { part.removeAttribute('src'); part.removeAttribute('srcset'); });
  const html = page.outerHTML;
  const tab = window.open(julia + '/recipes/import#clip=' + encodeURIComponent(link) + '&key=' + key, '_blank');
  if (!tab) return alert('Your browser stopped Julia from opening. Allow pop-ups for this site, then press the button again.');
  window.addEventListener('message', event => {
    if (event.source === tab && event.origin === julia && event.data === '${READY}') tab.postMessage({ html, key }, julia);
  });
}`;

/** The secret this browser's button carries, made the first time it is asked for. */
export function buttonKey(): string {
  let key = window.localStorage.getItem(KEY);
  if (!key) {
    key = Array.from(window.crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    window.localStorage.setItem(KEY, key);
  }
  return key;
}

/** The address of the bookmark that sends pages to the Julia at `julia`. */
export const bookmarkFor = (julia: string, key: string) => `javascript:${encodeURIComponent(`(${PRESS})(${JSON.stringify(julia)},${JSON.stringify(key)});`)}`;

export type Clip = { link: string; key: string };

/** The web page a button says it was pressed on, or `null` when Julia was opened some other way. */
export function clippedFrom(hash: string): Clip | null {
  const sent = new URLSearchParams(hash.slice(1));
  try {
    const url = new URL(sent.get('clip') ?? '');
    return ['http:', 'https:'].includes(url.protocol) ? { link: url.href, key: sent.get('key') ?? '' } : null;
  } catch {
    return null;
  }
}

/** Whether the button that carried `key` was made in this browser. */
export const madeHere = (key: string) => key !== '' && key === window.localStorage.getItem(KEY);

/**
 * Asks the tab that opened this one for the page at `link`. Only that tab, still
 * on that site and knowing the button's secret, is listened to. `done` gets
 * `undefined` if no page arrives.
 * @returns stops waiting
 */
export function askForPage({ link, key }: Clip, done: (page?: ClippedPage) => void): () => void {
  const source = window.opener as Window | null;
  const site = new URL(link).origin;
  const listen = (event: MessageEvent) => {
    if (event.source !== source || event.origin !== site || event.data?.key !== key || typeof event.data.html !== 'string') return;
    stop();
    done({ url: link, html: event.data.html });
  };
  const timer = setTimeout(() => { stop(); done(); }, source ? PAGE_WAIT_MS : 0);
  const stop = () => { clearTimeout(timer); window.removeEventListener('message', listen); };
  if (source) {
    window.addEventListener('message', listen);
    source.postMessage(READY, site);
  }
  return stop;
}

/**
 * How a press of the button ended, to report. `ended` is `review`, `already-kept`,
 * `other-button` or the status Julia showed. Only `failed` is Julia's own fault;
 * the rest she refused or could not get, and said so.
 */
export function clipEvent(ended: string, received = false): RecipeEvent {
  if (ended === 'review' || ended === 'already-kept') {
    return { action: 'clip', outcome: 'ok', code: ended === 'already-kept' ? ended : received ? 'page-received' : 'page-not-received' };
  }
  return { action: 'clip', outcome: ended === 'failed' ? 'failed' : 'turned-away', code: ended };
}

/** What `/api/recipe-import` is sent: the page, or only its link if there is none or it is too big. */
export function importBody(link: string, page?: ClippedPage): string {
  const whole = page && JSON.stringify(page);
  return whole && new Blob([whole]).size <= MAX_REQUEST_BYTES ? whole : JSON.stringify({ url: link });
}
