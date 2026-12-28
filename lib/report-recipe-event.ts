// Tells the server what happened to a sign-in, a save, an import, the move or the shopping list.
// The body holds only the action, the outcome, a short code and a few counts. What went wrong or
// was turned away is kept on the device until the server has it, so one that happens with no
// signal, or just before the page reloads, is still told.
type Reporter = { getIdToken: () => Promise<string> };
type Report = { action: string; outcome: string; code?: string; count?: number };
/** Where reports wait and how they are sent: this browser, unless a test says otherwise. */
export type Browser = {
  store: () => Pick<Storage, 'getItem' | 'setItem'>;
  post: (url: string, init: RequestInit) => Promise<{ ok: boolean; status: number }>;
};
const here: Browser = { store: () => window.localStorage, post: (url, init) => fetch(url, init) };

const HELD_KEY = 'julia.unsent-reports.v1';
const HELD_MOST = 20;
const sending = new Set<string>();

function held(browser: Browser): { id: string; event: Report }[] {
  try {
    const kept = JSON.parse(browser.store().getItem(HELD_KEY) ?? '[]');
    return Array.isArray(kept) ? kept : [];
  } catch {
    return [];
  }
}

function keep(browser: Browser, reports: { id: string; event: Report }[]): boolean {
  try {
    browser.store().setItem(HELD_KEY, JSON.stringify(reports.slice(-HELD_MOST)));
    return true;
  } catch {
    // A browser that denies storage still sends at once.
    return false;
  }
}

// The token is asked for at once, so a signOut right after still gets reported.
function send(user: Reporter, event: Report, browser: Browser, id?: string): Promise<void> {
  if (id) sending.add(id);
  return user.getIdToken()
    .then(token => browser.post('/api/recipe-events', {
      method: 'POST',
      keepalive: true,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(event),
    }))
    // A body the server will never take is dropped, anything else is tried again.
    .then(response => { if (id && (response.ok || response.status === 400)) keep(browser, held(browser).filter(report => report.id !== id)); })
    .catch(() => {})
    .finally(() => { if (id) sending.delete(id); });
}

/** Returns nothing the screen should wait on. */
export function reportRecipeEvent(user: Reporter, event: Report, browser: Browser = here): Promise<void> {
  // With no connection a report waits for it.
  const offline = globalThis.navigator?.onLine === false;
  if (event.outcome === 'ok') {
    if (!offline) return send(user, event, browser);
    window.addEventListener('online', () => send(user, event, browser), { once: true });
    return Promise.resolve();
  }
  const id = crypto.randomUUID();
  const written = keep(browser, [...held(browser), { id, event }]);
  if (!offline) return send(user, event, browser, id);
  // `sendHeldReports` may have it on its way, or already delivered, by the time this hears.
  window.addEventListener('online', () => {
    if (!sending.has(id) && (!written || held(browser).some(report => report.id === id))) send(user, event, browser, id);
  }, { once: true });
  return Promise.resolve();
}

/** Tries again with the reports the server does not have yet. */
export async function sendHeldReports(user: Reporter, browser: Browser = here): Promise<void> {
  await Promise.all(held(browser).filter(({ id }) => !sending.has(id)).map(({ id, event }) => send(user, event, browser, id)));
}

export function errorCode(thrown: unknown): string {
  const { code, name } = (thrown ?? {}) as { code?: unknown; name?: unknown };
  if (typeof code === 'string') return code;
  // A browser's own errors carry a number for a code, and say what went wrong in the name.
  return typeof name === 'string' && /^[A-Za-z]{1,59}$/.test(name) ? name.toLowerCase() : 'unknown';
}
