// The bookmark button a person presses on a recipe page in a computer's browser.
// It opens Julia and hands her the page that browser already read, from one tab to
// the other. The page's recipe data also goes in the address Julia is opened at,
// so that it arrives when the two tabs cannot talk. It holds no sign-in: the tab it opens is signed in or asks to be.
// Any site can open Julia, so the button carries a secret made in this browser,
// and Julia hears nobody who does not know it. A site that cuts the two tabs apart
// leaves Julia with the link alone, which she reads as if it had been pasted.
//
// The Chrome extension in chrome-extension/ does the same without those limits. It opens Julia
// itself and hands her the page inside her own tab, so no recipe site can come between them.

import type { RecipeEvent } from './recipe-events.ts';

/** Room for a long recipe page with its comments, and under what the platform takes. */
export const MAX_REQUEST_BYTES = 2 * 1024 * 1024;

const KEY = 'julia.clip-key.v1';
const READY = 'julia-ready';
/** How long Julia waits for the page before reading the link herself. */
const PAGE_WAIT_MS = 5000;

/** The most recipe data, as written in an address, that goes in one. Chrome takes 2MB. */
const MAX_ADDRESS_RECIPE = 1_000_000;

export type ClippedPage = { url: string; html?: string; jsonLd?: unknown[] };

/**
 * Reads the page it runs in, as the browser shows it: its address, its recipe data and its own text.
 * It runs on the recipe site, so it is a string: nothing the build adds can come with it. The
 * bookmark button carries it, and scripts/pack-extension.ts puts it in the Chrome extension.
 */
export const READ_PAGE = `() => {
  const jsonLd = [];
  const find = node => {
    if (Array.isArray(node)) return node.forEach(find);
    if (!node || typeof node !== 'object') return;
    if (![].concat(node['@type']).includes('Recipe')) return find(node['@graph']);
    const { review, comment, ...recipe } = node;
    jsonLd.push(recipe);
  };
  document.querySelectorAll('script[type="application/ld+json"]').forEach(script => { try { find(JSON.parse(script.textContent)); } catch {} });
  const page = document.documentElement.cloneNode(true);
  // A consent box's hidden heading would pass for the title, and only the live page knows what is hidden.
  const headings = page.querySelectorAll('h1');
  document.querySelectorAll('h1').forEach((heading, at) => { if (!heading.checkVisibility({ checkVisibilityCSS: true })) headings[at]?.remove(); });
  page.querySelectorAll('script:not([type="application/ld+json"]),style,svg,noscript,iframe,template,link').forEach(part => part.remove());
  page.querySelectorAll('[src^="data:"],[srcset*="data:"]').forEach(part => { part.removeAttribute('src'); part.removeAttribute('srcset'); });
  return { url: location.href, html: page.outerHTML, ...(jsonLd.length ? { jsonLd } : {}) };
}`;

