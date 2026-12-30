// Publishes a commit to the test site (JUL-511): pushes it to the test site's branch and waits until
// the fixed address serves it. No Vercel login or token is used.
//
//   node scripts/publish-test-site.ts [ref]     the ref is HEAD unless named
//
// Vercel builds no commit it has seen before, so what is pushed is an empty commit on top of the
// ref, and the branch is replaced, not added to. Exit 0: the site serves it. 1: it does not, and
// `pnpm observe` shows that as stage=test-site-publish (JULIA_TEST_SITE_TEST=1 marks it as a test).
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';

import { sendAxiomEvent } from '../lib/delivery-events.ts';
import { TEST_SITE_ADDRESS, TEST_SITE_BRANCH } from '../lib/site.ts';
import { servesDirectly } from './fixed-address.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { onePassword } from './observe-read.ts';
import { Refusal, safeMessage } from './safe-error.ts';

const ROOT = join(import.meta.dirname, '..');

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

export type Git = (...args: string[]) => string;
const gitIn = (cwd: string): Git => (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** Pushes `ref`'s files to the test site's branch as a commit of their own, and answers with it. */
export function push(ref: string, git: Git = gitIn(ROOT)): string {
  const source = git('rev-parse', '--verify', `${ref}^{commit}`);
  const commit = git('commit-tree', `${source}^{tree}`, '-p', source, '-m', `test site: publish ${source.slice(0, 8)}`);
  git('push', '--quiet', '--force', 'origin', `${commit}:refs/heads/${TEST_SITE_BRANCH}`);
  return commit;
}

async function main(): Promise<void> {
  const commit = push(process.argv[2] ?? 'HEAD');
  console.log(`pushed ${commit} to ${TEST_SITE_BRANCH}; waiting for Vercel`);
  for (let tries = 0; tries < 60; tries += 1) {
    if (await servesDirectly(`https://${TEST_SITE_ADDRESS}`, commit)) return console.log(`https://${TEST_SITE_ADDRESS} serves ${commit.slice(0, 8)}`);
    await new Promise(done => setTimeout(done, 10_000));
  }
  throw new Refusal(`https://${TEST_SITE_ADDRESS} did not serve ${commit.slice(0, 8)} within ten minutes`);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  main().catch(async thrown => {
    console.error(safeMessage(thrown));
    await reportFailure('test-site-publish');
    process.exitCode = 1;
  });
}
