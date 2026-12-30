// Tells `pnpm observe` that the end-of-turn check for a free builder slot broke. With
// JULIA_FREE_SLOT_TEST=1 the event is marked as a test.
import { recordRecipeEvent } from '../lib/recipe-events.ts';
import { AXIOM_DATASET, redact } from './observe-plan.ts';
import { onePassword, secrets } from './observe-read.ts';

async function eventEnv(): Promise<Record<string, string | undefined>> {
  const optional = (item: string, field: string) => onePassword(item, field).catch(() => undefined);
  return {
    AXIOM_TOKEN: await optional('Julia Axiom', 'AXIOM_TOKEN'),
    AXIOM_DATASET,
    NEXT_PUBLIC_SENTRY_DSN: await optional('Julia Sentry', 'NEXT_PUBLIC_SENTRY_DSN'),
    VERCEL_ENV: process.env.JULIA_FREE_SLOT_TEST === '1' ? 'development' : 'production',
  };
}

/** Never throws: a report that does not arrive must not keep the turn open. */
export async function reportFreeSlotFailure(code: 'threw' | 'timeout', options?: { env: Record<string, string | undefined>; [key: string]: unknown }) {
  try {
    const result = await recordRecipeEvent({ action: 'free-slot', outcome: 'failed', code }, options ?? { env: await eventEnv() });
    console.error(`free-slot: reported the failure: Axiom ${result.axiom.status}, Sentry ${result.sentry?.status}.`);
  } catch (error) {
    console.error(redact(`free-slot: could not report the failure: ${error instanceof Error ? error.message : String(error)}`, secrets));
  }
}
