// Publishes a commit to the test site (JUL-511): pushes it to the test site's branch and waits until
// the fixed address serves it. The push itself uses no Vercel login or token; the stop below reads the
// 1Password Vercel token to count the day's deployments.
//
//   node scripts/publish-test-site.ts [ref]     the ref is HEAD unless named
//
// Vercel builds no commit it has seen before, so what is pushed is an empty commit on top of the
// ref, and the branch is replaced, not added to. Once 70 of the day's deployments are used, or when
// they cannot be counted, it is refused before anything is pushed (scripts/preview-stop.ts).
// Exit 0: the site serves it. 1: it was refused, which `pnpm observe` shows as stage=preview-stop,
// or it failed, shown as stage=test-site-publish (JULIA_TEST_SITE_TEST=1 marks that one as a test).
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';

import { sendAxiomEvent } from '../lib/delivery-events.ts';
import { TEST_SITE_ADDRESS, TEST_SITE_BRANCH } from '../lib/site.ts';
import { servesDirectly } from './fixed-address.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { onePassword } from './observe-read.ts';
import { previewStop } from './preview-stop.ts';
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

type Publishing = {
  git?: Git;
  stop?: (what: string) => Promise<string | null>;
  serves?: (origin: string, commit: string) => Promise<boolean>;
  pause?: () => Promise<unknown>;
};

/**
 * What the pre-push hook on this server said, if it is what stopped the push: it asks the same stop
 * again, and has reported it.
 */
const hookRefusal = (thrown: unknown) => /^Refused: [\s\S]*?(?=\n(?:error:|fatal:)|$(?![\s\S]))/m.exec(String((thrown as { stderr?: unknown }).stderr ?? ''))?.[0].trim();

/** Publishes `ref` and answers null once the site serves it, or why the stop refused it, already reported. */
export async function publish(ref: string, {
  git = gitIn(ROOT), stop = previewStop, serves = servesDirectly, pause = () => new Promise(done => setTimeout(done, 10_000)),
}: Publishing = {}): Promise<string | null> {
  const refusal = await stop('publishing the test site');
  if (refusal) return refusal;
  let commit: string;
  try {
    commit = push(ref, git);
  } catch (thrown) {
    const refused = hookRefusal(thrown);
    if (refused) return refused;
    throw thrown;
  }
  console.log(`pushed ${commit} to ${TEST_SITE_BRANCH}; waiting for Vercel`);
  for (let tries = 0; tries < 60; tries += 1) {
    if (await serves(`https://${TEST_SITE_ADDRESS}`, commit)) {
      console.log(`https://${TEST_SITE_ADDRESS} serves ${commit.slice(0, 8)}`);
      return null;
    }
    await pause();
  }
  throw new Refusal(`https://${TEST_SITE_ADDRESS} did not serve ${commit.slice(0, 8)} within ten minutes`);
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  publish(process.argv[2] ?? 'HEAD').then(refusal => {
    if (!refusal) return;
    console.error(refusal);
    process.exitCode = 1;
  }, async thrown => {
    console.error(safeMessage(thrown));
    await reportFailure('test-site-publish');
    process.exitCode = 1;
  });
}
