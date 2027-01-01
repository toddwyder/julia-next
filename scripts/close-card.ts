// `pnpm close-card` is how a card is marked Complete.
//   pnpm close-card JUL-507 [--check]     check, post the evidence to the card, mark it Complete
//   pnpm close-card --audit [--reopen JUL-1,JUL-2]
//                                         list cards Complete in the last 14 days with no evidence comment
//
// Whether the app changed is told by the files of the card's merged pull requests (`isProductPath`),
// never by a label. An app change, and a card of recipes only, needs the card's done list and check
// plan (`scripts/done-plan.ts` says both); an app change also needs on main the run from before the
// work showing the fault or the missing feature (`scripts/card-run.ts`). A passed one counts only when
// the done list says the household cannot notice the change and its saved answer names `pnpm observe` output.
//
// A tools change needs the evidence its pull request's Proof lists: screenshots or recordings of the
// deployed site, each with the address it shows and the commit that was live, and saved `pnpm observe`
// output. Test output, green CI and local or emulator screens are refused.
//
// A "Julia product" card also needs Todd's pass (`scripts/uat-plan.ts`). Every pull request needs a
// "## Proof review" with "### Fixes within the approved sentence" (these block) and "### Suggestions
// for Todd" (these never do), and after more than two fix pushes since the first, a "## Design review".
//
// A card whose work began before this rule reached main closes with the scripts of the commit before
// it; the refusal prints the command.
//
// Exit 0: proven (and closed, unless --check). 1: refused. 2: could not check or could not write, which
// is also reported to `pnpm observe`. `scripts/linear-access.ts` says how Linear is reached.
import { execFile, execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { linearAuthorization } from './linear-access.ts';
import { homedir } from 'node:os';

import { isProductPath, practicePages, recordFile, LIVE, type RunRecord } from './card-run-plan.ts';
import { sendAxiomEvent } from '../lib/delivery-events.ts';
import { caseProblems, checkPlan, doneList, latestCases, type Case } from './done-plan.ts';
import { AXIOM_DATASET, redact } from './observe-plan.ts';
import { keptKey, secrets } from './observe-read.ts';
import { commented, fixPushes, parseProof, reviewProblems, type Comment, type Commit, type Proof, type Push } from './proof-plan.ts';
import { uatProblems, type CardComment } from './uat-plan.ts';

export { LIVE };
/** Marks the evidence comment, so that a rerun does not post it twice and the audit can find it. */
const EVIDENCE = 'close-card proof';

export type PullRequest = {
  number: number; title: string; url: string; body: string; headRefName: string;
  createdAt?: string; mergedAt: string | null; mergeCommit: { oid: string } | null; comments: Comment[]; files: { path: string }[];
};
export type Card = {
  id: string; title: string; description: string; labels: string[]; comments: CardComment[]; state: string; startedAt?: string | null; states: { id: string; type: string; name: string }[];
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
  /** The card's run from before the work, as saved on main. */
  before(card: string): Promise<RunRecord | null>;
  /** The commit that brought this rule to main, and when. */
  goLive(): Promise<{ commit: string; at: string } | null>;
  /** Says in `pnpm observe` that a card could not be checked. */
  broke(): Promise<void>;
  say(line: string): void;
};

/** A screenshot or a recording, told by the file's first bytes. */
const isPicture = (bytes: Buffer) => ['89504e47', 'ffd8ff', '1a45dfa3'].some(start => bytes.toString('hex', 0, 4).startsWith(start))
  || bytes.toString('latin1', 4, 8) === 'ftyp';
/** The lines `pnpm observe` prints, or together those only its `--issue` prints. */
const isObserved = (bytes: Buffer) => {
  const text = bytes.toString('utf8');
  return text.includes(`Axiom ${AXIOM_DATASET}: events in the last `) || [/^Sentry issue \S+$/m, /^latest event /m, /^tags: /m].every(line => line.test(text));
};

/** What is wrong with the file a line names, and what kind of evidence it is. */
async function evidenceKind(file: string): Promise<{ kind: 'picture' | 'observe' | null; problem: string | null }> {
  const bytes = await readFile(file.replace(/^~(?=\/)/, homedir())).catch(() => null);
  if (!bytes?.length) return { kind: null, problem: `${file} is not a file with something in it.` };
  if (isObserved(bytes)) return { kind: 'observe', problem: null };
  if (isPicture(bytes)) return { kind: 'picture', problem: null };
  return { kind: null, problem: `${file} is not a screenshot, a recording or pnpm observe output. Test output and green CI are not evidence.` };
}

/** Whether a saved answer names a file of `pnpm observe` output by its full path or one from `~`. */
async function namesObserved(answer = '') {
  for (const file of answer.match(/(?<![\w.~/-])[~/][^\s,;:()"'`]*[^\s,;:()"'`.]/g) ?? []) {
    if ((await evidenceKind(file)).kind === 'observe') return true;
  }
  return false;
}

/** A tools change: the Proof's own list of evidence. */
async function listedEvidence(proof: Proof, merge: string, deps: Deps): Promise<string[]> {
  const problems: string[] = [];
  const kinds = new Set<string | null>();
  for (const { file, line } of proof.evidence) {
    const { kind, problem } = await evidenceKind(file);
    kinds.add(kind);
    if (problem) problems.push(problem);
    if (kind !== 'picture') continue;
    const [, address, commit] = /(https?:\/\/[^\s|]+)[\s|]+(?:commit\s+)?([0-9a-f]{8,40})\b/.exec(line.split(file)[1] ?? '') ?? [];
    if (!commit) problems.push(`${file} needs the address it shows and the live commit: "- ${file} ${LIVE}/... <commit>".`);
    else if (!address.startsWith(`${LIVE}/`)) problems.push(`${file} shows ${address}, not the deployed site ${LIVE}.`);
    else if (!await deps.deployed(commit, merge)) problems.push(`${file} was made at ${commit.slice(0, 8)}, which is not main with this merge in it.`);
  }
  if (!kinds.has('picture')) problems.push('The evidence has no screenshot or recording of the deployed site.');
  if (!kinds.has('observe')) problems.push('The evidence has no pnpm observe output (save it: pnpm -s observe > file).');
  return problems;
}

/** The Proof section and the reviews of the card's newest merged pull request. */
async function judge(pull: PullRequest, app: boolean, deps: Deps): Promise<{ proof: Proof; problems: string[] }> {
  const { proof, problems } = parseProof(pull.body);
  if (!app) problems.push(...await listedEvidence(proof, pull.mergeCommit!.oid, deps));
  problems.push(...reviewProblems(pull.comments));
  const first = commented(pull.comments, 'proof review')[0];
  if (first && !commented(pull.comments, 'design review').length) {
    const { pushes, commits } = await deps.pushes(pull);
    const count = fixPushes(pushes, commits, first.createdAt);
    if (count > 2) problems.push(`${count} fix pushes followed the first review and no "## Design review" comment saves its result.`);
  }
  return { proof, problems };
}

/** Every sentence of the done list seen true on the live site as it is with `merge` in it. */
async function checked(card: Card, plan: ReturnType<typeof checkPlan>, merge: string | undefined, deps: Deps) {
  const oldestFirst = [...card.comments].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const list = doneList(oldestFirst.map(one => one.body));
  const problems = [...list.problems, ...plan.problems, ...caseProblems(list.sentences, plan.cases)];
  const cases = latestCases(plan.cases);
  for (const one of cases) {
    const { problem } = await evidenceKind(one.evidence);
    if (problem) problems.push(problem);
    if (one.held && !await deps.deployed(one.commit, merge ?? one.commit)) {
      problems.push(`"${one.tried}" was seen at ${one.commit.slice(0, 8)}, which is not main${merge ? ' with this merge in it' : ''}.`);
    }
    problems.push(...practicePages(one.tried.split(/\s+/)).map(page => `A practice recipe is not a real case: ${page}`));
  }
  return { sentences: list.sentences, unnoticed: list.unnoticed, cases, problems };
}

/** Everything a card needs to close but Todd's own part, which `scripts/uat-plan.ts` judges. */
export async function assess(card: string, deps: Deps, command = `close-card.ts ${card}`) {
  const linear = await deps.linear();
  const found = await linear.card(card);
  const named = new RegExp(`\\b${card}(?!\\d)`, 'i');
  const pulls = (await deps.pulls(card))
    .filter(one => one.mergedAt && (named.test(one.title) || named.test(one.headRefName)))
    .sort((a, b) => b.mergedAt!.localeCompare(a.mergedAt!));
  const pull = pulls[0];
  const ran = await deps.before(card);
  const live = await deps.goLive();
  // Linear gives no start time to a card that never sat in a started state, so its work dates it too.
  if (live && [found.startedAt, ran?.at, ...pulls.map(one => one.createdAt)].some(at => at && Date.parse(at) < Date.parse(live.at))) {
    const folder = '/tmp/julia-old-rule';
    const old = `${card} was started before this rule, so it closes by the rule it started under: { [ -d ${folder} ] || git worktree add --detach ${folder} ${live.commit}^; } && node ${folder}/scripts/${command}`;
    return { old, pull: undefined, proof: null, problems: [] as string[], sentences: [], cases: [] as Case[], linear, found };
  }
  const plan = checkPlan(found.comments);
  const recipes = !pull && plan.recipesOnly;
  // GitHub lists at most 100 files, so a longer change may hide one of the app's.
  const app = pulls.some(one => one.files.length >= 100 || one.files.some(file => isProductPath(file.path)));
  const judged = pull && await judge(pull, app, deps);
  const problems = judged ? judged.problems
    : recipes ? [] : [`No merged pull request names ${card} in its title or branch. A card of recipes only says so in its check plan: "Recipes only; Julia unchanged."`];
  if (pull && plan.recipesOnly) problems.push(`The check plan says recipes only, but pull request #${pull.number} names ${card}.`);
  const seen = app || recipes ? await checked(found, plan, pull?.mergeCommit!.oid, deps) : { sentences: [], unnoticed: false, cases: [], problems: [] };
  problems.push(...seen.problems);
  if (app && !ran) {
    problems.push(`No run of ${card} before the work is on main (${recordFile(card, 'before')}), so nothing shows the fault or the missing feature.`);
  } else if (app && !(ran!.card === card && ran!.run === 'before' && ran!.site === LIVE && !practicePages(ran!.pages ?? []).length
    && (ran!.outcome === 'failed' || (ran!.outcome === 'passed' && seen.unnoticed && await namesObserved(ran!.answered))))) {
    problems.push(`The run before the work does not show the fault or the missing feature: it must fail, on the live site, on a real recipe (${recordFile(card, 'before')}).${ran!.outcome === 'passed' ? ' A passed run counts only for a change the household cannot notice, with a saved answer naming the full path of pnpm observe output.' : ''}`);
  }
  return { old: null, pull, proof: judged && !app ? judged.proof : null, problems, sentences: seen.sentences, cases: seen.cases, linear, found };
}

async function close(card: string, check: boolean, deps: Deps): Promise<number> {
  const { old, pull, proof, problems, sentences, cases, linear, found } = await assess(card, deps, `close-card.ts ${card}${check ? ' --check' : ''}`);
  if (old) {
    deps.say(`REFUSED  ${card}\n  ${old}`);
    return 1;
  }
  problems.push(...uatProblems(found));
  const which = pull ? `  pull request #${pull.number}` : '';
  if (problems.length) {
    deps.say(`REFUSED  ${card}${which}`);
    for (const problem of problems) deps.say(`  ${problem}`);
    return 1;
  }
  deps.say(`PROVEN  ${card}${which}`);
  if (check) return 0;

  const source = pull?.url ?? 'recipes only';
  const comment = [
    `**Proof that this card is done** (${EVIDENCE}, ${source})`,
    proof ? `### Evidence from the deployed site\n${proof.evidence.map(one => one.line).join('\n')}`
      : `### Seen on the live site\n${sentences.map(({ number, text }) => [`${number}. ${text}`,
        ...cases.filter(one => one.sentence === number).map(one => `   - ${one.tried}: ${one.seen} (${one.commit.slice(0, 8)})`)].join('\n')).join('\n')}`,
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

const gh = async (args: string[]) => JSON.parse((await promisify(execFile)('gh', args, { maxBuffer: 32 * 1024 * 1024 })).stdout);
const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

let fetched = false;
/** origin/main, read from GitHub once a run. */
function fetchMain() {
  if (!fetched) git('fetch', '--quiet', 'origin', 'main');
  fetched = true;
}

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
  fetchMain();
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
      const { issue } = await ask(`query($id: String!) { issue(id: $id) { id title description startedAt state { type } labels(first: 50) { nodes { name } } comments(first: 250) { nodes { body createdAt user { id } } } team { states { nodes { id type name } } } } }`, { id: identifier });
      return {
        id: issue.id, title: issue.title, description: issue.description ?? '', startedAt: issue.startedAt, state: issue.state.type, states: issue.team.states.nodes,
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

async function before(card: string): Promise<RunRecord | null> {
  fetchMain();
  try {
    return JSON.parse(git('show', `origin/main:${recordFile(card, 'before')}`));
  } catch {
    return null;
  }
}

/** The first commit on main that has `scripts/done-plan.ts`. */
async function goLive() {
  fetchMain();
  const added = git('log', 'origin/main', '--first-parent', '--diff-filter=A', '--format=%H %cI', '--', 'scripts/done-plan.ts').trim().split('\n').at(-1);
  if (!added) return null;
  const [commit, at] = added.split(' ');
  return { commit, at };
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
  before,
  goLive,
  broke,
  pulls: card => gh(['pr', 'list', '--state', 'merged', '--search', card, '--limit', '50', '--json', 'number,title,url,body,headRefName,createdAt,mergedAt,mergeCommit,comments,files']),
  pushes,
  deployed,
  linear: linearClient,
  say: line => console.log(redact(line, secrets)),
};

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await run(process.argv.slice(2), realDeps);
}
