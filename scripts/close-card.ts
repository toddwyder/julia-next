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
// What it checks: every part of the Proof section is there; no link or file is dead; a bug fix's
// test passes on main and fails its own assertion with the fix put back, which the gate runs
// itself; and a passing review by another GitHub account. It runs code only from a merge commit
// that is on main, with an empty home folder.
//
// A run record is only a pointer: anybody can write one. For what it names, the gate gets its own
// answer: the two commands in CI_COMMANDS from the CI workflow's own jobs at the merged head, and
// `pnpm smoke` by running the smoke against the live site now. Any other command is refused.
// Files a record lists are attached as the builder's; the gate did not make them, and whether
// they show what the words say is the reviewer's job.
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
import { childEnv, LIVE } from './smoke.ts';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { CARD, isCheck, isUrl, outsideReviews, parseProof, proofLinks, reviewProblems, sameCommit, type Problem, type Proof, type Review } from './proof-plan.ts';
import { redact } from './observe-plan.ts';
import { onePassword, secrets } from './observe-read.ts';
import { runMerged, runnable, type CheckResult, type CheckRun } from './proof-check-run.ts';
import { parseRecord, producer, RECORD_SUFFIX, sha256, tracingProblem, type RunRecord } from './proof-record.ts';

export const EXIT = { proven: 0, refused: 1, couldNotCheck: 2 } as const;

export const USAGE = 'usage: pnpm close-card JUL-n [--check]  |  --pr <number>  |  --audit [--days 14] [--cards JUL-1,JUL-2]  |  --audit --reopen --cards JUL-1,JUL-2';

export type PullRequest = {
  number: number; title: string; url: string; body: string; headRefName: string; headRefOid: string;
  mergedAt: string | null; comments: Review[]; author?: { login?: string } | null;
  mergeCommit?: { oid: string } | null;
};

export type LinearCard = { id: string; identifier: string; stateType: string; comments: string[]; states: { id: string; name: string; type: string; position: number }[] };

export type CiJob = { name: string; status: string; conclusion: string | null; workflow: string; head: string };

/** The one workflow whose jobs answer for a record: another's job of the same name says nothing. */
export const WORKFLOW = '.github/workflows/ci.yml';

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
  /** The jobs of the newest run of the CI workflow on a commit. */
  ciChecks(commit: string): Promise<CiJob[]>;
  /** Runs the smoke against the live site, which has to be serving this pull request's merge. */
  liveSmoke(pull: PullRequest): Promise<{ exit: number; detail: string }>;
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
  /** What the gate found out for itself about the recorded commands. */
  verified?: string[];
};

/**
 * The only commands a GitHub check answers for, each written as CI runs it. A narrower run (one
 * file, one name pattern) says nothing about what CI ran. A test holds these to the workflow.
 */
export const CI_COMMANDS = {
  'package-tests': 'node scripts/test-owners.mjs --run local',
  'browser-tests': 'pnpm run test:e2e --reporter=line',
} as const;

/** Where the gate gets its own answer for a recorded command; null when it has no way to. */
export function answeredBy(command: string[]): 'package-tests' | 'browser-tests' | 'smoke' | null {
  // `pnpm -s test:e2e` and `pnpm run test:e2e --reporter=line` are one command.
  const plain = (words: string[]) => (words[0] === 'pnpm' ? words.filter(word => !['-s', '--silent', 'run', '--reporter=line'].includes(word)) : words).join(' ');
  const given = plain(command);
  if (['pnpm smoke', 'node scripts/smoke.ts'].includes(given)) return 'smoke';
  return (Object.keys(CI_COMMANDS) as (keyof typeof CI_COMMANDS)[]).find(check => plain(CI_COMMANDS[check].split(' ')) === given) ?? null;
}

