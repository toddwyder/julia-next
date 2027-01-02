// `pnpm close-card` is how a card is marked Complete.
//   pnpm close-card JUL-507 [--check]     check, post the evidence to the card, mark it Complete
//   pnpm close-card --audit [--reopen JUL-1,JUL-2]
//                                         list cards Complete in the last 14 days with no evidence comment
//
// Whether the app changed is told by the files of the card's merged pull requests (`needsYes`),
// never by a label. An app change needs the Chief of Staff's "## Release yes" on its pull request,
// naming the commit that was merged, with a line for each sentence of the card's done list
// (`scripts/may-auto-merge.ts` says the form). A card with no pull request, merged (into any branch) or open, needs a comment line
// "Recipes only; Julia unchanged." and the done list, or, where it ends in a report and nothing was
// built, "Report only; Julia unchanged."
//
// A "Julia product" card also needs Todd's pass (`scripts/uat-plan.ts`). Every pull request needs a
// "## Proof review" with "### Fixes within the approved sentence" (these block) and "### Suggestions
// for Todd" (these never do), and after more than two fix pushes since the first, a "## Design review".
//
// Exit 0: proven (and closed, unless --check). 1: refused. 2: could not check or could not write, which
// is also reported to `pnpm observe`. `scripts/linear-access.ts` says how Linear is reached.
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { linearAuthorization } from './linear-access.ts';

import { needsYes, PACKAGE_FILES, shipsSame } from './card-run-plan.ts';
import { sendAxiomEvent } from '../lib/delivery-events.ts';
import { doneList, onlyOf, releaseProblems } from './done-plan.ts';
import { AXIOM_DATASET, redact } from './observe-plan.ts';
import { keptKey, secrets } from './observe-read.ts';
import { commented, fixPushes, parseProof, reviewProblems, TRUSTED, type Comment, type Commit, type Push } from './proof-plan.ts';
import { uatProblems, type CardComment } from './uat-plan.ts';

/** Marks the evidence comment, so that a rerun does not post it twice and the audit can find it. */
const EVIDENCE = 'close-card proof';

export type PullRequest = {
  number: number; title: string; url: string; body: string; headRefName: string;
  state: string; baseRefName: string; mergedAt: string | null; mergeCommit: { oid: string } | null; headRefOid: string; comments: (Comment & { authorAssociation: string })[]; files: { path: string }[];
};
export type Card = {
  id: string; title: string; description: string; labels: string[]; comments: CardComment[]; state: string; states: { id: string; type: string; name: string }[];
};
export type Linear = {
  card(identifier: string): Promise<Card>;
  completedSince(iso: string): Promise<string[]>;
  /** The team's cards in the state of this name. */
  inState(name: string): Promise<string[]>;
  comment(cardId: string, body: string): Promise<void>;
  move(cardId: string, stateId: string): Promise<void>;
};
export type Deps = {
  pulls(card: string): Promise<PullRequest[]>;
  pushes(pull: PullRequest): Promise<{ pushes: Push[]; commits: Commit[] }>;
  /** `head` only adds to `package.json` and the lockfile (`onlyAdds`). */
  shipsSame(head: string): Promise<boolean>;
  linear(): Promise<Linear>;
  /** Says in `pnpm observe` that a card could not be checked. */
  broke(): Promise<void>;
  say(line: string): void;
};

/** The Proof section and the reviews of the card's newest merged pull request. */
async function judge(pull: PullRequest, deps: Deps): Promise<string[]> {
  const problems = parseProof(pull.body);
  problems.push(...reviewProblems(pull.comments));
  const first = commented(pull.comments, 'proof review')[0];
  if (first && !commented(pull.comments, 'design review').length) {
    const { pushes, commits } = await deps.pushes(pull);
    const count = fixPushes(pushes, commits, first.createdAt);
    if (count > 2) problems.push(`${count} fix pushes followed the first review and no "## Design review" comment saves its result.`);
  }
  return problems;
}

