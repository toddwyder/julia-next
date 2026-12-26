// A half-done import, held for this browser tab only. A phone may drop the page
// while the cook is copying the recipe from another tab, and it comes back here.
// Only that and a reload bring it back; opening Import starts afresh.

const KEY = 'julia.import-progress.v1';

export interface ImportDraft {
  leftOut: unknown[];
  [field: string]: unknown;
}

export interface ImportReview {
  id: string;
  draft: ImportDraft;
}

export interface ImportProgress {
  input: string;
  failedLink: string;
  review: ImportReview | null;
}

/**
 * Remembers where the import stands, or forgets it when there is nothing to come back to.
 * A browser that refuses to store it only loses the comeback, so nothing is reported.
 * @param scope the library the import is for, so another person signing in does not get it
 */
export function saveProgress(scope: string, { input, failedLink, review }: ImportProgress): void {
  try {
    if (input || failedLink || review) window.sessionStorage.setItem(KEY, JSON.stringify({ scope, input, failedLink, review }));
    else window.sessionStorage.removeItem(KEY);
  } catch { /* storage is full or switched off */ }
}

/** What `saveProgress` stored, read back without trusting its shape. */
interface Stored {
  scope?: unknown;
  input?: unknown;
  failedLink?: unknown;
  review?: { id?: unknown; draft?: { leftOut?: unknown } } | null;
}

function isReview(review: Stored['review']): review is ImportReview {
  return typeof review?.id === 'string' && Array.isArray(review.draft?.leftOut);
}

export function loadProgress(scope: string): ImportProgress | null {
  try {
    const saved: Stored | null = JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null');
    if (saved?.scope !== scope) return null;
    const review = isReview(saved.review) ? saved.review : null;
    return { input: String(saved.input ?? ''), failedLink: String(saved.failedLink ?? ''), review };
  } catch {
    return null;
  }
}

/**
 * Whether the browser itself brought this page back: a reload, or a page it had
 * dropped and loaded again. Following a link or typing the address is neither.
 */
export function cameBack(): boolean {
  const [page] = window.performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  if (!page || new URL(page.name).pathname !== window.location.pathname) return false;
  // Chromium sets `wasDiscarded`; the DOM types do not list it.
  return page.type === 'reload' || page.type === 'back_forward' || (document as Document & { wasDiscarded?: boolean }).wasDiscarded === true;
}
