import { EMULATED, EMULATOR, FIREBASE_WEB_CONFIG } from './firebase-project.ts';
import { claimedEmail, libraryFor } from './test-household.ts';

export const FIRESTORE_HOST = EMULATED ? `http://${EMULATOR.firestoreHost}` : 'https://firestore.googleapis.com';

/**
 * Whether the caller is in the household, asked the way the browser asks it:
 * firestore.rules lets only a member read household/members, so the caller's
 * own sign-in token either opens it or does not.
 * Answers with the status this caller deserves.
 */
export async function householdMemberStatus(request: Request, timeLimitMs = 5000): Promise<200 | 401 | 403 | 503> {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
  if (!token || !FIREBASE_WEB_CONFIG) return 401;
  const response = await fetch(`${FIRESTORE_HOST}/v1/projects/${FIREBASE_WEB_CONFIG.projectId}/databases/(default)/documents/${libraryFor(claimedEmail(request)).members.join('/')}`, {
    headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal: AbortSignal.timeout(timeLimitMs),
  }).catch(() => null);
  await response?.body?.cancel();
  if (response?.ok) return 200;
  if (response?.status === 403) return 403;
  return response && response.status < 500 ? 401 : 503;
}