async function verify(kind: 'package-tests' | 'browser-tests' | 'smoke', pull: PullRequest, deps: Deps, problems: Problem[], unsure: Problem[], verified: string[]) {
  const refuse = (message: string) => problems.push({ rule: 'unverified', message });
  const cannot = (message: string) => unsure.push({ rule: 'unverified', message });
  try {
    if (kind === 'smoke') {
      const { exit, detail } = await deps.liveSmoke(pull);
      if (exit === 0) verified.push(`the gate ran the smoke against the live site and it passed: ${detail}`);
      else if (exit === 1) refuse(`The gate ran the smoke against the live site and it failed: ${detail}`);
      else cannot(`The gate could not run the smoke against the live site: ${detail}`);
      return;
    }
    const found = (await deps.ciChecks(pull.headRefOid))
      .filter(one => one.name === kind && one.workflow === WORKFLOW && one.head === pull.headRefOid);
    const head = pull.headRefOid.slice(0, 8);
    if (!found.length) refuse(`GitHub has no "${kind}" check at ${head}, so the recorded run stands on its own word.`);
    else if (found.some(one => one.status !== 'completed')) cannot(`GitHub's "${kind}" check at ${head} has not finished.`);
    else if (found.some(one => one.conclusion !== 'success')) refuse(`GitHub's "${kind}" check at ${head} did not succeed (${found.map(one => one.conclusion).join(', ')}).`);
    else verified.push(`GitHub's "${kind}" check succeeded at ${head}`);
  } catch (error) {
    cannot(`The ${kind === 'smoke' ? 'live smoke' : `"${kind}" check`} could not be had: ${(error as Error).message}`);
  }
}

/** A record counts when the run it describes was of this head, of this repository's own code, and ended well. */
async function recordProblems(run: RunRecord, head: string, deps: Deps, unsure: Problem[]): Promise<string[]> {
  const problems: string[] = [];
  if (run.head.toLowerCase() !== head) problems.push(`is a run at ${run.head.slice(0, 8)}, not the merged head ${head.slice(0, 8)}`);
  if (run.exit !== 0) problems.push(`is a run that failed (exit ${run.exit})`);
  const made = producer(run.command);
  try {
    const source = made && await deps.repoFile(head, 'script' in made ? 'package.json' : made.file);
    const known = !!made && source != null && (!('script' in made) || !!JSON.parse(source).scripts?.[made.script]);
    if (!known) problems.push(`ran "${run.command.join(' ')}", which is not this repository's code at the merged head`);
  } catch (error) {
    unsure.push({ rule: 'record-unchecked', message: `The command of a run record could not be checked: ${(error as Error).message}` });
  }
  return problems;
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

  const listed = new Map<string, string>();
  const records = new Set<string>();
  let read = true;
  const needed = new Set<'package-tests' | 'browser-tests' | 'smoke'>();
  for (const target of proof.evidence.filter(one => one.endsWith(RECORD_SUFFIX) && !isUrl(one))) {
    const got = found.get(target)!;
    if (got.state !== 'alive') { read = false; continue; }
    records.add(target);
    const run = parseRecord(got.bytes.toString('utf8'));
    if (typeof run === 'string') { problems.push({ rule: 'record', message: `${target} ${run}.` }); continue; }
    const wrong = await recordProblems(run, head, deps, unsure);
    for (const problem of wrong) problems.push({ rule: 'record', message: `${target} ${problem}.` });
    const kind = answeredBy(run.command);
    if (!wrong.length && !kind) problems.push({ rule: 'unverified', message: `${target} records "${run.command.join(' ')}", which the gate has no way to check. It checks only ${Object.values(CI_COMMANDS).join(', ')} and pnpm smoke.` });
    else if (!wrong.length && kind) needed.add(kind);
    for (const file of run.files) listed.set(file.path, file.sha256);
  }
  for (const target of proof.evidence) {
    if (records.has(target)) continue;
    const got = found.get(target);
    if (got?.state !== 'alive') continue;
    const expected = listed.get(target);
    if (!expected) problems.push({ rule: 'unrecorded', message: `${target} is in no run record, so nothing says a run at ${head.slice(0, 8)} made it. Run it through \`pnpm proof-run\`.` });
    else if (sha256(got.bytes) !== expected) problems.push({ rule: 'record', message: `${target} is not the file its run record wrote: it was changed.` });
  }
  if (proof.evidence.length && !records.size && read) problems.push({ rule: 'no-record', message: `The evidence names no run record (a ${RECORD_SUFFIX} file from \`pnpm proof-run\`).` });

  const verified: string[] = [];
  // The smoke signs in to the live site, so it is not run for a pull request that is not merged.
  for (const kind of needed) if (kind !== 'smoke' || pull.mergedAt) await verify(kind, pull, deps, problems, unsure, verified);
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
  problems.push(...reviewProblems(pull.comments, head, pull.author?.login ?? ''));
  const exit = problems.length ? EXIT.refused : unsure.length ? EXIT.couldNotCheck : EXIT.proven;
  return { exit, card: card ?? proof.card, pull, proof, problems, unsure, runs: verdictRuns, verified };
}

