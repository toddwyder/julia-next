import { SENTRY_OPTIONS } from './delivery-events.ts';
import { sendsToSentry, testTag } from './test-events.ts';

// Boot telemetry for the minimal Julia web app.
//
// A cold start is recorded in Axiom. Sentry is only readied, so that errors
// raised from then on are caught: it is sent nothing, because every event there
// reads as something broken.
//
// This module is deliberately dependency-injectable: the network client
// (`fetchImpl`) and the Sentry client (`sentryImpl`) can both be supplied by
// the caller, which keeps it unit-testable without touching the network or
// initializing a real Sentry client. Nothing here ever throws: a missing
// configuration or a failing external call must never break page rendering,
// so every external call is wrapped and downgraded to a `console.warn`.

const AXIOM_EVENT_NAME = 'julia-next.boot';
const AXIOM_INGEST_BASE = 'https://api.axiom.co/v1/datasets';

type SentryClient = { init: (options: { dsn: string }) => unknown };

/** Returns which vendors were configured, and so attempted. */
export async function emitBootEvents({ env = process.env, fetchImpl = fetch, sentryImpl }: {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  sentryImpl?: SentryClient;
} = {}): Promise<{ sentry: boolean; axiom: boolean }> {
  const attempted = { sentry: false, axiom: false };

  // Once readied, Sentry catches every error by itself, so a preview, a local run or an emulator run never is.
  if (env.NEXT_PUBLIC_SENTRY_DSN && sendsToSentry(env)) {
    attempted.sentry = true;
    try {
      const sentry: SentryClient = sentryImpl ?? (await import('@sentry/node'));
      sentry.init({ dsn: env.NEXT_PUBLIC_SENTRY_DSN, ...SENTRY_OPTIONS });
    } catch (err) {
      console.warn('julia-next: sentry init failed:', err instanceof Error ? err.message : err);
    }
  }

  if (env.AXIOM_TOKEN && env.AXIOM_DATASET) {
    attempted.axiom = true;
    try {
      const event = {
        event: AXIOM_EVENT_NAME,
        _time: new Date().toISOString(),
        ...testTag(env),
      };
      await fetchImpl(`${AXIOM_INGEST_BASE}/${env.AXIOM_DATASET}/ingest`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.AXIOM_TOKEN}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify([event]),
        signal: AbortSignal.timeout(5000),
      });
    } catch (err) {
      console.warn('julia-next: axiom boot event failed:', err instanceof Error ? err.message : err);
    }
  }

  return attempted;
}
