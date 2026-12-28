// So is anything the test household does on production (lib/test-household.ts).
import { isTestEmail } from './test-household.ts';

type Env = Record<string, string | undefined>;

export const inProduction = (env: Env) => env.VERCEL_ENV === 'production' || env.VERCEL_TARGET_ENV === 'production';

// An event from anything but the production deployment is a test: a local server or a preview that
// holds production's Axiom token writes into the dataset `pnpm observe` and `pnpm triage` read. One
// sent while the app runs on emulators says so, wherever it runs.
export const testTag = (env: Env = process.env, email?: string): { test?: 'emulator' | 'yes' } => {
  if (env.NEXT_PUBLIC_FIREBASE_EMULATOR === '1') return { test: 'emulator' };
  return !isTestEmail(email) && inProduction(env) ? {} : { test: 'yes' };
};
