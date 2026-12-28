import { EMULATED, EMULATOR, FIREBASE_WEB_CONFIG } from './firebase-project.ts';

const HOST = EMULATED ? `http://${EMULATOR.authHost}/identitytoolkit.googleapis.com` : 'https://identitytoolkit.googleapis.com';

/**
 * Whether the token is a live sign-in to Julia's Firebase project, asked of Firebase
 * itself: the lookup answers only for a token its own project issued and has not expired.
 * Server code does not use firebase-admin, which does not load on Vercel's runtime.
 */
export async function isSignedInToken(token: string): Promise<boolean> {
  if (!FIREBASE_WEB_CONFIG) return false;
  try {
    const response = await fetch(`${HOST}/v1/accounts:lookup?key=${FIREBASE_WEB_CONFIG.apiKey}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: token }), cache: 'no-store', signal: AbortSignal.timeout(5000),
    });
    return response.ok && Boolean((await response.json()).users?.[0]?.localId);
  } catch {
    return false;
  }
}
