// Tells the server what happened to a sign-in, a save, an import or the move. The body
// holds only the action, the outcome, a short code and a count.
//
// A report is written down in this browser before it is sent, and is crossed off only when
// the server has answered for it. One the server did not get, with no connection, a closed
// tab or a fault on the way, is sent again on the next load, when the connection returns, or
// with the next report. A report the server got but could not answer may arrive twice.
import type { RecipeEvent } from './recipe-events.ts';

export const UNSENT_KEY = 'julia:unsent-reports';
/** Beyond this the oldest are let go. */
const MOST_KEPT = 50;

type Unsent = { id: string; event: RecipeEvent };
type User = { getIdToken: () => Promise<string> };
/** Where reports wait and how they are sent: this browser, unless a test says otherwise. */
export type Browser = {
  store: () => Pick<Storage, 'getItem' | 'setItem'>;
  post: (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number }>;
};

const here: Browser = { store: () => window.localStorage, post: (url, init) => fetch(url, init) };

// Reports on their way now, so that a second call does not send them again.
const sending = new Set<string>();

// A browser that keeps nothing still sends each report once.
function unsent(browser: Browser): Unsent[] {
  try {
    const kept = JSON.parse(browser.store().getItem(UNSENT_KEY) ?? '[]');
    return Array.isArray(kept) ? kept : [];
  } catch { return []; }
}

function keep(browser: Browser, reports: Unsent[]): boolean {
  try {
    browser.store().setItem(UNSENT_KEY, JSON.stringify(reports.slice(-MOST_KEPT)));
    return true;
  } catch { return false; }
}

/**
 * Sends every report still waiting, and `also` any that could not be written down.
 * The token is asked for at once, so a sign-out right after still gets them sent.
 */
export function sendUnsentReports(user: User, browser: Browser = here, also: Unsent[] = []): Promise<void> {
  const reports = [...unsent(browser), ...also].filter(({ id }) => !sending.has(id));
  if (!reports.length) return Promise.resolve();
  reports.forEach(({ id }) => sending.add(id));
  return user.getIdToken().then(async token => {
    for (const { id, event } of reports) {
      const answer = await browser.post('/api/recipe-events', {
        method: 'POST',
        keepalive: true,
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(event),
      }).catch(() => null);
      // 400 is a report the server will never take.
      if (answer && (answer.ok || answer.status === 400)) keep(browser, unsent(browser).filter(one => one.id !== id));
    }
  }).catch(() => {}).finally(() => reports.forEach(({ id }) => sending.delete(id)));
}

/** Returns nothing the screen should wait on. */
export function reportRecipeEvent(user: User, event: RecipeEvent, browser: Browser = here): Promise<void> {
  const report = { id: crypto.randomUUID(), event };
  const written = keep(browser, [...unsent(browser), report]);
  return sendUnsentReports(user, browser, written ? [] : [report]);
}

export function errorCode(thrown: unknown): string {
  const { code } = (thrown ?? {}) as { code?: unknown };
  return typeof code === 'string' ? code : 'unknown';
}
