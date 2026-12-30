// Stops an agent from starting a preview or test-site deployment once 70 of Vercel's 100 a day are
// used (JUL-519), so that the other 30 stay for the real Julia. It counts with `pnpm vercel-cap`.
//
// The pre-push hook `pnpm install-preview-stop` sets up runs it for a push to a `preview/` branch or
// to `temp-live-check`, and scripts/publish-test-site.ts asks it before pushing the test site's branch.
// A push to `main`, a release and a rollback are never asked about.
//
// A count that cannot be read, in whole or in part, refuses too. A refusal is sent to Axiom, where
// `pnpm observe` shows it as `outcome=failed` with `stage=preview-stop`; JULIA_PREVIEW_STOP_TEST=1
// marks that event as a test. JULIA_PREVIEW_STOP_FORCE_COUNT=70 (or more) refuses without reading
// Vercel, to prove the stop without using up deployments. It can only refuse, never allow.
//
//   node scripts/preview-stop.ts <what is being started>    exit 0: go ahead. 1: refused.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { sendAxiomEvent } from '../lib/delivery-events.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { keptKey } from './observe-read.ts';
import { liveVercel, run } from './vercel-cap.ts';

export const STOP_AT = 70;

export type Sources = {
  env: NodeJS.ProcessEnv;
  count: () => ReturnType<typeof run>;
  report: (why: 'over-limit' | 'unread', test: boolean) => Promise<void>;
};

async function report(why: string, test: boolean): Promise<void> {
  const env = { AXIOM_TOKEN: await keptKey('Julia Axiom', 'AXIOM_TOKEN'), AXIOM_DATASET };
  const fields = { stage: 'preview-stop', outcome: 'failed', code: why, test: test ? 'yes' : undefined };
  const sent = await sendAxiomEvent('julia-next.delivery', ['stage', 'outcome', 'code', 'test'], fields, { env });
  if (sent.status !== 'sent') throw new Error(`Axiom answered ${sent.status}`);
}

const real: Sources = { env: process.env, count: () => run(liveVercel, Date.now()), report };

/** Why `what` must not be started, or null to go ahead. */
export async function previewStop(what: string, { env, count, report: tell }: Sources = real): Promise<string | null> {
  const forced = Number(env.JULIA_PREVIEW_STOP_FORCE_COUNT);
  let why: 'over-limit' | 'unread';
  let said: string;
  if (forced >= STOP_AT) {
    [why, said] = ['over-limit', `a forced count of ${forced} deployments`];
  } else {
    const answer = await count();
    if (answer.code === 0 && !answer.partial) return null;
    why = answer.code === 2 || answer.code === 0 ? 'unread' : 'over-limit';
    said = why === 'unread' ? `the deployment count could not be read in full. ${answer.line}` : answer.line;
  }
  const test = env.JULIA_PREVIEW_STOP_TEST === '1' || forced >= STOP_AT;
  await tell(why, test).catch(() => console.error('Could not send the refusal to Axiom'));
  return `Refused: ${what}, because ${said}\n`
    + `Previews and the test site stop at ${STOP_AT} of the day's deployments; the rest are kept for the real Julia.`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const refusal = await previewStop(process.argv.slice(2).join(' ') || 'a deployment');
  if (refusal) {
    console.error(refusal);
    process.exitCode = 1;
  }
}
