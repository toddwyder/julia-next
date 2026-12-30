// `pnpm close-card` is how a card is marked Complete.
//   pnpm close-card JUL-507 [--check]     check, post the evidence to the card, mark it Complete
//   pnpm close-card --audit [--reopen JUL-1,JUL-2]
//                                         list cards Complete in the last 14 days with no evidence comment
//
// It reads the card's merged pull request. Evidence is screenshots or recordings of the deployed
// site, each listed with the address it shows and the commit that was live, plus saved `pnpm observe`
// output. Test output, green CI and local or emulator screens are refused. The gate reads the file's
// kind, the address and the commit; what a picture shows is for the reviewer and Todd to look at.
//
// A card labelled "Julia product" also needs a "## UAT steps" comment and, after it, a comment from
// Todd saying "UAT passed" (`scripts/uat-plan.ts`).
//
// A "Julia product" card further needs its frozen done list shown line by line, in the Proof's
// "### Done list" and in the reviewer's "### Line by line" and "### Are these real recipes?", and no
// picture of a practice recipe. `pnpm ready-for-todd` asks all of this before Todd is asked.
//
// A pull request that saved a run of the card before the work (`scripts/card-run.ts`) also needs the
// same run on the live site after the merge.
//
// A reviewer comments "## Proof review" with "### Fixes within the approved sentence" (these block)
// and "### Suggestions for Todd" (these never do). After more than two fix pushes since the first
// review, a "## Design review" comment with its result is needed too.
//
// Exit 0: proven (and closed, unless --check). 1: refused. 2: could not check or could not write.
// `scripts/linear-access.ts` says how Linear is reached.
import { execFile, execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { linearAuthorization } from './linear-access.ts';
import { afterProblems, practicePages, recordFile, stepsFile, LIVE, type RunRecord } from './card-run-plan.ts';
import { afterFile } from './card-run.ts';
import { AXIOM_DATASET, redact } from './observe-plan.ts';
import { secrets } from './observe-read.ts';
import { commented, doneList, fixPushes, lineProblems, parseProof, reviewProblems, type Comment, type Commit, type Proof, type Push } from './proof-plan.ts';
import { PRODUCT, uatProblems, type CardComment } from './uat-plan.ts';

export { LIVE };
/** Marks the evidence comment, so that a rerun does not post it twice and the audit can find it. */
const EVIDENCE = 'close-card proof';

export type PullRequest = {
  number: number; title: string; url: string; body: string; headRefName: string;
  mergedAt: string | null; mergeCommit: { oid: string } | null; comments: Comment[];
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
  /** Whether a commit is on main with the merge commit in it, so that the live site could serve it. */
  deployed(commit: string, merge: string): Promise<boolean>;
  linear(): Promise<Linear>;
  /** The steps saved on main for a card that ran them before the work, and its run after the merge. */
  cardRun(card: string): Promise<{ steps: string; after: RunRecord | null } | null>;
  say(line: string): void;
};

/** A screenshot or a recording, told by the file's first bytes. */
const isPicture = (bytes: Buffer) => ['89504e47', 'ffd8ff', '1a45dfa3'].some(start => bytes.toString('hex', 0, 4).startsWith(start))
  || bytes.toString('latin1', 4, 8) === 'ftyp';
const isObserved = (bytes: Buffer) => bytes.toString('utf8').includes(`Axiom ${AXIOM_DATASET}: events in the last `);

/** Why one screenshot's line is refused. */
async function pictureProblem({ file, line }: Proof['evidence'][number], merge: string, deps: Deps): Promise<string | null> {
  const [, address, commit] = /(https?:\/\/[^\s|]+)[\s|]+(?:commit\s+)?([0-9a-f]{8,40})\b/.exec(line.split(file)[1] ?? '') ?? [];
  if (!commit) return `${file} needs the address it shows and the live commit: "- ${file} ${LIVE}/... <commit>".`;
  if (!address.startsWith(`${LIVE}/`)) return `${file} shows ${address}, not the deployed site ${LIVE}.`;
  return await deps.deployed(commit, merge) ? null : `${file} was made at ${commit.slice(0, 8)}, which is not main with this merge in it.`;
}

export async function judge(pull: PullRequest, deps: Deps): Promise<{ proof: Proof; problems: string[] }> {
  const { proof, problems } = parseProof(pull.body);
  let pictures = 0;
  let observed = 0;
  for (const evidence of proof.evidence) {
    const bytes = await readFile(evidence.file).catch(() => null);
    if (!bytes?.length) problems.push(`${evidence.file} is not a file with something in it.`);
    else if (isObserved(bytes)) observed += 1;
    else if (isPicture(bytes)) {
      pictures += 1;
      const problem = await pictureProblem(evidence, pull.mergeCommit!.oid, deps);
      if (problem) problems.push(problem);
    } else problems.push(`${evidence.file} is not a screenshot, a recording or pnpm observe output. Test output and green CI are not evidence.`);
  }
  if (!pictures) problems.push('The evidence has no screenshot or recording of the deployed site.');
  if (!observed) problems.push('The evidence has no pnpm observe output (save it: pnpm -s observe > file).');
  problems.push(...reviewProblems(pull.comments));
  const first = commented(pull.comments, 'proof review')[0];
  if (first && !commented(pull.comments, 'design review').length) {
    const { pushes, commits } = await deps.pushes(pull);
    const count = fixPushes(pushes, commits, first.createdAt);
    if (count > 2) problems.push(`${count} fix pushes followed the first review and no "## Design review" comment saves its result.`);
  }
  return { proof, problems };
}

/** Everything a card needs to close but Todd's own part, which `scripts/uat-plan.ts` judges. */
export async function assess(card: string, deps: Deps) {
  const named = new RegExp(`\\b${card}(?!\\d)`, 'i');
  const pull = (await deps.pulls(card))
    .filter(one => one.mergedAt && (named.test(one.title) || named.test(one.headRefName)))
    .sort((a, b) => b.mergedAt!.localeCompare(a.mergedAt!))[0];
  const { proof, problems } = pull ? await judge(pull, deps) : { proof: null, problems: [`No merged pull request names ${card} in its title or branch.`] };
  const saved = pull && await deps.cardRun(card);
  if (saved) problems.push(...afterProblems(card, saved.after, saved.steps, !!saved.after && await deps.deployed(saved.after.commit, pull.mergeCommit!.oid)));
  const linear = await deps.linear();
  const found = await linear.card(card);
  let onlyTodd: string[] = [];
  if (pull && found.labels.includes(PRODUCT)) {
    const practice = practicePages(proof!.evidence.map(one => one.line));
    problems.push(...practice.map(line => `A practice recipe is not evidence: ${line}`));
    const lines = lineProblems({ done: doneList(found), body: pull.body, evidence: proof!.evidence, comments: pull.comments });
    problems.push(...lines.problems);
    onlyTodd = lines.onlyTodd;
  }
  return { pull, proof, problems, onlyTodd, linear, found };
}

async function close(card: string, check: boolean, deps: Deps): Promise<number> {
  const { pull, proof, problems, linear, found } = await assess(card, deps);
  problems.push(...uatProblems(found));
  if (problems.length) {
    deps.say(`REFUSED  ${card}${pull ? `  pull request #${pull.number}` : ''}`);
    for (const problem of problems) deps.say(`  ${problem}`);
    return 1;
  }
  deps.say(`PROVEN  ${card}  pull request #${pull.number}`);
  if (check) return 0;

  const comment = [
    `**Proof that this card is done** (${EVIDENCE}, ${pull.url})`,
    `### Why this proves it is done\n${proof!.why}`,
    `### Evidence from the deployed site\n${proof!.evidence.map(one => one.line).join('\n')}`,
    commented(pull.comments, 'proof review').at(-1)!.body.trim(),
    '_Reopen the card if this does not show it._',
  ].join('\n\n');
  if (!found.comments.some(({ body }) => body.includes(EVIDENCE) && body.includes(pull.url))) await linear.comment(found.id, comment);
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
  }
  return 2;
}

const gh = async (args: string[]) => JSON.parse((await promisify(execFile)('gh', args, { maxBuffer: 32 * 1024 * 1024 })).stdout);
const git = (...args: string[]) => execFileSync('git', args, { stdio: 'ignore' });

/** One push is one run of the CI workflow on the pull request. */
async function pushes(pull: PullRequest) {
  const { workflow_runs } = await gh(['api', `repos/{owner}/{repo}/actions/workflows/ci.yml/runs?branch=${encodeURIComponent(pull.headRefName)}&event=pull_request&per_page=100`]);
  const commits = await gh(['api', `repos/{owner}/{repo}/pulls/${pull.number}/commits?per_page=100`]);
  return {
    pushes: workflow_runs.map((run: { head_sha: string; created_at: string }) => ({ sha: run.head_sha, at: run.created_at })),
    commits: commits.map((one: { sha: string; parents: { sha: string }[] }) => ({ sha: one.sha, parents: one.parents.map(parent => parent.sha) })),
  };
}

async function deployed(commit: string, merge: string) {
  git('fetch', '--quiet', 'origin', 'main');
  try {
    git('merge-base', '--is-ancestor', commit, 'origin/main');
    git('merge-base', '--is-ancestor', merge, commit);
    return true;
  } catch {
    return false;
  }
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

async function cardRun(card: string) {
  git('fetch', '--quiet', 'origin', 'main');
  const onMain = (path: string) => execFileSync('git', ['show', `origin/main:${path}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    onMain(recordFile(card, 'before'));
  } catch {
    return null;
  }
  const after = await readFile(afterFile(card), 'utf8').then(JSON.parse, () => null) as RunRecord | null;
  return { steps: onMain(stepsFile(card)), after };
}

export const realDeps: Deps = {
  cardRun,
  pulls: card => gh(['pr', 'list', '--state', 'merged', '--search', card, '--limit', '50', '--json', 'number,title,url,body,headRefName,mergedAt,mergeCommit,comments']),
  pushes,
  deployed,
  linear: linearClient,
  say: line => console.log(redact(line, secrets)),
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await run(process.argv.slice(2), realDeps);
}