const pacific = (at: number) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', dateStyle: 'medium', timeStyle: 'short' }).format(at) + ' Pacific';

async function record(verdict: Verdict, deps: Deps) {
  const { card, pull, exit, problems, unsure, proof } = verdict;
  const word = exit === EXIT.proven ? 'PROVEN' : exit === EXIT.refused ? 'REFUSED' : 'COULD NOT CHECK';
  deps.say(`${word}  ${card || '(no card)'}${pull ? `  pull request #${pull.number}, merged head ${pull.headRefOid.slice(0, 8)}` : ''}`);
  for (const problem of problems) deps.say(`  refused [${problem.rule}] ${problem.message}`);
  for (const problem of unsure) deps.say(`  unsure  [${problem.rule}] ${problem.message}`);
  for (const line of verdict.verified ?? []) deps.say(`  checked ${line}`);
  await deps.log({
    at: pacific(deps.now()), card, pr: pull?.number ?? null, head: pull?.headRefOid ?? null, verdict: word,
    rules: problems.map(problem => problem.rule), unsure: unsure.map(problem => problem.rule), evidence: proof?.evidence ?? [], runs: verdict.runs ?? [], verified: verdict.verified ?? [],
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

/** Marks the lines of a comment so that a rerun does not post it twice. */
const marker = (head: string) => `close-card proof ${head}`;

export function proofComment(verdict: Verdict): string {
  const { pull, proof } = verdict;
  const review = outsideReviews(pull!.comments, pull!.author?.login ?? '').at(-1)!;
  return [
    `**Proof that this card is done** (${marker(pull!.headRefOid)})`,
    `Pull request: ${pull!.url}`,
    `### Why this proves it is done\n${proof!.why}`,
    `### What was really done\n${proof!.action}`,
    `### Checked by the gate itself\n${(verdict.verified ?? []).map(line => `- ${line}`).join('\n') || 'Nothing beyond the parts below.'}`,
    `### Attached by the builder (the gate did not make these)\n${proof!.evidence.map(found => `- ${found}`).join('\n')}\n\nMade by: \`${proof!.madeBy}\``,
    `### Not proven\n${proof!.notProven}`,
    `### Observability\n${proof!.observability}`,
    `### Recurrence check\n${proof!.checks.length ? `${proof!.checks.map(check => `- ${check.path}${check.name ? ` :: ${check.name}` : ''}`).join('\n')}\n\n${(verdict.runs ?? []).map(run => `- the gate ran ${run.check}: ${run.why}`).join('\n')}` : 'Not a bug fix'}`,
    review.body.trim().replace(/^## /, '### '),
    '_Reopen the card if this does not show it._',
  ].join('\n\n');
}

async function close(verdict: Verdict, deps: Deps): Promise<number> {
  try {
    const linear = await deps.linear();
    const card = await linear.card(verdict.card);
    const done = card.states.filter(state => state.type === 'completed').sort((a, b) => a.position - b.position)[0];
    if (!done) throw new Error('the team has no completed state');
    if (!card.comments.some(body => body.includes(marker(verdict.pull!.headRefOid)))) await linear.comment(card.id, proofComment(verdict));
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
  const lacking: string[] = [];
  let unchecked = 0;
  for (const card of cards) {
    const verdict = await cardVerdict(card, deps);
    await record(verdict, deps);
    if (verdict.exit === EXIT.couldNotCheck) unchecked += 1;
    if (verdict.exit !== EXIT.refused) continue;
    lacking.push(card);
    if (!command.reopen) continue;
    try {
      const found = await linear!.card(card);
      const back = found.states.filter(state => state.type === 'started').sort((a, b) => a.position - b.position)[0];
      if (!back) throw new Error('the team has no started state');
      if (found.stateType !== 'completed') continue;
      await linear!.comment(found.id, `Reopened by the proof audit: this card has no proof that passes.\n\n${verdict.problems.map(problem => `- ${problem.message}`).join('\n')}`);
      await linear!.move(found.id, back.id);
      deps.say(`  reopened ${card} to ${back.name}`);
    } catch (error) {
      unchecked += 1;
      deps.say(`  could not reopen ${card}: ${(error as Error).message}`);
      await deps.log({ at: pacific(deps.now()), card, verdict: 'NOT REOPENED', rules: ['linear'], why: (error as Error).message });
    }
  }
  deps.say(`\n${cards.length} Complete card(s) read, ${lacking.length} without proof${lacking.length ? `: ${lacking.join(', ')}` : ''}, ${unchecked} not checked.`);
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

export async function ciChecks(commit: string, api: (args: string[]) => Promise<any> = gh): Promise<CiJob[]> {
  const { workflow_runs } = await api(['api', `repos/{owner}/{repo}/actions/workflows/${WORKFLOW.split('/').at(-1)}/runs?head_sha=${commit}&per_page=100`]) as { workflow_runs: { id: number; run_number: number; path: string }[] };
  const newest = [...workflow_runs].sort((a, b) => b.run_number - a.run_number)[0];
  if (!newest) return [];
  const { jobs } = await api(['api', `repos/{owner}/{repo}/actions/runs/${newest.id}/jobs?filter=latest&per_page=100`]) as { jobs: { name: string; status: string; conclusion: string | null; head_sha: string }[] };
  return jobs.map(job => ({ name: job.name, status: job.status, conclusion: job.conclusion, workflow: newest.path.split('@')[0], head: job.head_sha }));
}

/** Beyond what any child needs: 1Password's own sign-in, the browser's location, the report folder. */
export const SMOKE_VARIABLES = ['OP_SERVICE_ACCOUNT_TOKEN', 'OP_CONFIG_DIR', 'PLAYWRIGHT_BROWSERS_PATH', 'JULIA_SMOKE_REPORTS'];

const realGit = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

export async function liveSmoke(pull: PullRequest, { send = fetch, git = realGit, execute = execFile as any } = {}): Promise<{ exit: number; detail: string }> {
  const response = await send(`${LIVE}/api/health`, { redirect: 'manual', signal: AbortSignal.timeout(30_000) });
  const { commit } = await response.json().catch(() => ({})) as { commit?: string };
  if (!/^[0-9a-f]{40}$/.test(commit ?? '')) return { exit: 2, detail: `${LIVE}/api/health names no commit` };
  git('fetch', '--quiet', 'origin', 'main');
  try {
    git('merge-base', '--is-ancestor', commit!, 'origin/main');
    git('merge-base', '--is-ancestor', pull.mergeCommit!.oid, commit!);
  } catch {
    return { exit: 2, detail: `the live site serves ${commit!.slice(0, 8)}, which is not main with this pull request's merge in it` };
  }
  // A list of what goes in, not of what stays out: no token, emulator setting or password that the
  // shell holds. The smoke reads the live password from 1Password, which is what `OP_` is for.
  const env = { ...childEnv(SMOKE_VARIABLES), JULIA_VERIFY_URL: LIVE, JULIA_SMOKE_COMMIT: commit! };
  const smoke = fileURLToPath(new URL('./smoke.ts', import.meta.url));
  return new Promise(done => {
    execute(process.execPath, [smoke], { env, timeout: 900_000, maxBuffer: 8 * 1024 * 1024 }, (error: { code?: unknown } | null, stdout: string) => {
      const lines = stdout.trim().split('\n');
      const exit = !error ? 0 : typeof error.code === 'number' ? error.code : 2;
      const report = lines.find(line => line.startsWith('report: '));
      done({ exit, detail: exit ? lines.filter(line => /^(FAIL|STOP|SMOKE)/.test(line)).join(' ') || 'it did not finish' : `commit ${commit!.slice(0, 8)}, ${report}` });
    });
  });
}

const FIELDS = 'number,title,url,body,headRefName,headRefOid,mergedAt,comments,author,mergeCommit';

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
    ciChecks: commit => ciChecks(commit),
    liveSmoke: pull => liveSmoke(pull),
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
    // Before gh, git or the smoke is started with anything.
    const tracing = tracingProblem();
    if (tracing) throw new Error(tracing);
    process.exitCode = await run(process.argv.slice(2), realDeps());
  } catch (error) {
    console.error(`COULD NOT CHECK  ${redact((error as Error).message, secrets)}`);
    await realDeps().log({ at: pacific(Date.now()), verdict: 'COULD NOT CHECK', rules: ['crashed'], why: (error as Error).message }).catch(() => {});
    process.exitCode = EXIT.couldNotCheck;
  }
}
