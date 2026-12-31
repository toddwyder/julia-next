// Publishes the `julia-test` branch to the test site (JUL-511) by calling its deploy hook, which
// can do that and nothing else. Run it after pushing `julia-test`. No Vercel login or token is used.
//
//   node scripts/publish-test-site.ts
//
// The hook's address was left on this server by scripts/setup-test-vercel.ts and is never printed.
// Once 70 of the day's deployments are used it is refused (scripts/preview-stop.ts).
// Exit 0: Vercel took the request. 1: it was refused, or Vercel did not take it; `pnpm observe` shows that as stage=test-site-publish
// (JULIA_TEST_SITE_TEST=1 marks the event as a test).
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { sendAxiomEvent } from '../lib/delivery-events.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { onePassword } from './observe-read.ts';
import { previewStop } from './preview-stop.ts';
import { Refusal, safeMessage } from './safe-error.ts';

export const HOOK_FILE = join(homedir(), '.local/state/julia-secrets/test-site-deploy-hook');

/** Tells `pnpm observe` that setting up or publishing the test site failed. It never throws. */
export async function reportFailure(stage: 'test-site-setup' | 'test-site-publish'): Promise<void> {
  try {
    const env = { AXIOM_TOKEN: await onePassword('Julia Axiom', 'AXIOM_TOKEN'), AXIOM_DATASET };
    const test = process.env.JULIA_TEST_SITE_TEST === '1' ? 'yes' : undefined;
    const sent = await sendAxiomEvent('julia-next.delivery', ['stage', 'outcome', 'test'], { stage, outcome: 'failed', test }, { env });
    if (sent.status !== 'sent') throw new Error(sent.status);
  } catch {
    console.error('Could not send the failure to Axiom');
  }
}

export async function callHook(file = HOOK_FILE): Promise<void> {
  let url: string;
  try {
    url = readFileSync(file, 'utf8').trim();
  } catch {
    throw new Refusal(`there is no deploy hook in ${file}; scripts/setup-test-vercel.ts makes it`);
  }
  // A failure's own message can quote the address, so none of it is passed on.
  const response = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(30_000) }).catch(() => null);
  if (!response?.ok) throw new Refusal(`the deploy hook did not take the request (${response?.status ?? 'no answer'})`);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const refusal = await previewStop('publishing the test site');
  if (refusal) {
    console.error(refusal);
    process.exitCode = 1;
  } else callHook().then(() => console.log('publishing the julia-test branch to the test site'), async thrown => {
    console.error(safeMessage(thrown));
    await reportFailure('test-site-publish');
    process.exitCode = 1;
  });
}
