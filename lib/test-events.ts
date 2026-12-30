import { isTestSite } from './site.ts';

type Env = Record<string, string | undefined>;

export const inProduction = (env: Env) => env.VERCEL_ENV === 'production' || env.VERCEL_TARGET_ENV === 'production';

// Every Sentry issue counts in `pnpm observe` and `pnpm triage`, whatever its tags, so only the
// production app sends one. An app on the emulators is not it, whatever else it says: a proof run
// forces failures on purpose.
export const sendsToSentry = (env: Env) => inProduction(env) && !isTestSite(env) && env.NEXT_PUBLIC_FIREBASE_EMULATOR !== '1';

// An event from anything but the production deployment is a test: a local server or a preview that
// holds production's Axiom token writes into the dataset `pnpm observe` and `pnpm triage` read. One
// sent while the app runs on emulators says so, wherever it runs. The test site is a production
// deployment of its own, so its events name it.
export const testTag = (env: Env = process.env): { test?: 'emulator' | 'julia-test' | 'yes' } => {
  if (env.NEXT_PUBLIC_FIREBASE_EMULATOR === '1') return { test: 'emulator' };
  if (isTestSite(env)) return { test: 'julia-test' };
  return inProduction(env) ? {} : { test: 'yes' };
};
