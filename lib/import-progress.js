// A half-done import, held for this browser tab only. A phone may drop the page
// while the cook is copying the recipe from another tab, and it comes back here.
// Only that and a reload bring it back; opening Import starts afresh.

const KEY = 'julia.import-progress.v1';

/**
 * @typedef {{ input: string, failedLink: string, review: { id: string, draft: object } | null }} ImportProgress
 */

/**
 * Remembers where the import stands, or forgets it when there is nothing to come back to.
 * A browser that refuses to store it only loses the comeback, so nothing is reported.
 * @param {string} scope the library the import is for, so another person signing in does not get it
 * @param {ImportProgress} progress
 */
export function saveProgress(scope, { input, failedLink, review }) {
  try {
    if (input || failedLink || review) window.sessionStorage.setItem(KEY, JSON.stringify({ scope, input, failedLink, review }));
    else window.sessionStorage.removeItem(KEY);
  } catch { /* storage is full or switched off */ }
}

/**
 * @param {string} scope
 * @returns {ImportProgress | null}
 */
export function loadProgress(scope) {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(KEY));
    if (saved?.scope !== scope) return null;
    const review = typeof saved.review?.id === 'string' && Array.isArray(saved.review.draft?.leftOut) ? saved.review : null;
    return { input: String(saved.input ?? ''), failedLink: String(saved.failedLink ?? ''), review };
  } catch {
    return null;
  }
}

/**
 * Whether the browser itself brought this page back: a reload, or a page it had
 * dropped and loaded again. Following a link or typing the address is neither.
 */
export function cameBack() {
  const [page] = window.performance.getEntriesByType('navigation');
  if (!page || new URL(page.name).pathname !== window.location.pathname) return false;
  return page.type === 'reload' || page.type === 'back_forward' || document.wasDiscarded === true;
}
