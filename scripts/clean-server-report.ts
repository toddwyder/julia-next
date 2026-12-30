// Tells `pnpm observe` that a `pnpm clean-server --apply` failed. The disk alert tells Todd's phone
// from `cleaner.json`; this is what `pnpm triage` hands to a builder. With JULIA_CLEAN_TEST=1 the
// event is marked as a test.
import { recordRecipeEvent } from '../lib/recipe-events.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { onePassword } from './observe-read.ts';

/** The clean threw, could not read what it needed, or could not remove something it had listed. */
export type CleanFailure = 'threw' | 'unreadable' | 'not-removed';

async function eventEnv(): Promise<Record<string, string | undefined>> {
  const optional = (item: string, field: string) => onePassword(item, field).catch(() => undefined);
  return {
    AXIOM_TOKEN: await optional('Julia Axiom', 'AXIOM_TOKEN'),
    AXIOM_DATASET,
    NEXT_PUBLIC_SENTRY_DSN: await optional('Julia Sentry', 'NEXT_PUBLIC_SENTRY_DSN'),
    VERCEL_ENV: process.env.JULIA_CLEAN_TEST === '1' ? 'development' : 'production',
  };
}

/** Never throws: a report that does not arrive must not hide the failure it is about. */
export async function reportCleanFailure(code: CleanFailure, options?: { env: Record<string, string | undefined>; [key: string]: unknown }) {
  try {
    const result = await recordRecipeEvent({ action: 'clean-server', outcome: 'failed', code }, options ?? { env: await eventEnv() });
    console.log(`Reported the failure: Axiom ${result.axiom.status}, Sentry ${result.sentry?.status}.`);
  } catch (error) {
    console.log(`Could not report the failure: ${error instanceof Error ? error.message : String(error)}`);
  }
}
