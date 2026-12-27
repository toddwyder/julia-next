// The most recipes the AI reads in one day: a spending guard against a loop or
// abuse. The count is one Firestore document per day, written with the reader's
// own sign-in, and firestore.rules lets it only go up by one.
import { FIREBASE_WEB_CONFIG } from '../firebase-project.ts';
import { FIRESTORE_HOST } from '../household-member.ts';

// Raised with AI_READS_PER_DAY on the server, see .env.example.
const DEFAULT_PER_DAY = 200;
// Both requests together, so the route still answers inside its own time.
const COUNT_MS = 3000;

export function readsPerDay(env: Record<string, string | undefined>) {
  const set = env.AI_READS_PER_DAY?.trim() ?? '';
  return /^\d+$/.test(set) ? Number(set) : DEFAULT_PER_DAY;
}

// Google's own daily counters reset at midnight Pacific time.
const pacificDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' });

/**
 * Takes one of the day's reads. `uncounted` means the count could not be read or
 * written; the caller reads the recipe anyway. It never throws.
 */
export async function countRead(request: Request, limit: number, at: number): Promise<'counted' | 'reached' | 'uncounted'> {
  try {
    const authorization = request.headers.get('authorization');
    if (!authorization || !FIREBASE_WEB_CONFIG) return 'uncounted';
    const documents = `projects/${FIREBASE_WEB_CONFIG.projectId}/databases/(default)/documents`;
    const name = `${documents}/usage/ai-reads-${pacificDay.format(at)}`;
    const headers = { Authorization: authorization, 'Content-Type': 'application/json' };
    const signal = AbortSignal.timeout(COUNT_MS);

    // Looked at first, so that a turned-away reading is not added to the count.
    const stored = await fetch(`${FIRESTORE_HOST}/v1/${name}`, { headers, signal, cache: 'no-store' });
    if (!stored.ok && stored.status !== 404) return 'uncounted';
    const before = stored.ok ? Number((await stored.json()).fields?.count?.integerValue) : 0;
    if (before >= limit) return 'reached';

    // The database adds the one itself and says what it came to, so two readings
    // at once cannot both take the last place.
    const added = await fetch(`${FIRESTORE_HOST}/v1/${documents}:commit`, {
      method: 'POST', headers, signal, cache: 'no-store',
      body: JSON.stringify({ writes: [{ transform: { document: name, fieldTransforms: [{ fieldPath: 'count', increment: { integerValue: '1' } }] } }] }),
    });
    if (!added.ok) return 'uncounted';
    const count = Number((await added.json()).writeResults?.[0]?.transformResults?.[0]?.integerValue);
    if (!Number.isInteger(count)) return 'uncounted';
    return count > limit ? 'reached' : 'counted';
  } catch {
    return 'uncounted';
  }
}
