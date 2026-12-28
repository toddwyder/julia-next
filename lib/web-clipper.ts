// The bookmark button a person presses on a recipe page in a computer's browser.
// It opens Julia and hands her the page that browser already read, from one tab to
// the other. It holds no sign-in: the tab it opens is signed in or asks to be.
// A site that cuts the two tabs apart leaves Julia with the link alone, which she
// reads as if it had been pasted.

/** Room for a long recipe page with its comments, and under what the platform takes. */
export const MAX_REQUEST_BYTES = 2 * 1024 * 1024;

const CLIP = '#clip=';
const READY = 'julia-ready';
/** How long Julia waits for the page before reading the link herself. */
const PAGE_WAIT_MS = 5000;

export type ClippedPage = { url: string; html: string };

// Runs on the recipe site, so it is a string: nothing the build adds can come with it.
const PRESS = `(julia) => {
  const link = location.href;
  const page = document.documentElement.cloneNode(true);
  page.querySelectorAll('script:not([type="application/ld+json"]),style,svg,noscript,iframe,template,link').forEach(part => part.remove());
  page.querySelectorAll('[src^="data:"],[srcset*="data:"]').forEach(part => { part.removeAttribute('src'); part.removeAttribute('srcset'); });
  const html = page.outerHTML;
  const tab = window.open(julia + '/recipes/import${CLIP}' + encodeURIComponent(link), '_blank');
  if (!tab) return alert('Your browser stopped Julia from opening. Allow pop-ups for this site, then press the button again.');
  window.addEventListener('message', event => {
    if (event.source === tab && event.origin === julia && event.data === '${READY}') tab.postMessage({ html }, julia);
  });
}`;

/** The address of the bookmark that sends pages to the Julia at `julia`. */
export const bookmarkFor = (julia: string) => `javascript:${encodeURIComponent(`(${PRESS})(${JSON.stringify(julia)});`)}`;

/** The web page the bookmark was pressed on, or `null` when Julia was opened some other way. */
export function clippedLink(hash: string): string | null {
  if (!hash.startsWith(CLIP)) return null;
  try {
    const url = new URL(decodeURIComponent(hash.slice(CLIP.length)));
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Asks the tab that opened this one for the page at `link`. Only that tab, still
 * on that site, is listened to. `done` gets `undefined` if no page arrives.
 * @returns stops waiting
 */
export function askForPage(link: string, done: (page?: ClippedPage) => void): () => void {
  const source = window.opener as Window | null;
  const site = new URL(link).origin;
  const listen = (event: MessageEvent) => {
    if (event.source !== source || event.origin !== site || typeof event.data?.html !== 'string') return;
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

/** What `/api/recipe-import` is sent: the page, or only its link if there is none or it is too big. */
export function importBody(link: string, page?: ClippedPage): string {
  const whole = page && JSON.stringify(page);
  return whole && new Blob([whole]).size <= MAX_REQUEST_BYTES ? whole : JSON.stringify({ url: link });
}
