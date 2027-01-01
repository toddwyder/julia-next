// Which Julia this server is. The real site is the production deployment of the Vercel project
// below. The test site (JUL-511) is that project's one permanent branch, with settings of its own
// that name a Firebase project of its own, so nothing done there reaches the household's data. A
// build or a server of the test site refuses to start on any other settings.
import { HOUSEHOLD_WEB_CONFIG } from './firebase-household-config.js';

export const REAL_VERCEL_PROJECT_ID = 'prj_aLufIsVzqwHdoEbjY4SIY6RGAvsX';

/** The branch whose pushes publish the test site, and the address Vercel keeps on it. */
export const TEST_SITE_BRANCH = 'preview/test-site';
export const TEST_SITE_ADDRESS = 'julia-next-test.vercel.app';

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

/** The household's Firebase project, where the real recipes and shopping list are. */
export const HOUSEHOLD = HOUSEHOLD_WEB_CONFIG.projectId;

/**
 * The only jobs that may reach the household's project. A `watched` job is an agent's run that
 * reads the database, so it keeps to the day's free allowance (scripts/doorway.ts). The household's
 * own jobs, such as its backup, are never held back by that.
 */
export const HOUSEHOLD_JOBS = {
  'live-site': { watched: false },
  'live-check': { watched: true },
  smoke: { watched: false },
  backup: { watched: false },
  restore: { watched: false },
  // The importer of cookbook recipes. Not watched: a watched job can be stopped halfway through.
  'recipe-import': { watched: false },
  'keep-sync': { watched: false },
  observe: { watched: false },
  'publish-rules': { watched: false },
  provisioning: { watched: false },
} as const;
export type Job = keyof typeof HOUSEHOLD_JOBS;

export const notAllowed = (who: string) =>
  `Refused: ${who} is not on the list of jobs that may reach the household's project ${HOUSEHOLD}. Use the emulator, or the test site's project ${TEST_SITE_FIREBASE_CONFIG.projectId}.`;

export function admit(job: string): Job {
  if (!Object.hasOwn(HOUSEHOLD_JOBS, job)) throw new Error(notAllowed(job || 'a job with no name'));
  return job as Job;
}

/**
 * Said by name, built from the test site's branch, or found on any Vercel project but the real one,
 * so that a test site that has lost JULIA_SITE is still not taken for the real Julia or a demo.
 */
export const isTestSite = (env: Env) =>
  env.JULIA_SITE === 'test' || env.VERCEL_GIT_COMMIT_REF === TEST_SITE_BRANCH
  || Boolean(env.VERCEL_PROJECT_ID && env.VERCEL_PROJECT_ID !== REAL_VERCEL_PROJECT_ID);

/**
 * Which job this Vercel deployment is, or null for every build and server that is not the real
 * Julia. Only the settings Vercel itself gives the real project count: `JULIA_JOB` typed anywhere
 * else names nothing. The one preview that counts is live-check's (scripts/live-check.ts).
 */
export function vercelJob(env: Env): 'live-site' | 'live-check' | null {
  if (env.VERCEL !== '1' || env.VERCEL_PROJECT_ID !== REAL_VERCEL_PROJECT_ID || isTestSite(env)) return null;
  if (env.VERCEL_ENV === 'production') return 'live-site';
  return env.VERCEL_ENV === 'preview' && env.JULIA_JOB === 'live-check' ? 'live-check' : null;
}

/**
 * The same, asked while the app is built: it fails the build where the answer would be a guess,
 * so that the real Julia is never served with another project's data.
 */
export function buildJob(env: Env): ReturnType<typeof vercelJob> {
  if (env.VERCEL === '1' && (!env.VERCEL_ENV || !env.VERCEL_PROJECT_ID)) {
    throw new Error('Refused: this Vercel build does not say which project and environment it is, so it cannot be told whether it is the real Julia.');
  }
  const job = vercelJob(env);
  if (env.JULIA_JOB && env.JULIA_JOB !== job) throw new Error(notAllowed(`a build naming JULIA_JOB=${env.JULIA_JOB}`));
  return job;
}

/**
 * The settings a running server is judged by: a build made as the test site stays the test site,
 * whatever the server is started with. `builtAs` is what next.config.mjs wrote into the build.
 */
export const startupSettings = (env: Env, builtAs: string | undefined): Env =>
  builtAs === 'test' ? { ...env, JULIA_SITE: 'test' } : env;

/**
 * Throws on a test site whose settings are not all the test project's. `env` is passed whole, so
 * that what is read is what the server was started with and not what the build wrote into the code.
 */
export function refuseWrongSettings(env: Env): void {
  if (!isTestSite(env)) {
    // The real Julia names no Firebase settings: its own are built in. So settings that name the
    // real household, anywhere but its own Vercel project, are a test app given production's file.
    const real = Object.entries(SETTINGS).filter(([name, key]) => env[name] === HOUSEHOLD_WEB_CONFIG[key]).map(([name]) => name);
    if (real.length && env.VERCEL_PROJECT_ID !== REAL_VERCEL_PROJECT_ID) {
      throw new Error(`Refused: ${real.join(', ')} name the real household, and this is not shown to be the real site.`);
    }
    return;
  }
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
