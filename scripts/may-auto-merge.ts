// May GitHub finish this pull request by itself?
//   pnpm may-auto-merge 123             say whether it may
//   pnpm may-auto-merge 123 --enable    and if so turn auto-merge on for the reviewed commit only
//   pnpm may-auto-merge 123 --revoke    turn auto-merge off unless the newest review clears this head
//
// CI asks the third question on every pull request run (scripts/check-branch-pr.ts), about the commit
// that started the run: with auto-merge on, the required check fails unless GitHub answers with that
// commit and the newest review clears it, so GitHub cannot merge an unreviewed push. A bot's pull request is left alone: Renovate merges its own small updates this way.
//
// It may when the newest "## Proof review" comment has a "Reviewed commit: <sha>" line naming the
// head and nothing under "### Fixes within the approved sentence", the description's Proof section
// is filled in and every check is green. It never may for a change to firestore.rules (those are
// published by hand before the merge) or for JUL-511 step 4 (the release check itself).
//
// A change that reaches the household (`reachesHousehold` in scripts/card-run-plan.ts; not
// `package.json` or the lockfile where what ships is the same, `ships` there) also needs the
// Chief of Staff's yes to that very commit, as a comment on the pull request:
//   ## Release yes
//   Written by the Chief of Staff, 1 January.
//   Commit: <full sha of the head>
//   1. where sentence 1 of the card's done list was seen on the change's own build
//   2. and so on, one line for each numbered sentence
// The card is the one the title or branch names. CI's guard has no Linear access, so it and
// `--revoke` ask only that the yes names the head; the sentences are counted before MAY.
// It guards against forgetting, not faking: all agents share one GitHub login, CI counts no sentences, and a sentence reworded under its number keeps the yes.
//
// The repository is public, so only a comment by an owner, member or collaborator counts.
//
// Exit 0: may (or done). 1: may not, with the reasons. 2: GitHub could not be read or written.
// Exit 2 is also sent to Axiom, where `pnpm observe` shows `julia-next.delivery` with
// `outcome=failed`; JULIA_AUTO_MERGE_TEST=1 marks that event as a test.
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { sendAxiomEvent } from '../lib/delivery-events.ts';
import { cardIn, PACKAGE_FILES, reachesHousehold, ships } from './card-run-plan.ts';
import { doneList, releaseProblems } from './done-plan.ts';
import { AXIOM_DATASET, redact } from './observe-plan.ts';
import { onePassword, secrets } from './observe-read.ts';
import { commented, parseProof, reviewProblems, type Comment } from './proof-plan.ts';

export type Pull = {
  state: string; isDraft: boolean; baseRefName: string; headRefOid: string; headRefName: string;
  title: string; body: string; autoMerge: boolean; bot: boolean;
  /** Every changed path, with the old one of a renamed file. */
  files: string[];
  comments: (Comment & { association: string })[];
  checks: { name: string; passed: boolean }[];
  /** `package.json` and the lockfile ship what they shipped before. */
  shipsSame?: boolean;
};

export const TRUSTED = ['OWNER', 'MEMBER', 'COLLABORATOR'];

const needsYes = (pull: Pull) => pull.files.some(path => reachesHousehold(path) && !(pull.shipsSame && PACKAGE_FILES.includes(path)));
const trusted = (pull: Pull) => pull.comments.filter(comment => TRUSTED.includes(comment.association));

/** What no later check run can change: the kind of change, and the review of this head. */
export function headProblems(pull: Pull, sentences?: Parameters<typeof releaseProblems>[2]): string[] {
  const problems: string[] = [];
  if (pull.files.includes('firestore.rules')) problems.push('It changes firestore.rules.');
  if (/jul-511\D*step[ -]?4(?!\d)/i.test(`${pull.title} ${pull.headRefName}`)) problems.push('It is JUL-511 step 4.');
  const comments = trusted(pull);
  if (needsYes(pull)) problems.push(...releaseProblems(comments, pull.headRefOid, sentences));
  const review = reviewProblems(comments);
  problems.push(...review);
  const newest = commented(comments, 'proof review').at(-1);
  if (!newest) return problems;
  const reviewed = /^\W*reviewed commit:\W*([0-9a-f]{8,40})\b/im.exec(newest.section.join('\n'))?.[1]?.toLowerCase();
  if (!reviewed) problems.push('The newest proof review has no "Reviewed commit: <sha>" line.');
  else if (!pull.headRefOid.startsWith(reviewed)) problems.push(`The newest proof review read ${reviewed.slice(0, 8)}; the head is now ${pull.headRefOid.slice(0, 8)}.`);
  return problems;
}