/** Everything a card needs to close but Todd's own part, which `scripts/uat-plan.ts` judges. */
export async function assess(card: string, deps: Deps) {
  const linear = await deps.linear();
  const found = await linear.card(card);
  const named = new RegExp(`\\b${card}(?!\\d)`, 'i');
  const naming = (await deps.pulls(card)).filter(one => named.test(one.title) || named.test(one.headRefName));
  const standing = naming.find(one => one.state !== 'CLOSED');
  const pulls = naming
    .filter(one => one.mergedAt && one.baseRefName === 'main')
    .sort((a, b) => b.mergedAt!.localeCompare(a.mergedAt!));
  const pull = pulls[0];
  // GitHub lists at most 100 files, so a longer change may hide one of the app's.
  let app: PullRequest | undefined;
  for (const one of pulls) {
    const files = one.files.map(file => file.path);
    const same = files.some(path => PACKAGE_FILES.includes(path)) && await deps.shipsSame(one.headRefOid);
    if (files.length >= 100 || needsYes(files, same)) { app = one; break; }
  }
  const bodies = [...found.comments].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(one => one.body);
  const only = onlyOf(bodies);
  const held = pull ?? standing;
  const bare = held ? undefined : only;
  const judged = pull && await judge(pull, deps);
  const problems = judged ? judged
    : only ? [] : [`No merged pull request names ${card} in its title or branch. A card with no code says so in a comment: "Recipes only; Julia unchanged." or "Report only; Julia unchanged."`];
  if (held && only) problems.push(`A comment says ${only} only, but pull request #${held.number} names ${card}.`);
  const list = app || bare === 'recipes' ? doneList(bodies) : { sentences: [], problems: [] };
  problems.push(...list.problems);
  // The repository is public, so only the comments `pnpm may-auto-merge` believes.
  const said = app?.comments.filter(one => TRUSTED.includes(one.authorAssociation)) ?? [];
  if (app) problems.push(...releaseProblems(said, app.headRefOid, list.sentences).map(problem => `#${app.number}: ${problem}`));
  const yes = commented(said, 'release yes').at(-1)?.body.trim();
  return { pull, bare, yes, problems, sentences: list.sentences, linear, found };
}

async function close(card: string, check: boolean, deps: Deps): Promise<number> {
  const { pull, bare, yes, problems, sentences, linear, found } = await assess(card, deps);
  problems.push(...uatProblems(found));
  const which = pull ? `  pull request #${pull.number}` : '';
  if (problems.length) {
    deps.say(`REFUSED  ${card}${which}`);
    for (const problem of problems) deps.say(`  ${problem}`);
    return 1;
  }
  deps.say(`PROVEN  ${card}${which}`);
  if (check) return 0;

  const source = pull?.url ?? `${bare} only`;
  const done = sentences.length ? `### Done list\n${sentences.map(({ number, text }) => `${number}. ${text}`).join('\n')}\n\n` : '';
  const comment = [
    `**Proof that this card is done** (${EVIDENCE}, ${source})`,
    yes ?? (bare && `${done}${bare === 'recipes' ? 'Recipes' : 'Report'} only; Julia unchanged.`),
    pull && commented(pull.comments, 'proof review').at(-1)!.body.trim(),
    '_Reopen the card if this does not show it._',
  ].filter(Boolean).join('\n\n');
  if (!found.comments.some(({ body }) => body.includes(EVIDENCE) && body.includes(source))) await linear.comment(found.id, comment);
  await linear.move(found.id, found.states.find(state => state.type === 'completed')!.id);
  // For Todd, who may reopen the card.
  deps.say(`\n${comment}\n\nClosed ${card}.`);
  return 0;
}

async function audit(reopen: string[], deps: Deps): Promise<number> {
  const linear = await deps.linear();
  const completed = await linear.completedSince(new Date(Date.now() - 14 * 86_400_000).toISOString());
  const lacking: string[] = [];
  for (const card of new Set([...completed, ...reopen])) {
    const found = await linear.card(card);
    if (found.comments.some(({ body }) => body.includes(EVIDENCE))) continue;
    lacking.push(card);
    deps.say(`NO EVIDENCE  ${card}`);
    if (!reopen.includes(card) || found.state !== 'completed') continue;
    await linear.comment(found.id, 'Reopened by the proof audit: Complete with no evidence comment. Close it with `pnpm close-card`.');
    await linear.move(found.id, found.states.find(state => state.type === 'started')!.id);
    deps.say(`  reopened ${card}`);
  }
  deps.say(`${lacking.length} Complete card(s) without evidence.`);
  return lacking.length ? 1 : 0;
}

export async function run(args: string[], deps: Deps): Promise<number> {
  const [first = '', second, third] = args.filter(arg => arg !== '--');
  try {
    if (first === '--audit' && (!second || (second === '--reopen' && third))) return await audit(third?.toUpperCase().split(',') ?? [], deps);
    if (/^JUL-\d+$/i.test(first) && (!second || second === '--check') && !third) return await close(first.toUpperCase(), !!second, deps);
    deps.say('usage: pnpm close-card JUL-n [--check]  |  pnpm close-card --audit [--reopen JUL-1,JUL-2]');
  } catch (error) {
    deps.say(`COULD NOT CHECK  ${(error as Error).message}`);
    await deps.broke();
  }
  return 2;
}

