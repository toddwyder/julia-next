// `pnpm close-card` is how a card is marked Complete. It reads the Proof section of the card's
// merged pull request and refuses when it cannot stand behind it.
//   pnpm close-card JUL-507            check, post the proof to the card, mark it Complete
//   pnpm close-card JUL-507 --check    check only; Linear is not touched
//   pnpm close-card --pr 813           check one merged pull request, whatever its card
//   pnpm close-card --audit [--days 14] [--cards JUL-1,JUL-2]
//                                      list Complete cards whose proof does not pass
//   pnpm close-card --audit --reopen --cards JUL-1,JUL-2
//                                      move those of them back to started
//
// What counts as evidence: screenshots or recordings of the deployed site, each listed with the
// address it shows and the commit that was live, and the output of `pnpm observe`. Test output, green
// CI and anything run on a local server or an emulator are refused. The gate reads the file's kind,
// the address and the commit; what the picture shows is for the reviewer and Todd to look at.
//
// It also wants: every part of the Proof section; no dead link or file; for a bug fix, a test that
// passes on main and fails with the fix put back, which the gate runs itself (only from a merge
// commit on main, with an empty home folder); a proof review in two lists, of which only "Fixes
// within the approved sentence" can block; and, after more than two fix pushes since the first
// review, a "## Design review" comment with its result.
//
// The audit lists Complete cards that have no evidence comment from this command.
//
// Exit 0: proven (and closed, unless --check). 1: refused. 2: could not check or could not write,
// which is not a pass. Every verdict is also appended to JULIA_CLOSE_CARD_LOG
// (~/.local/state/julia-proof/close-card.jsonl).
//
// Evidence files are read on the machine this runs on. Linear is reached with LINEAR_API_KEY, or
// the 1Password item "Julia Linear".
import { execFile, execFileSync } from 'node:child_process';
import { appendFile, mkdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { LIVE } from './smoke.ts';
import { AXIOM_DATASET } from './observe-plan.ts';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { CARD, designReviews, fixPushes, isCheck, isUrl, parseProof, proofLinks, proofReviews, reviewProblems, sameCommit, type Commit, type Problem, type Proof, type Push, type Review } from './proof-plan.ts';
import { redact } from './observe-plan.ts';
import { onePassword, secrets } from './observe-read.ts';
import { runMerged, runnable, type CheckResult, type CheckRun } from './proof-check-run.ts';
import { tracingProblem } from './proof-record.ts';

export const EXIT = { proven: 0, refused: 1, couldNotCheck: 2 } as const;

export const USAGE = 'usage: pnpm close-card JUL-n [--check]  |  --pr <number>  |  --audit [--days 14] [--cards JUL-1,JUL-2]  |  --audit --reopen --cards JUL-1,JUL-2';

export type PullRequest = {
  number: number; title: string; url: string; body: string; headRefName: string; headRefOid: string;
  mergedAt: string | null; comments: Review[];
  mergeCommit?: { oid: string } | null;
};

export type LinearCard = { id: string; identifier: string; stateType: string; comments: string[]; states: { id: string; name: string; type: string; position: number }[] };

/** The workflow that runs once for every push to a pull request, which is how pushes are counted. */
const WORKFLOW = 'ci.yml';

export type Linear = {
  card(identifier: string): Promise<LinearCard>;
  completedSince(iso: string): Promise<string[]>;
  comment(cardId: string, body: string): Promise<void>;
  move(cardId: string, stateId: string): Promise<void>;
};

export type Deps = {
  pulls(card: string): Promise<PullRequest[]>;
  pull(number: number): Promise<PullRequest>;
  fetch: typeof fetch;
  /** A repository file as it was at a commit, or null when it was not there. */
  repoFile(commit: string, path: string): Promise<string | null>;
  /** Runs a test on the merge commit and again with the pull request's changes put back. */
  runCheck(pull: PullRequest, check: CheckRun): Promise<CheckResult>;
  linear(): Promise<Linear>;
  /** The pull request's pushes and its own commits. */
  pushes(pull: PullRequest): Promise<{ pushes: Push[]; commits: Commit[] }>;
  /** Whether a commit is on main and has the merge commit in it, so that the live site could serve it. */
  deployed(commit: string, merge: string): Promise<boolean>;
  say(line: string): void;
  log(entry: Record<string, unknown>): Promise<void>;
  now(): number;
};

/** The merged pull request that is this card's: named in its title, branch or Proof. */
export function cardPull(card: string, pulls: PullRequest[]): PullRequest | undefined {
  const named = new RegExp(`\\b${card}(?!\\d)`, 'i');
  return pulls
    .filter(pull => pull.mergedAt && (named.test(pull.title) || named.test(pull.headRefName) || parseProof(pull.body).proof.card === card))
    .sort((a, b) => b.mergedAt!.localeCompare(a.mergedAt!))[0];
}

/** `alive` holds the content; `dead` is gone for good; `unsure` could not be asked. */
type Fetched = { state: 'alive'; bytes: Buffer } | { state: 'dead'; why: string } | { state: 'unsure'; why: string };

async function fetchLink(url: string, deps: Deps): Promise<Fetched> {
  try {
    const response = await deps.fetch(url, { signal: AbortSignal.timeout(20_000), redirect: 'follow' });
    if (response.ok) {
      const bytes = Buffer.from(await response.arrayBuffer());
      return bytes.length ? { state: 'alive', bytes } : { state: 'dead', why: 'answers with nothing' };
    }
    await response.body?.cancel();
    return { state: response.status === 404 || response.status === 410 ? 'dead' : 'unsure', why: `answered ${response.status}` };
  } catch (error) {
    const code = (error as { cause?: { code?: string } }).cause?.code;
    return code === 'ENOTFOUND' ? { state: 'dead', why: 'has no such site' } : { state: 'unsure', why: 'did not answer' };
  }
}

async function readEvidenceFile(path: string): Promise<Fetched> {
  if (!isAbsolute(path)) return { state: 'dead', why: 'is not a full path or a web address' };
  try {
    const found = await stat(path);
    if (found.isDirectory()) return { state: 'dead', why: 'is a folder; list each file' };
    if (!found.size) return { state: 'dead', why: 'is empty' };
    if (found.size > 25 * 1024 * 1024) return { state: 'unsure', why: 'is over 25 MB' };
    return { state: 'alive', bytes: await readFile(path) };
  } catch (error) {
    return (error as { code?: string }).code === 'ENOENT'
      ? { state: 'dead', why: 'does not exist on this machine' }
      : { state: 'unsure', why: 'could not be read' };
  }
}

export type Verdict = {
  exit: number;
  card: string;
  pull: PullRequest | null;
  proof: Proof | null;
  problems: Problem[];
  /** Things that stopped the check from being made, which are not the builder's fault. */
  unsure: Problem[];
  /** The gate's own runs of a bug fix's tests. */
  runs?: ({ check: string } & CheckResult)[];
};

/** A screenshot or a recording, told by the file's first bytes. */
const isPicture = (bytes: Buffer) => ['89504e47', 'ffd8ff', '47494638', '1a45dfa3'].some(start => bytes.toString('hex', 0, 4).startsWith(start))
  || bytes.toString('latin1', 4, 8) === 'ftyp';
const isObserved = (bytes: Buffer) => new RegExp(`^Axiom ${AXIOM_DATASET}: events in the last `, 'm').test(bytes.toString('utf8'));

/** Everything the evidence list is refused for. */
async function judgeEvidence(pull: PullRequest, proof: Proof, found: Map<string, Fetched>, deps: Deps, problems: Problem[], unsure: Problem[]) {
  const refuse = (rule: string, message: string) => problems.push({ rule, message });
  const live = new URL(LIVE).origin;
  let pictures = 0;
  let observed = 0;
  let unread = false;
  for (const target of proof.evidence) {
    const got = found.get(target)!;
    if (isUrl(target)) { refuse('evidence-kind', `${target} is a web address. Evidence is a screenshot or recording file of the live site, or pnpm observe output.`); continue; }
    if (got.state !== 'alive') { unread = true; continue; }
    if (isObserved(got.bytes)) { observed += 1; continue; }
    if (!isPicture(got.bytes)) { refuse('evidence-kind', `${target} is not a screenshot, a recording or pnpm observe output. Test output, green CI and logs of local runs are not evidence.`); continue; }
    pictures += 1;
    const said = (proof.lines[target] ?? '').split(target).join(' ');
    const addresses = said.match(/https?:\/\/[^\s<>()[\]`"'|]+/g) ?? [];
    const commit = /(?<![\w./-])[0-9a-f]{8,40}(?![\w/-])/.exec(addresses.reduce((rest, one) => rest.split(one).join(' '), said))?.[0];
    if (!addresses.length) refuse('address', `${target} names no address: write "- ${target} ${LIVE}/... <commit>".`);
    else if (addresses.some(one => !URL.canParse(one) || new URL(one).origin !== live)) refuse('not-live', `${target} shows ${addresses.join(' ')}, not the deployed site ${live}. A local server or an emulator is not evidence.`);
    if (!commit) refuse('commit', `${target} names no commit: write the one the live site was serving (${LIVE}/api/health).`);
    else if (pull.mergedAt) {
      try {
        if (!pull.mergeCommit?.oid || !await deps.deployed(commit, pull.mergeCommit.oid)) refuse('not-deployed', `${target} was made at ${commit.slice(0, 8)}, which is not main with this pull request's merge in it.`);
      } catch (error) {
        unsure.push({ rule: 'commit-unchecked', message: `Whether ${commit.slice(0, 8)} was deployed could not be checked: ${(error as Error).message}` });
      }
    }
  }
  if (unread || !proof.evidence.length) return;
  if (!pictures) refuse('no-picture', 'The evidence has no screenshot or recording of the deployed site.');
  if (!observed) refuse('no-observe', 'The evidence has no pnpm observe output (save it: pnpm -s observe > file).');
}

export async function judge(pull: PullRequest, card: string | null, deps: Deps): Promise<Verdict> {
  const verdictRuns: NonNullable<Verdict['runs']> = [];
  const { proof, problems } = parseProof(pull.body, { title: pull.title, branch: pull.headRefName });
  const unsure: Problem[] = [];
  const head = pull.headRefOid.toLowerCase();
  if (!pull.mergedAt) problems.push({ rule: 'not-merged', message: `Pull request #${pull.number} is not merged.` });
  if (card && proof.card && proof.card !== card) problems.push({ rule: 'wrong-card', message: `The Proof section is for ${proof.card}, not ${card}.` });
  if (proof.head && !sameCommit(proof.head, head)) problems.push({ rule: 'head-mismatch', message: `The Proof section names ${proof.head.slice(0, 8)}, but the merged head is ${head.slice(0, 8)}.` });

  const found = new Map<string, Fetched>();
  for (const target of new Set([...proof.evidence, ...proofLinks(pull.body)])) {
    const got = isUrl(target) ? await fetchLink(target, deps) : await readEvidenceFile(target);
    found.set(target, got);
    if (got.state === 'dead') problems.push({ rule: 'dead-link', message: `${target} ${got.why}.` });
    else if (got.state === 'unsure') unsure.push({ rule: 'link-unchecked', message: `${target} ${got.why}.` });
  }
  await judgeEvidence(pull, proof, found, deps, problems, unsure);

  for (const check of proof.checks.filter(one => isCheck(one.path))) {
    try {
      const source = await deps.repoFile(head, check.path);
      if (source === null) problems.push({ rule: 'recurrence', message: `${check.path} does not exist at the merged head.` });
      else if (check.name && !source.includes(check.name)) problems.push({ rule: 'recurrence', message: `${check.path} has no check named "${check.name}" at the merged head.` });
      // An unmerged pull request's code is nobody's but its author's, so none of it is run here.
      else if (check.name && runnable(check.path) && pull.mergedAt) {
        const result = await deps.runCheck(pull, check);
        verdictRuns.push({ check: `${check.path} :: ${check.name}`, ...result });
        if (!result.ok) problems.push({ rule: 'red', message: `${check.path} :: ${check.name} ${result.why}.` });
      }
    } catch (error) {
      unsure.push({ rule: 'recurrence-unchecked', message: `${check.path} could not be checked: ${(error as Error).message}` });
    }
  }

  problems.push(...reviewProblems(pull.comments, head));
  const first = proofReviews(pull.comments)[0];
  if (first && !designReviews(pull.comments).length) {
    try {
      const { pushes, commits } = await deps.pushes(pull);
      const count = fixPushes(pushes, commits, first.createdAt);
      if (count > 2) problems.push({ rule: 'design-review', message: `${count} fix pushes followed the first review and no design review is saved: comment "## Design review" on the pull request with its result.` });
    } catch (error) {
      unsure.push({ rule: 'pushes-unchecked', message: `The fix pushes could not be counted: ${(error as Error).message}` });
    }
  }
  const exit = problems.length ? EXIT.refused : unsure.length ? EXIT.couldNotCheck : EXIT.proven;
  return { exit, card: card ?? proof.card, pull, proof, problems, unsure, runs: verdictRuns };
}

const pacific = (at: number) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', dateStyle: 'medium', timeStyle: 'short' }).format(at) + ' Pacific';

async function record(verdict: Verdict, deps: Deps) {
  const { card, pull, exit, problems, unsure, proof } = verdict;
  const word = exit === EXIT.proven ? 'PROVEN' : exit === EXIT.refused ? 'REFUSED' : 'COULD NOT CHECK';
  deps.say(`${word}  ${card || '(no card)'}${pull ? `  pull request #${pull.number}, merged head ${pull.headRefOid.slice(0, 8)}` : ''}`);
  for (const problem of problems) deps.say(`  refused [${problem.rule}] ${problem.message}`);
  for (const problem of unsure) deps.say(`  unsure  [${problem.rule}] ${problem.message}`);
  await deps.log({
    at: pacific(deps.now()), card, pr: pull?.number ?? null, head: pull?.headRefOid ?? null, verdict: word,
    rules: problems.map(problem => problem.rule), unsure: unsure.map(problem => problem.rule), evidence: proof?.evidence ?? [], runs: verdict.runs ?? [],
  });
}

async function cardVerdict(card: string, deps: Deps): Promise<Verdict> {
  try {
    const pull = cardPull(card, await deps.pulls(card));
    if (!pull) return { exit: EXIT.refused, card, pull: null, proof: null, unsure: [], problems: [{ rule: 'no-pull', message: `No merged pull request names ${card} in its title, branch or Proof section.` }] };
    return await judge(pull, card, deps);
  } catch (error) {
    return { exit: EXIT.couldNotCheck, card, pull: null, proof: null, problems: [], unsure: [{ rule: 'github', message: `GitHub could not be read: ${(error as Error).message}` }] };
  }
}

/** Marks the evidence comment, so that a rerun does not post it twice and the audit can find it. */
const EVIDENCE = 'close-card proof';
const marker = (head: string) => `${EVIDENCE} ${head}`;

export function proofComment(verdict: Verdict): string {
  const { pull, proof } = verdict;
  const review = proofReviews(pull!.comments).at(-1)!;
  return [
    `**Proof that this card is done** (${marker(pull!.headRefOid)})`,
    `Pull request: ${pull!.url}`,
    `### Why this proves it is done\n${proof!.why}`,
    `### What was really done\n${proof!.action}`,
    `### Evidence from the deployed site\n${proof!.evidence.map(found => proof!.lines[found]).join('\n')}\n\nMade by: \`${proof!.madeBy}\``,
    `### Not proven\n${proof!.notProven}`,
    `### Observability\n${proof!.observability}`,
    `### Recurrence check\n${proof!.checks.length ? `${proof!.checks.map(check => `- ${check.path}${check.name ? ` :: ${check.name}` : ''}`).join('\n')}\n\n${(verdict.runs ?? []).map(run => `- the gate ran ${run.check}: ${run.why}`).join('\n')}` : 'Not a bug fix'}`,
    review.body.trim().replace(/^## /gm, '### '),
    '_Reopen the card if this does not show it._',
  ].join('\n\n');
}

async function close(verdict: Verdict, deps: Deps): Promise<number> {
  try {
    const linear = await deps.linear();
    const card = await linear.card(verdict.card);
    const done = card.states.filter(state => state.type === 'completed').sort((a, b) => a.position - b.position)[0];
    if (!done) throw new Error('the team has no completed state');
    const proof = proofComment(verdict);
    if (!card.comments.some(body => body.includes(marker(verdict.pull!.headRefOid)))) await linear.comment(card.id, proof);
    // For Todd, who may reopen the card.
    deps.say(`\n${proof}\n`);
    if (card.stateType !== 'completed') await linear.move(card.id, done.id);
    deps.say(`Closed ${verdict.card}: the proof is on the card and it is ${done.name}.`);
    return EXIT.proven;
  } catch (error) {
    deps.say(`NOT CLOSED: the proof passes, but Linear could not be updated: ${(error as Error).message}`);
    await deps.log({ at: pacific(deps.now()), card: verdict.card, pr: verdict.pull!.number, verdict: 'NOT CLOSED', rules: ['linear'] });
    return EXIT.couldNotCheck;
  }
}

async function audit(command: { days: number; cards: string[]; reopen: boolean }, deps: Deps): Promise<number> {
  let linear: Linear | null = null;
  let cards = command.cards;
  try {
    if (!cards.length || command.reopen) linear = await deps.linear();
    if (!cards.length) cards = await linear!.completedSince(new Date(deps.now() - command.days * 86_400_000).toISOString());
  } catch (error) {
    deps.say(`COULD NOT AUDIT: Linear could not be read: ${(error as Error).message}`);
    await deps.log({ at: pacific(deps.now()), verdict: 'COULD NOT AUDIT', rules: ['linear'] });
    return EXIT.couldNotCheck;
  }
  try {
    linear ??= await deps.linear();
  } catch (error) {
    deps.say(`COULD NOT AUDIT: Linear could not be read: ${(error as Error).message}`);
    await deps.log({ at: pacific(deps.now()), verdict: 'COULD NOT AUDIT', rules: ['linear'] });
    return EXIT.couldNotCheck;
  }
  const lacking: string[] = [];
  let unchecked = 0;
  for (const card of cards) {
    let found: LinearCard;
    try { found = await linear.card(card); } catch (error) {
      unchecked += 1;
      deps.say(`COULD NOT CHECK  ${card}: ${(error as Error).message}`);
      await deps.log({ at: pacific(deps.now()), card, verdict: 'COULD NOT CHECK', rules: ['linear'] });
      continue;
    }
    if (found.comments.some(body => body.includes(EVIDENCE))) continue;
    lacking.push(card);
    deps.say(`NO EVIDENCE  ${card} has no evidence comment from close-card`);
    await deps.log({ at: pacific(deps.now()), card, verdict: 'NO EVIDENCE', rules: ['no-evidence-comment'] });
    if (!command.reopen || found.stateType !== 'completed') continue;
    try {
      const back = found.states.filter(state => state.type === 'started').sort((a, b) => a.position - b.position)[0];
      if (!back) throw new Error('the team has no started state');
      await linear.comment(found.id, 'Reopened by the proof audit: this card was Complete with no evidence comment. Close it with `pnpm close-card`.');
      await linear.move(found.id, back.id);
      deps.say(`  reopened ${card} to ${back.name}`);
    } catch (error) {
      unchecked += 1;
      deps.say(`  could not reopen ${card}: ${(error as Error).message}`);
      await deps.log({ at: pacific(deps.now()), card, verdict: 'NOT REOPENED', rules: ['linear'], why: (error as Error).message });
    }
  }
  deps.say(`\n${cards.length} Complete card(s) read, ${lacking.length} without evidence${lacking.length ? `: ${lacking.join(', ')}` : ''}, ${unchecked} not checked.`);
  return lacking.length ? EXIT.refused : unchecked ? EXIT.couldNotCheck : EXIT.proven;
}

export async function run(args: string[], deps: Deps): Promise<number> {
  const rest = args.filter(arg => arg !== '--');
  const flag = (name: string) => rest.includes(name) && !!rest.splice(rest.indexOf(name), 1);
  // An option with no value is a mistake, never an empty list, which would mean every card.
  const option = (name: string) => {
    if (!rest.includes(name)) return undefined;
    const [, value] = rest.splice(rest.indexOf(name), 2);
    return value && !value.startsWith('-') ? value : '';
  };
  const usage = async () => {
    deps.say(USAGE);
    await deps.log({ at: pacific(deps.now()), verdict: 'COULD NOT CHECK', rules: ['usage'], args });
    return EXIT.couldNotCheck;
  };

  if (flag('--audit')) {
    const reopen = flag('--reopen');
    const days = option('--days') ?? '14';
    const named = option('--cards');
    const cards = named?.toUpperCase().split(',') ?? [];
    if (rest.length || !/^[1-9]\d*$/.test(days) || !cards.every(card => CARD.test(card)) || (reopen && !cards.length)) return usage();
    return audit({ days: Number(days), cards, reopen }, deps);
  }
  const number = option('--pr');
  if (number !== undefined) {
    if (rest.filter(arg => arg !== '--check').length || !/^[1-9]\d*$/.test(number)) return usage();
    let verdict: Verdict;
    try { verdict = await judge(await deps.pull(Number(number)), null, deps); } catch (error) {
      deps.say(`COULD NOT CHECK  GitHub could not be read: ${(error as Error).message}`);
      await deps.log({ at: pacific(deps.now()), pr: Number(number), verdict: 'COULD NOT CHECK', rules: ['github'] });
      return EXIT.couldNotCheck;
    }
    await record(verdict, deps);
    return verdict.exit;
  }
  const check = flag('--check');
  const card = rest[0]?.toUpperCase() ?? '';
  if (rest.length !== 1 || !CARD.test(card)) return usage();
  const verdict = await cardVerdict(card, deps);
  await record(verdict, deps);
  if (verdict.exit !== EXIT.proven || check) return verdict.exit;
  return close(verdict, deps);
}

async function repoFile(commit: string, path: string): Promise<string | null> {
  try {
    const { stdout } = await promisify(execFile)('gh', ['api', `repos/{owner}/{repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${commit}`, '-H', 'Accept: application/vnd.github.raw+json'], { maxBuffer: 8 * 1024 * 1024, timeout: 60_000 });
    return stdout;
  } catch (error) {
    if (/HTTP 404/.test((error as { stderr?: string }).stderr ?? '')) return null;
    throw new Error('GitHub did not answer');
  }
}

const realGit = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

export async function deployed(commit: string, merge: string, git = realGit): Promise<boolean> {
  git('fetch', '--quiet', 'origin', 'main');
  try {
    git('merge-base', '--is-ancestor', commit, 'origin/main');
    git('merge-base', '--is-ancestor', merge, commit);
    return true;
  } catch {
    return false;
  }
}

const FIELDS = 'number,title,url,body,headRefName,headRefOid,mergedAt,comments,mergeCommit';

export async function pushes(pull: PullRequest, api: (args: string[]) => Promise<any> = gh): Promise<{ pushes: Push[]; commits: Commit[] }> {
  const { workflow_runs } = await api(['api', `repos/{owner}/{repo}/actions/workflows/${WORKFLOW}/runs?branch=${encodeURIComponent(pull.headRefName)}&event=pull_request&per_page=100`]) as { workflow_runs: { head_sha: string; created_at: string }[] };
  const commits: Commit[] = [];
  for (let page = 1; ; page += 1) {
    const found = await api(['api', `repos/{owner}/{repo}/pulls/${pull.number}/commits?per_page=100&page=${page}`]) as { sha: string; parents: { sha: string }[] }[];
    commits.push(...found.map(one => ({ sha: one.sha, parents: one.parents.map(parent => parent.sha) })));
    if (found.length < 100) break;
  }
  return { pushes: workflow_runs.map(run => ({ sha: run.head_sha, at: run.created_at })), commits };
}

async function gh(args: string[]) {
  const { stdout } = await promisify(execFile)('gh', args, { maxBuffer: 32 * 1024 * 1024, timeout: 60_000 });
  return JSON.parse(stdout);
}

async function linearClient(): Promise<Linear> {
  const key = process.env.LINEAR_API_KEY || await onePassword('Julia Linear', 'LINEAR_API_KEY').catch(() => {
    throw new Error('no LINEAR_API_KEY, and 1Password has no "Julia Linear" item');
  });
  secrets.push(key);
  const ask = async (query: string, variables: Record<string, unknown>) => {
    const response = await fetch('https://api.linear.app/graphql', {
      method: 'POST', headers: { Authorization: key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(30_000),
    });
    const answer = await response.json().catch(() => null) as { data?: any; errors?: { message: string }[] } | null;
    if (!response.ok || !answer?.data || answer.errors) throw new Error(`Linear answered ${response.status} ${answer?.errors?.[0]?.message ?? ''}`.trim());
    return answer.data;
  };
  return {
    async card(identifier) {
      const { issue } = await ask(`query($id: String!) { issue(id: $id) { id identifier state { type } comments(first: 250) { nodes { body } } team { states { nodes { id name type position } } } } }`, { id: identifier });
      return { id: issue.id, identifier: issue.identifier, stateType: issue.state.type, comments: issue.comments.nodes.map((node: { body: string }) => node.body), states: issue.team.states.nodes };
    },
    async completedSince(iso) {
      const found: string[] = [];
      for (let after: string | null = null; ;) {
        const { issues }: any = await ask(`query($since: DateTimeOrDuration!, $after: String) { issues(first: 100, after: $after, filter: { completedAt: { gt: $since }, team: { key: { eq: "JUL" } } }) { nodes { identifier } pageInfo { hasNextPage endCursor } } }`, { since: iso, after });
        found.push(...issues.nodes.map((node: { identifier: string }) => node.identifier));
        if (!issues.pageInfo.hasNextPage) return found;
        after = issues.pageInfo.endCursor;
      }
    },
    async comment(issueId, body) {
      const data = await ask(`mutation($input: CommentCreateInput!) { commentCreate(input: $input) { success } }`, { input: { issueId, body } });
      if (!data.commentCreate.success) throw new Error('Linear did not take the comment');
    },
    async move(id, stateId) {
      const data = await ask(`mutation($id: String!, $stateId: String!) { issueUpdate(id: $id, input: { stateId: $stateId }) { success } }`, { id, stateId });
      if (!data.issueUpdate.success) throw new Error('Linear did not move the card');
    },
  };
}

export function realDeps(env = process.env): Deps {
  const logFile = env.JULIA_CLOSE_CARD_LOG || join(homedir(), '.local/state/julia-proof/close-card.jsonl');
  return {
    pulls: card => gh(['pr', 'list', '--state', 'merged', '--search', card, '--limit', '50', '--json', FIELDS]),
    pull: number => gh(['pr', 'view', String(number), '--json', FIELDS]),
    fetch,
    repoFile,
    async runCheck(pull, check) {
      if (!pull.mergeCommit?.oid) throw new Error('GitHub named no merge commit');
      return runMerged(process.cwd(), pull.mergeCommit.oid, check);
    },
    linear: linearClient,
    pushes: pull => pushes(pull),
    deployed: (commit, merge) => deployed(commit, merge),
    say: line => console.log(redact(line, secrets)),
    async log(entry) {
      await mkdir(dirname(logFile), { recursive: true });
      await appendFile(logFile, `${redact(JSON.stringify(entry), secrets)}\n`);
    },
    now: () => Date.now(),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    // Before gh or git is started with anything.
    const tracing = tracingProblem();
    if (tracing) throw new Error(tracing);
    process.exitCode = await run(process.argv.slice(2), realDeps());
  } catch (error) {
    console.error(`COULD NOT CHECK  ${redact((error as Error).message, secrets)}`);
    await realDeps().log({ at: pacific(Date.now()), verdict: 'COULD NOT CHECK', rules: ['crashed'], why: (error as Error).message }).catch(() => {});
    process.exitCode = EXIT.couldNotCheck;
  }
}