/** Why GitHub may not finish this pull request by itself; empty when it may. */
export function mergeProblems(pull: Pull, done?: ReturnType<typeof doneList>): string[] {
  const problems = [
    ...(pull.state === 'OPEN' ? [] : [`It is ${pull.state.toLowerCase()}.`]),
    ...(pull.isDraft ? ['It is a draft.'] : []),
    ...(pull.baseRefName === 'main' ? [] : [`It merges into ${pull.baseRefName}, not main.`]),
    ...headProblems(pull, done?.sentences),
    // With no done list read, nothing says which sentences the yes has to answer for.
    ...(needsYes(pull) ? done?.problems ?? ['No done list was read: the title or branch names no card (JUL-n).'] : []),
    ...parseProof(pull.body).problems,
  ];
  if (!pull.checks.some(check => check.name === 'checks')) problems.push('The required check "checks" has not reported.');
  const failing = pull.checks.filter(check => !check.passed).map(check => check.name);
  if (failing.length) problems.push(`Not green: ${failing.join(', ')}.`);
  return problems;
}

/** Whether auto-merge is on for a head that may not be merged without a person. */
const unclearedProblems = (pull: Pull, runHead?: string) => {
  if (!pull.autoMerge || pull.bot) return [];
  // Just after a push GitHub can still answer with the head before it, and that head's clean review.
  const stale = runHead && runHead !== pull.headRefOid
    ? [`This run is for ${runHead.slice(0, 8)}, and GitHub answered with ${pull.headRefOid.slice(0, 8)}.`]
    : [];
  return [...stale, ...headProblems(pull)];
};

export type Deps = {
  pull(number: number): Promise<Pull>;
  /** The done list on the card, from Linear. */
  doneList(card: string): Promise<ReturnType<typeof doneList>>;
  enable(number: number, head: string): Promise<void>;
  disable(number: number): Promise<void>;
  report(stage: 'auto-merge-read' | 'auto-merge-write'): Promise<void>;
  say(line: string): void;
};

export async function run(args: string[], deps: Deps): Promise<number> {
  const [number = '', flag, runHead, extra] = args.filter(arg => arg !== '--');
  // `--guard` takes the commit its run was started by, and nothing else takes one.
  const shaped = flag === '--guard' ? /^[0-9a-f]{40}$/.test(runHead ?? '') : [undefined, '--enable', '--revoke'].includes(flag) && !runHead;
  if (!/^\d+$/.test(number) || !shaped || extra) {
    deps.say('usage: pnpm may-auto-merge <pull request number> [--enable | --revoke | --guard <full sha>]');
    return 2;
  }
  let stage: 'auto-merge-read' | 'auto-merge-write' = 'auto-merge-read';
  try {
    const pull = await deps.pull(Number(number));
    if (flag === '--revoke' || flag === '--guard') {
      const problems = unclearedProblems(pull, runHead);
      if (!problems.length) {
        deps.say(pull.autoMerge ? `Auto-merge stays on at ${pull.headRefOid.slice(0, 8)}.` : 'Auto-merge is off.');
        return 0;
      }
      if (flag === '--guard') {
        deps.say(`Auto-merge is on and may not be. Run \`pnpm may-auto-merge ${number} --revoke\`, then rerun this job.\n  ${problems.join('\n  ')}`);
        return 1;
      }
      stage = 'auto-merge-write';
      await deps.disable(Number(number));
      deps.say(`Auto-merge switched OFF on #${number}:\n  ${problems.join('\n  ')}`);
      return 0;
    }
    const card = needsYes(pull) ? cardIn(pull.title, pull.headRefName) : null;
    const problems = mergeProblems(pull, card ? await deps.doneList(card) : undefined);
    if (problems.length) {
      deps.say(`MAY NOT  #${number} at ${pull.headRefOid.slice(0, 8)}\n  ${problems.join('\n  ')}`);
      return 1;
    }
    deps.say(`MAY  #${number} at ${pull.headRefOid.slice(0, 8)}`);
    if (flag === '--enable') {
      stage = 'auto-merge-write';
      await deps.enable(Number(number), pull.headRefOid);
      deps.say('GitHub was asked to merge that commit and no other.');
    }
    return 0;
  } catch (error) {
    deps.say(`COULD NOT ${stage === 'auto-merge-read' ? 'CHECK' : 'CHANGE AUTO-MERGE'}  ${(error as Error).message}`);
    // A report that cannot be sent must not change the answer.
    await deps.report(stage).catch(() => deps.say('Could not send the failure to Axiom'));
    return 2;
  }
}