const ghText = async (args: string[]) => (await promisify(execFile)('gh', args, { maxBuffer: 32 * 1024 * 1024 })).stdout;
const gh = async (args: string[]) => JSON.parse(await ghText(args));
/** One push is one run of the CI workflow on the pull request. */
async function pushes(pull: PullRequest) {
  const { workflow_runs } = await gh(['api', `repos/{owner}/{repo}/actions/workflows/ci.yml/runs?branch=${encodeURIComponent(pull.headRefName)}&event=pull_request&per_page=100`]);
  const commits = await gh(['api', `repos/{owner}/{repo}/pulls/${pull.number}/commits?per_page=100`]);
  return {
    pushes: workflow_runs.map((run: { head_sha: string; created_at: string }) => ({ sha: run.head_sha, at: run.created_at })),
    commits: commits.map((one: { sha: string; parents: { sha: string }[] }) => ({ sha: one.sha, parents: one.parents.map(parent => parent.sha) })),
  };
}

export async function linearClient(): Promise<Linear> {
  const authorization = await linearAuthorization();
  const ask = async (query: string, variables: Record<string, unknown>) => {
    const response = await fetch('https://api.linear.app/graphql', {
      method: 'POST', headers: { Authorization: authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(30_000),
    });
    const answer = await response.json() as { data: any; errors?: unknown };
    if (!response.ok || answer.errors) throw new Error(`Linear answered ${response.status}`);
    return answer.data;
  };
  return {
    async card(identifier) {
      const { issue } = await ask(`query($id: String!) { issue(id: $id) { id title description state { type } labels(first: 50) { nodes { name } } comments(first: 250) { nodes { body createdAt user { id } } } team { states { nodes { id type name } } } } }`, { id: identifier });
      return {
        id: issue.id, title: issue.title, description: issue.description ?? '', state: issue.state.type, states: issue.team.states.nodes,
        labels: issue.labels.nodes.map((node: { name: string }) => node.name),
        comments: issue.comments.nodes.map((node: { body: string; createdAt: string; user: { id: string } | null }) => ({ body: node.body, createdAt: node.createdAt, userId: node.user?.id ?? null })),
      };
    },
    async inState(name) {
      const { issues } = await ask(`query($state: String!) { issues(first: 250, filter: { state: { name: { eq: $state } }, team: { key: { eq: "JUL" } } }) { nodes { identifier } pageInfo { hasNextPage } } }`, { state: name });
      if (issues.pageInfo.hasNextPage) throw new Error(`Linear has more than 250 cards in ${name}; not all were read`);
      return issues.nodes.map((node: { identifier: string }) => node.identifier);
    },
    async completedSince(iso) {
      const { issues } = await ask(`query($since: DateTimeOrDuration!) { issues(first: 250, filter: { completedAt: { gt: $since }, team: { key: { eq: "JUL" } } }) { nodes { identifier } } }`, { since: iso });
      return issues.nodes.map((node: { identifier: string }) => node.identifier);
    },
    async comment(issueId, body) {
      await ask(`mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success } }`, { input: { issueId, body } });
    },
    async move(id, stateId) {
      await ask(`mutation($id: String!, $stateId: String!) { issueUpdate(id: $id, input: { stateId: $stateId }) { success } }`, { id, stateId });
    },
  };
}

/** Never throws: a report that does not arrive must not hide the failure it is about. */
export async function broke() {
  try {
    const env = { AXIOM_TOKEN: await keptKey('Julia Axiom', 'AXIOM_TOKEN'), AXIOM_DATASET };
    const test = process.env.JULIA_DONE_TEST === '1' ? { test: 'yes' } : {};
    const sent = await sendAxiomEvent('julia-next.delivery', ['stage', 'outcome', 'test'], { stage: 'done-check', outcome: 'failed', ...test }, { env });
    console.log(`Reported the failure: Axiom ${sent.status}.`);
  } catch (error) {
    console.log(redact(`Could not report the failure: ${(error as Error).message}`, secrets));
  }
}

export const realDeps: Deps = {
  broke,
  pulls: card => gh(['pr', 'list', '--state', 'all', '--search', card, '--limit', '50', '--json', 'number,title,url,body,state,baseRefName,headRefName,headRefOid,mergedAt,mergeCommit,comments,files']),
  pushes,
  shipsSame: head => shipsSame(ghText, head),
  linear: linearClient,
  say: line => console.log(redact(line, secrets)),
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await run(process.argv.slice(2), realDeps);
}
