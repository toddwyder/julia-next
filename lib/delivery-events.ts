// Selected delivery facts only: never worker streams, prompts or credentials.
import { SENTRY_PRIVACY_OPTIONS } from './sentry-privacy.js';
import { isTestSite } from './site.ts';
import { sendsToSentry, testTag } from './test-events.ts';

type Env = Record<string, string | undefined>;
export type Delivery = { status: 'sent' | 'failed' | 'unconfigured' | 'test-not-sent'; eventId?: string; httpStatus?: number; reason?: string };
// A test hands in its own env, fetch, Sentry module or Sentry transport.
type Options = { env?: Env; fetchImpl?: any; sentryImpl?: any; transport?: unknown };

// How long Sentry's answer may follow the flush that sent the event.
const ANSWER = 1000;

/** Marks everything sent while the app runs on emulators, so that no test event passes for the household's. */
const emulatorTag = (env: Env): { test?: string } => (env.NEXT_PUBLIC_FIREBASE_EMULATOR === '1' ? { test: 'emulator' } : {});

/**
 * How every server process starts Sentry, at boot (boot-events.ts) or on its first report. A report
 * sent again after a refusal looks like the one before it, so Sentry's de-duplication is off.
 */
export const SENTRY_OPTIONS = Object.freeze({
  ...SENTRY_PRIVACY_OPTIONS,
  integrations: (defaults: { name: string }[]) => defaults.filter(integration => integration.name !== 'Dedupe'),
});

// Sends only the named `keys` of `fields`, and only string or number values. A list of them goes
// as that many events in the one request.
export async function sendAxiomEvent(name: string, keys: string[], fields: Record<string, unknown> | Record<string, unknown>[], { env = process.env, fetchImpl = fetch }: Options = {}): Promise<Delivery> {
  if (!env.AXIOM_TOKEN || !env.AXIOM_DATASET) return { status: 'unconfigured' };
  const time = new Date().toISOString();
  const events = [fields].flat().map(one => {
    const event: Record<string, unknown> = { event: name, _time: time, ...emulatorTag(env) };
    for (const key of keys) {
      if (['string', 'number'].includes(typeof one[key])) event[key] = one[key];
    }
    return event;
  });
  try {
    const response = await fetchImpl(`https://api.axiom.co/v1/datasets/${encodeURIComponent(env.AXIOM_DATASET)}/ingest`, {
      method: 'POST', headers: { Authorization: `Bearer ${env.AXIOM_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(events), signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return { status: 'failed', httpStatus: response.status };
    const result = await response.json();
    return result.ingested === events.length && result.failed === 0 ? { status: 'sent' } : { status: 'failed', reason: 'ingestion did not confirm one accepted event' };
  } catch { return { status: 'failed', reason: 'Axiom ingestion failed' }; }
}

/**
 * Sent only when Sentry answers that it took the event: a flush succeeds on a refusal too.
 */
export async function captureApplicationError(error: unknown, context: { routePath?: string; routeType?: string; fingerprint?: string[]; browser?: 'headless' }, { env = process.env, fetchImpl, sentryImpl, transport }: Options = {}): Promise<Delivery> {
  // The test site sends Sentry nothing, where every issue counts against the real Julia. Its server
  // errors go to Axiom, marked as its own, for `pnpm observe --site test`: the route, never the words.
  if (isTestSite(env)) {
    return sendAxiomEvent('julia-next.application-error', ['outcome', 'action', 'code', 'commit', 'test'], {
      outcome: 'failed', action: context.routeType, code: context.routePath, commit: env.VERCEL_GIT_COMMIT_SHA, ...testTag(env),
    }, { env, fetchImpl });
  }
  if (!env.NEXT_PUBLIC_SENTRY_DSN) return { status: 'unconfigured' };
  if (!sendsToSentry(env)) return { status: 'test-not-sent' };
  let stopListening: (() => void) | undefined;
  try {
    const sentry = sentryImpl ?? await import('@sentry/node');
    if (!sentry.isInitialized?.()) {
      sentry.init({ dsn: env.NEXT_PUBLIC_SENTRY_DSN, ...SENTRY_OPTIONS, ...(transport ? { transport } : {}) });
    }
    const client = sentry.getClient?.();
    let wanted: string | undefined;
    let answered: Promise<{ statusCode?: number } | undefined> | undefined;
    if (client?.on) {
      answered = new Promise(resolve => {
        stopListening = client.on('afterSendEvent', (event: { event_id?: string }, response: { statusCode?: number }) => {
          if (event.event_id === wanted) resolve(response);
        });
      });
    }
    const eventId: string | undefined = sentry.captureException(error, {
      tags: { route: context.routePath, routeType: context.routeType, ...(context.browser ? { browser: context.browser } : {}), ...testTag(env) },
      ...(context.fingerprint ? { fingerprint: context.fingerprint } : {}),
    });
    wanted = eventId;
    if (!eventId || !await sentry.flush(5000)) return { status: 'failed', reason: 'Sentry did not flush the application exception' };
    if (answered) {
      const response = await Promise.race([answered, new Promise<undefined>(resolve => setTimeout(resolve, ANSWER))]);
      const status = response?.statusCode;
      if (!status || status < 200 || status >= 300) return { status: 'failed', reason: 'Sentry did not accept the application exception', ...(status ? { httpStatus: status } : {}) };
    }
    return { status: 'sent', eventId };
  } catch { return { status: 'failed', reason: 'Sentry application exception failed' }; }
  finally { stopListening?.(); }
}
