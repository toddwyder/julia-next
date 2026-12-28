// The most recipes the AI reads in one day: a spending guard against a loop or
// abuse. The count is one Firestore document per day, written with the reader's
// own sign-in, and firestore.rules lets it only go up by one.
import { FIREBASE_WEB_CONFIG } from '../firebase-project.ts';
import { FIRESTORE_HOST } from '../household-member.ts';
import { claimedEmail, libraryFor } from '../test-household.ts';

// Raised with AI_READS_PER_DAY on the server, see .env.example.
const DEFAULT_PER_DAY = 200;
// Every request together, so the route still answers inside its own time.
const COUNT_MS = 3000;
// How often the write is tried while other readings keep changing the count.
const TRIES = 20;

export function readsPerDay(env: Record<string, string | undefined>) {
  const set = env.AI_READS_PER_DAY?.trim() ?? '';
  return /^\d+$/.test(set) ? Number(set) : DEFAULT_PER_DAY;
}

// Google's own daily counters reset at midnight Pacific time.
const pacificDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' });

/**
 * The stored number, or null when it is no count. Only the console or the Admin
 * SDK can store anything but a whole number, and a whole double is read as one.
 */
function countIn(document: { fields?: { count?: { integerValue?: string; doubleValue?: number } } }) {
  const { integerValue, doubleValue } = document.fields?.count ?? {};
  const count = Number(integerValue ?? doubleValue);
  return Number.isInteger(count) && count >= 0 ? count : null;
}

type Taken = 'counted' | 'reached' | 'uncounted' | 'contended' | 'gone';

/**
 * Takes one of the day's reads. Only `counted` adds to the count. `uncounted`
 * means Firestore could not be read or written, and the caller reads the recipe
 * anyway. `contended` means it works but others kept changing the count, and
 * `gone` that the caller left before a place was taken. It never throws.
 */
export async function countRead(request: Request, limit: number, at: number): Promise<Taken> {
  let contended = false;
  try {
    const authorization = request.headers.get('authorization');
    if (!authorization || !FIREBASE_WEB_CONFIG) return 'uncounted';
    const documents = `projects/${FIREBASE_WEB_CONFIG.projectId}/databases/(default)/documents`;
    const name = `${documents}/${libraryFor(claimedEmail(request)).usage}/ai-reads-${pacificDay.format(at)}`;
    const headers = { Authorization: authorization, 'Content-Type': 'application/json' };
    const signal = AbortSignal.timeout(COUNT_MS);
    const look = async () => {
      const response = await fetch(`${FIRESTORE_HOST}/v1/${name}`, { headers, signal, cache: 'no-store' });
      if (response.status === 404) return { count: 0, updateTime: undefined };
      if (!response.ok) return null;
      const document = await response.json();
      return { count: countIn(document), updateTime: document.updateTime as string };
    };

    let seen = await look();
    for (let attempt = 0; seen && attempt < TRIES; attempt += 1) {
      const { count, updateTime } = seen;
      if (count === null || count >= limit) return 'reached';
      if (request.signal.aborted) return 'gone';
      // Written only if nobody has written since it was looked at, so two
      // readings cannot take the same place and a refused one adds nothing.
      const added = await fetch(`${FIRESTORE_HOST}/v1/${documents}:commit`, {
        method: 'POST', headers, signal, cache: 'no-store',
        body: JSON.stringify({ writes: [{
          update: { name, fields: { count: { integerValue: String(count + 1) } } },
          currentDocument: updateTime ? { updateTime } : { exists: false },
        }] }),
      });
      if (added.ok) return 'counted';
      // A write that lost to another is refused in several ways, the rules'
      // among them. What tells it from a failure is that the count has moved.
      seen = await look();
      if (!seen) break;
      if (added.status !== 409 && seen.updateTime === updateTime) return 'uncounted';
      contended = true;
      await new Promise(resolve => setTimeout(resolve, Math.random() * 50));
    }
  } catch {}
  return contended ? 'contended' : 'uncounted';
}
