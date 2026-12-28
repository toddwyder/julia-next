// An event from anything but the production deployment is a test: a local server or a preview that
// holds production's Axiom token writes into the dataset `pnpm observe` and `pnpm triage` read.
// So is anything the test household does on production (lib/test-household.ts).
import { isTestEmail } from './test-household.ts';

export const testTag = (env: Record<string, string | undefined> = process.env, email?: string): { test?: 'yes' } =>
  !isTestEmail(email) && (env.VERCEL_ENV === 'production' || env.VERCEL_TARGET_ENV === 'production') ? {} : { test: 'yes' };