const PRESS = `(julia, key) => {
  const { url, html, jsonLd } = (${READ_PAGE})();
  const data = jsonLd ? encodeURIComponent(JSON.stringify(jsonLd)) : '';
  const tab = window.open(julia + '/recipes/import#clip=' + encodeURIComponent(url) + '&key=' + key + (data && data.length < ${MAX_ADDRESS_RECIPE} ? '&recipe=' + data : ''), '_blank');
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

/** A press: of the bookmark button, which carries this browser's `key`, or of the extension, which names what it `sent`. */
export type Clip = { link: string; key: string; jsonLd?: unknown[] } | { link: string; sent: string };

/** The recipe data a button put in the address, if it put any that can be read. */
function recipeData(written: string | null): unknown[] | undefined {
  try {
    const data: unknown = JSON.parse(written ?? '');
    return Array.isArray(data) && data.length ? data : undefined;
  } catch {
    return undefined;
  }
}

/** The web page a button says it was pressed on, or `null` when Julia was opened some other way. */
export function clippedFrom(hash: string): Clip | null {
  const sent = new URLSearchParams(hash.slice(1));
  try {
    const url = new URL(sent.get('clip') ?? '');
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    const extension = sent.get('sent');
    if (extension) return { link: url.href, sent: extension };
    const jsonLd = recipeData(sent.get('recipe'));
    return { link: url.href, key: sent.get('key') ?? '', ...(jsonLd ? { jsonLd } : {}) };
  } catch {
    return null;
  }
}

/** Whether the button that carried `key` was made in this browser. */
export const madeHere = (key: string) => key !== '' && key === window.localStorage.getItem(KEY);

/**
 * Gets the page a press brought, from the extension or from the tab the bookmark button was
 * pressed in. `done` gets `undefined` when none came.
 * @returns stops waiting
 */
export const askForPage = (clip: Clip, done: (page?: ClippedPage) => void): (() => void) =>
  'sent' in clip ? askExtension(clip, done) : askOpener(clip, done);

/**
 * Asks the extension's script in this tab for the page. It speaks from this very window, which no
 * other site can do, so what it says is taken.
 */
function askExtension({ link, sent }: Extract<Clip, { sent: string }>, done: (page?: ClippedPage) => void): () => void {
  const listen = ({ source, origin, data }: MessageEvent) => {
    if (source !== window || origin !== window.location.origin || data?.key !== sent) return;
    stop();
    const { html, jsonLd } = (data.page ?? {}) as Partial<ClippedPage>;
    done(html || jsonLd ? { url: link, ...(html ? { html } : {}), ...(jsonLd ? { jsonLd } : {}) } : undefined);
  };
  const timer = setTimeout(() => { stop(); done(); }, PAGE_WAIT_MS);
  const stop = () => { clearTimeout(timer); window.removeEventListener('message', listen); };
  window.addEventListener('message', listen);
  window.postMessage(READY, window.location.origin);
  return stop;
}

/**
 * Asks the tab that opened this one for the page at `link`. Only that tab, still
 * on that site and knowing the button's secret, is listened to. `done` gets the
 * recipe data from the address too, and that alone if no page arrives, or
 * `undefined` if there is neither.
 * @returns stops waiting
 */
function askOpener({ link, key, jsonLd }: Extract<Clip, { key: string }>, done: (page?: ClippedPage) => void): () => void {
  const source = window.opener as Window | null;
  const site = new URL(link).origin;
  const listen = (event: MessageEvent) => {
    if (event.source !== source || event.origin !== site || event.data?.key !== key || typeof event.data.html !== 'string') return;
    stop();
    done({ url: link, html: event.data.html, ...(jsonLd ? { jsonLd } : {}) });
  };
  const timer = setTimeout(() => { stop(); done(jsonLd ? { url: link, jsonLd } : undefined); }, source ? PAGE_WAIT_MS : 0);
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
 * the rest she refused or could not get, and said so. With `page`, what the button
 * brought: the page's length, its recipes' count and whether a recipe came of it.
 */
export function clipEvent(ended: string, page?: ClippedPage | 'nothing'): RecipeEvent {
  const came = page && page !== 'nothing' ? page : undefined;
  const found = ended === 'review' || ended === 'already-kept';
  const brought = page ? { page: came?.html?.length ?? 0, jsonld: came?.jsonLd?.length ?? 0, found: found ? 'yes' as const : 'no' as const } : {};
  if (found) {
    return { action: 'clip', outcome: 'ok', code: ended === 'already-kept' ? ended : came?.html ? 'page-received' : 'page-not-received', ...brought };
  }
  return { action: 'clip', outcome: ended === 'failed' ? 'failed' : 'turned-away', code: ended, ...brought };
}

/** What `/api/recipe-import` is sent: the page, or without one, or when it is too big, its link and recipe data. */
export function importBody(link: string, page?: ClippedPage): string {
  const whole = page && JSON.stringify(page);
  if (whole && new Blob([whole]).size <= MAX_REQUEST_BYTES) return whole;
  return JSON.stringify({ url: link, ...(page?.jsonLd ? { jsonLd: page.jsonLd } : {}) });
}
