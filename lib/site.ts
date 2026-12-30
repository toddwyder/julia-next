// Which Julia this server is. The real site is the Vercel project below. The test site (JUL-511) is
// a second Vercel project with a Firebase project of its own, so nothing done there reaches the
// household's data. A build or a server of the test site refuses to start on any other settings.
import { HOUSEHOLD_WEB_CONFIG } from './firebase-household-config.js';

export const REAL_VERCEL_PROJECT_ID = 'prj_aLufIsVzqwHdoEbjY4SIY6RGAvsX';

/** The test site's Firebase project, as its web app names it. Not a secret. */
export const TEST_SITE_FIREBASE_CONFIG = {
  apiKey: 'AIzaSyDTa2e-Ln7pzPdyM2c7v_FARUkn-9rnCR4',
  authDomain: 'julia-test-261230.firebaseapp.com',
  projectId: 'julia-test-261230',
  appId: '1:1058377899307:web:947e0b6ef3efe24090796e',
};

const SETTINGS = {
  NEXT_PUBLIC_FIREBASE_API_KEY: 'apiKey',
  NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: 'authDomain',
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: 'projectId',
  NEXT_PUBLIC_FIREBASE_APP_ID: 'appId',
} as const;

type Env = Record<string, string | undefined>;

/**
 * Said by name, or found on any Vercel project but the real one, so that a test project that has
 * lost JULIA_SITE is still not taken for the real Julia.
 */
export const isTestSite = (env: Env) =>
  env.JULIA_SITE === 'test' || Boolean(env.VERCEL_PROJECT_ID && env.VERCEL_PROJECT_ID !== REAL_VERCEL_PROJECT_ID);

/**
 * Throws on a test site whose settings are not all the test project's. `env` is passed whole, so
 * that what is read is what the server was started with and not what the build wrote into the code.
 */
export function refuseWrongSettings(env: Env): void {
  if (!isTestSite(env)) return;
  const wrong = Object.entries(SETTINGS).flatMap(([name, key]) => {
    const value = env[name];
    if (!value) return [`${name} is missing`];
    if (value === TEST_SITE_FIREBASE_CONFIG[key]) return [];
    return [value === HOUSEHOLD_WEB_CONFIG[key] ? `${name} is the real household's` : `${name} is not the test project's`];
  });
  if (env.NEXT_PUBLIC_FIREBASE_EMULATOR === '1') wrong.push('NEXT_PUBLIC_FIREBASE_EMULATOR is set');
  if (wrong.length) {
    throw new Error(`Refused: this is the Julia test site, and it runs only on ${TEST_SITE_FIREBASE_CONFIG.projectId}. ${wrong.join('; ')}.`);
  }
}
