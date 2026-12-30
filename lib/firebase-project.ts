// The one place that says which project and which Google addresses the app and our scripts use.
// Firebase web config identifies the project; it is not a secret. Access is
// decided by firestore.rules. With nothing chosen it is the test site's project (lib/site.ts):
// only the real Julia's own build, or a job on the list there, gets the household's.
// NEXT_PUBLIC_FIREBASE_EMULATOR=1 points the app at local emulators under a demo project instead.
import firebaseJson from '../firebase.json' with { type: 'json' };
import { HOUSEHOLD_WEB_CONFIG } from './firebase-household-config.js';
import { admit, TEST_SITE_FIREBASE_CONFIG, type Job } from './site.ts';

export const EMULATED = process.env.NEXT_PUBLIC_FIREBASE_EMULATOR === '1';

// The proof project is a throwaway one used to record the proof. It is the only
// project with test users, and its sign-in door opens only when the build is
// pointed at it, so the household project keeps Google sign-in alone.
export const PROOF_PROJECT_ID = 'julia-household-proof';

// A test run names its own emulators (lib/firebase-emulators.ts). Unnamed, they
// are the ones started by hand from firebase.json.
const byHand = ({ host, port }: { host: string; port: number }) => `${host}:${port}`;
export const EMULATOR = {
  projectId: process.env.NEXT_PUBLIC_EMULATOR_PROJECT_ID || 'demo-julia',
  authHost: process.env.NEXT_PUBLIC_AUTH_EMULATOR_HOST || byHand(firebaseJson.emulators.auth),
  firestoreHost: process.env.NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST || byHand(firebaseJson.emulators.firestore),
};

export const FIRESTORE_ORIGIN = EMULATED ? `http://${EMULATOR.firestoreHost}` : 'https://firestore.googleapis.com';
export const AUTH_ORIGIN = EMULATED ? `http://${EMULATOR.authHost}/identitytoolkit.googleapis.com` : 'https://identitytoolkit.googleapis.com';

const DEMO = { apiKey: 'demo-key', authDomain: `${EMULATOR.projectId}.firebaseapp.com`, projectId: EMULATOR.projectId };

type WebConfig = { apiKey: string; authDomain: string; projectId: string; appId?: string };

// Read as literals so Next inlines them into the browser bundle.
function fromEnv(): WebConfig | null {
  const apiKey = process.env.NEXT_PUBLIC_FIREBASE_API_KEY;
  const authDomain = process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN;
  const projectId = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  const appId = process.env.NEXT_PUBLIC_FIREBASE_APP_ID;
  return apiKey && authDomain && projectId && appId ? { apiKey, authDomain, projectId, appId } : null;
}

export function resolveConfig({ emulated, envConfig, fallback }: { emulated: boolean; envConfig?: WebConfig | null; fallback: WebConfig }): WebConfig {
  if (emulated) return DEMO;
  return envConfig ?? fallback;
}

export function usesProofProject(config: { projectId?: string } | null | undefined): boolean {
  return config?.projectId === PROOF_PROJECT_ID;
}

// JULIA_BUILD_JOB is written into a build by next.config.mjs (lib/site.ts `buildJob`). A script that
// imports this has none, so it is on the test site until it names its job with `jobConfig`.
export const FIREBASE_WEB_CONFIG = resolveConfig({
  emulated: EMULATED, envConfig: fromEnv(), fallback: process.env.JULIA_BUILD_JOB ? HOUSEHOLD_WEB_CONFIG : TEST_SITE_FIREBASE_CONFIG,
});

/** The household's settings, for a listed job; the emulators' in an emulator run. */
export function jobConfig(job: Job): WebConfig {
  admit(job);
  return resolveConfig({ emulated: EMULATED, fallback: HOUSEHOLD_WEB_CONFIG });
}

export const ON_PROOF_PROJECT = usesProofProject(FIREBASE_WEB_CONFIG);
