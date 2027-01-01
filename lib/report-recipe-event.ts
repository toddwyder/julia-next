// Tells the server what happened to a sign-in, a save, the move or the shopping list. The body
// holds only the action, the outcome, a Firebase error code and a count. A failure is kept on
// the device until the server has it, so one that happens with no signal, or just before the
// page reloads, is still told.
type Reporter = { getIdToken: () => Promise<string> };
type Report = { action: string; outcome: string; code?: string; count?: number; timing?: object[] };

const HELD_KEY = 'julia.unsent-reports.v1';
const HELD_MOST = 20;
const sending = new Set<string>();

function held(): { id: string; event: Report }[] {
  try {
    const kept = JSON.parse(window.localStorage.getItem(HELD_KEY) ?? '[]');
    return Array.isArray(kept) ? kept : [];
  } catch {
    return [];
  }
}

function keep(reports: { id: string; event: Report }[]) {
  try {
    window.localStorage.setItem(HELD_KEY, JSON.stringify(reports.slice(-HELD_MOST)));
  } catch {
    // A browser that denies storage still sends at once.
  }
}

// The token is asked for at once, so a signOut right after still gets reported.
function send(user: Reporter, event: Report, id?: string) {
  if (id) sending.add(id);
  // A sign-in that throws at once is a failed send like any other: this is also called from listeners.
  let asked: Promise<string>;
  try {
    asked = user.getIdToken();
  } catch (thrown) {
    asked = Promise.reject(thrown);
  }
  asked
    .then(token => fetch('/api/recipe-events', {
      method: 'POST',
      keepalive: true,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(event),
    }))
    // A body the server will never take is dropped, anything else is tried again.
    .then(response => { if (id && (response.ok || response.status === 400)) keep(held().filter(report => report.id !== id)); })
    .catch(() => {})
    .finally(() => { if (id) sending.delete(id); });
}

// A page served without HTTPS has no `crypto.randomUUID`. The id only tells held reports apart.
function reportId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }
}

/** Returns nothing so no caller can make the screen wait on reporting, and never throws into one. */
export function reportRecipeEvent(user: Reporter, event: Report) {
  try {
    if (event.outcome !== 'failed') {
      // A failure is kept below. Anything else made with no connection waits here for it.
      if (navigator.onLine) send(user, event);
      else window.addEventListener('online', () => send(user, event), { once: true });
      return;
    }
    const id = reportId();
    keep([...held(), { id, event }]);
    send(user, event, id);
  } catch {
    // There is nowhere to report that reporting failed.
  }
}

// A person closing Google's window, or pressing Sign in twice, is no failure.
const GAVE_UP = new Set(['auth/popup-closed-by-user', 'auth/cancelled-popup-request']);

/** Nobody is signed in to send it, so the device holds it for the next sign-in. */
export function reportSignInFailure(thrown: unknown) {
  const code = errorCode(thrown);
  if (!GAVE_UP.has(code)) keep([...held(), { id: reportId(), event: { action: 'sign-in', outcome: 'failed', code } }]);
}

const uncaught = new Set<string>();

/** Reports what nothing caught, by its kind alone and each kind once a page load. Returns what stops listening. */
export function reportUncaught(user: Reporter) {
  const tell = (thrown: unknown) => {
    const code = errorCode(thrown);
    if (uncaught.has(code)) return;
    uncaught.add(code);
    reportRecipeEvent(user, { action: 'screen', outcome: 'failed', code });
  };
  const errored = (event: ErrorEvent) => tell(event.error);
  const rejected = (event: PromiseRejectionEvent) => tell(event.reason);
  window.addEventListener('error', errored);
  window.addEventListener('unhandledrejection', rejected);
  return () => {
    window.removeEventListener('error', errored);
    window.removeEventListener('unhandledrejection', rejected);
  };
}

/** Tries again with the failures the server does not have yet. */
export function sendHeldReports(user: Reporter) {
  for (const { id, event } of held()) if (!sending.has(id)) send(user, event, id);
}

export function errorCode(thrown: unknown): string {
  const { code, name } = (thrown ?? {}) as { code?: unknown; name?: unknown };
  if (typeof code === 'string') return code;
  // A browser's own errors carry a number for a code, and say what went wrong in the name.
  return typeof name === 'string' && /^[A-Za-z]{1,59}$/.test(name) ? name.toLowerCase() : 'unknown';
}
