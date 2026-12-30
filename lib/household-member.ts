import { EMULATED, EMULATOR, FIREBASE_WEB_CONFIG } from './firebase-project.ts';

export const FIRESTORE_HOST = EMULATED ? `http://${EMULATOR.firestoreHost}` : 'https://firestore.googleapis.com';

/**
 * Whether the caller may have a recipe read: someone in the household, or the test household
 * (lib/test-household.ts). Asked the way the browser asks it: firestore.rules lets only a member
 * read a household's list, so the caller's own sign-in token either opens it or does not.
 * Answers with the status this caller deserves, and whether it was the test household's list that
 * let them in.
 */
export async function householdMemberStatus(request: Request, timeLimitMs = 5000): Promise<{ status: 200 | 401 | 403 | 503; test?: boolean }> {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
  if (!token || !FIREBASE_WEB_CONFIG) return { status: 401 };
  const documents = `${FIRESTORE_HOST}/v1/projects/${FIREBASE_WEB_CONFIG.projectId}/databases/(default)/documents`;
  const signal = AbortSignal.timeout(timeLimitMs);
  const open = async (household: string) => {
    const response = await fetch(`${documents}/${household}/members`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store', signal }).catch(() => null);
    await response?.body?.cancel();
    return response;
  };
  let response = await open('household');
  const test = response?.status === 403;
  if (test) response = await open('testHousehold');
  if (response?.ok) return { status: 200, test };
  if (response?.status === 403) return { status: 403 };
  return { status: response && response.status < 500 ? 401 : 503 };
}