/** The guard as CI runs it, from the event that started the run. */
export const guard = (event: { pull_request: { number: number; head: { sha: string } } }, deps: Deps) =>
  run([String(event.pull_request.number), '--guard', event.pull_request.head.sha], deps);

async function gh(args: string[]): Promise<string> {
  const { stdout } = await promisify(execFile)('gh', args, { timeout: 60_000, maxBuffer: 32 * 1024 * 1024 })
    .catch((error: Error & { stderr?: string }) => { throw new Error(error.stderr?.trim() || error.message); });
  return stdout;
}

/** A REST list, all its pages. */
const list = async <T>(path: string): Promise<T[]> => (JSON.parse(await gh(['api', '--paginate', '--slurp', `repos/{owner}/{repo}/${path}?per_page=100`])) as T[][]).flat();

/** Whether the two package files ship the same at `head` as where its branch left main. */
async function shipsSame(head: string): Promise<boolean> {
  const base = (await gh(['api', `repos/{owner}/{repo}/compare/main...${head}`, '-q', '.merge_base_commit.sha'])).trim();
  const at = async (ref: string) => {
    const [manifest, lock] = await Promise.all(PACKAGE_FILES.map(path => gh(['api', '-H', 'Accept: application/vnd.github.raw+json', `repos/{owner}/{repo}/contents/${path}?ref=${ref}`])));
    return ships(manifest, lock);
  };
  const [was, is] = await Promise.all([at(base), at(head)]);
  return was === is;
}

async function readPull(number: number): Promise<Pull> {
  type Check = { name?: string; context?: string; state?: string; conclusion?: string; status?: string };
  const [view, files, comments] = await Promise.all([
    gh(['pr', 'view', String(number), '--json', 'state,isDraft,baseRefName,headRefOid,headRefName,title,body,author,autoMergeRequest,statusCheckRollup']).then(JSON.parse),
    list<{ filename: string; previous_filename?: string }>(`pulls/${number}/files`),
    list<{ body: string; created_at: string; author_association: string }>(`issues/${number}/comments`),
  ]);
  const paths = files.flatMap(file => [file.filename, ...(file.previous_filename ? [file.previous_filename] : [])]);
  return {
    ...view,
    autoMerge: !!view.autoMergeRequest,
    bot: !!view.author?.is_bot,
    files: paths,
    shipsSame: paths.some(path => PACKAGE_FILES.includes(path)) && await shipsSame(view.headRefOid),
    comments: comments.map(comment => ({ body: comment.body ?? '', createdAt: comment.created_at, association: comment.author_association })),
    checks: (view.statusCheckRollup as Check[]).map(check => ({
      name: check.name ?? check.context!,
      passed: ['SUCCESS', 'SKIPPED', 'NEUTRAL'].includes((check.context ? check.state : check.conclusion) ?? ''),
    })),
  };
}

async function report(stage: string): Promise<void> {
  const env = { AXIOM_TOKEN: await onePassword('Julia Axiom', 'AXIOM_TOKEN'), AXIOM_DATASET };
  const test = process.env.JULIA_AUTO_MERGE_TEST === '1' ? 'yes' : undefined;
  const sent = await sendAxiomEvent('julia-next.delivery', ['stage', 'outcome', 'test'], { stage, outcome: 'failed', test }, { env });
  if (sent.status !== 'sent') throw new Error(`Axiom answered ${sent.status}`);
}

export const realDeps: Deps = {
  pull: readPull,
  // Loaded here: CI's guard never asks for it.
  doneList: async card => {
    const { linearClient } = await import('./close-card.ts');
    const { comments } = await (await linearClient()).card(card);
    return doneList([...comments].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(one => one.body));
  },
  enable: async (number, head) => { await gh(['pr', 'merge', String(number), '--auto', '--squash', '--match-head-commit', head]); },
  disable: async number => { await gh(['pr', 'merge', String(number), '--disable-auto']); },
  report,
  say: line => console.log(redact(line, secrets)),
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await run(process.argv.slice(2), realDeps);
}
