import { EMULATED, EMULATOR, FIREBASE_WEB_CONFIG } from './firebase-project.ts';

const HOST = EMULATED ? `http://${EMULATOR.authHost}/identitytoolkit.googleapis.com` : 'https://identitytoolkit.googleapis.com';

/**
 * The address of a live sign-in to Julia's Firebase project, asked of Firebase itself: the lookup
 * answers only for a token its own project issued and has not expired. null when it is not one,
 * or its address is unverified, as a self-made password account's is.
 * Server code does not use firebase-admin, which does not load on Vercel's runtime.
 */
export async function signedInEmail(token: string): Promise<string | null> {
  if (!FIREBASE_WEB_CONFIG) return null;
  try {
    const response = await fetch(`${HOST}/v1/accounts:lookup?key=${FIREBASE_WEB_CONFIG.apiKey}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: token }), cache: 'no-store', signal: AbortSignal.timeout(5000),
    });
    const user = response.ok ? (await response.json()).users?.[0] : null;
    return user?.localId && user.emailVerified && user.email ? user.email : null;
  } catch {
    return null;
  }
}
