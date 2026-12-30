// The rules for a card's saved runs, with no network and no browser. `scripts/card-run.ts` writes the
// records, the pull request check (`scripts/check-card-runs.ts`) and `pnpm close-card` read them.
// Imports nothing that needs installing: the CI job that runs the check installs nothing.
import { createHash } from 'node:crypto';

export const LIVE = 'https://julia-next-hazel.vercel.app';
/** Committed: the card's steps, and its runs before the work and on the builder's change. */
export const RUNS = 'scripts/card-runs';
export const stepsFile = (card: string) => `${RUNS}/${card}/steps.ts`;
export const recordFile = (card: string, run: 'before' | 'branch') => `${RUNS}/${card}/${run}.json`;

/** A recipe made up for tests: smoke's two seeds, the demonstration library's, or one a script planted. */
const PRACTICE = /\/recipes\/(smoke-seed-|demo-|practice-)/;
export const practicePages = (addresses: string[]) => [...new Set(addresses.filter(address => PRACTICE.test(address)))];

export type RunKind = 'before' | 'branch' | 'after';
/** `broke` is a run that could not be made, which shows nothing either way. */
export type Outcome = 'passed' | 'failed' | 'broke';
export type RunRecord = {
  card: string;
  run: RunKind;
  site: string;
  commit: string;
  at: string;
  /** sha256 of the steps file, so that the three runs are the same run. */
  steps: string;
  outcome: Outcome;
  /** What the run claimed and whether the screen showed it. */
  seen: { line: string; ok: boolean; picture: string }[];
  failure: string | null;
  /** Every address the run's page was at. */
  pages: string[];
  /** The supervisor's words, when the fault stayed hidden before the work. */
  answered?: string;
};

export const stepsHash = (source: string) => createHash('sha256').update(source.replaceAll('\r\n', '\n')).digest('hex');

export function outcomeOf(seen: RunRecord['seen'], failure: string | null): Outcome {
  if (failure || !seen.length) return 'broke';
  return seen.every(one => one.ok) ? 'passed' : 'failed';
}

/**
 * Whether a change to this path could be noticed by the household. Tools, documents and tests cannot.
 * `package.json` alone is a script list; a dependency change also changes the lockfile.
 */
export function isProductPath(path: string): boolean {
  return !(path.endsWith('.md')
    || /^(docs|formal|scripts|\.agents|\.claude|\.codex|\.github|\.impeccable)\//.test(path)
    || /\.(test|spec|e2e)\.[cm]?[jt]sx?$/.test(path)
    || /^(\.dependency-cruiser\.mjs|\.env\.example|\.gitattributes|\.gitignore|\.graphifyignore|\.mcp\.json|\.oxlintrc\.json|package\.json|renovate\.json)$/.test(path));
}

export const cardIn = (...names: string[]) => names.map(name => /\bJUL-\d+(?!\d)/i.exec(name)?.[0].toUpperCase()).find(Boolean) ?? null;

/** A file as GitHub's compare lists it: its path, what was done to it, its new contents' hash and its lines. */
export type OwnFile = { filename: string; previous_filename?: string; status?: string; sha?: string; patch?: string };
export const pathsOf = (files: OwnFile[]) => files.flatMap(file => [file.filename, ...(file.previous_filename ? [file.previous_filename] : [])]);
/** The lines taken out and put in, without where in the file: other people's work above them moves that. */
const linesOf = (patch: string) => patch.split('\n').filter(line => /^[+\-\\]/.test(line)).join('\n');

/**
 * The paths a pull request itself has changed since a run. `atRun` and `now` are what it changes against
 * main at each of the two, and `main` is the paths main changed in between. A file main left alone must
 * be the very same file; one main also changed must have the same lines taken out and put in.
 */
export function ownChangedSince(atRun: OwnFile[], now: OwnFile[], main: string[]): string[] {
  const before = new Map(atRun.map(file => [file.filename, file]));
  const after = new Map(now.map(file => [file.filename, file]));
  const same = (path: string) => {
    const [was, is] = [before.get(path), after.get(path)];
    if (!was || !is || was.status !== is.status || was.previous_filename !== is.previous_filename) return false;
    if (was.sha === is.sha) return true;
    return main.includes(path) && was.patch !== undefined && is.patch !== undefined && linesOf(was.patch) === linesOf(is.patch);
  };
  return pathsOf([...new Set([...before.keys(), ...after.keys()])].filter(path => !same(path)).map(path => after.get(path) ?? before.get(path)!));
}

export type Change = {
  card: string | null;
  /** Every path the pull request changes. */
  files: string[];
  /** A file of the checked-out change, or null. */
  read(path: string): Promise<string | null>;
  /** The paths the pull request itself has changed since a commit; what came in from main is not its own. */
  changedSince(commit: string): Promise<string[]>;
};

/** Why a pull request may not pass for want of the card's runs. Empty for a change nobody can notice. */
export async function runProblems({ card, files, read, changedSince }: Change): Promise<string[]> {
  if (!files.some(isProductPath)) return [];
  if (!card) return ['This changes what the household sees, and neither its title nor its branch names a card (JUL-n).'];
  const steps = await read(stepsFile(card));
  const problems: string[] = [];
  async function record(run: 'before' | 'branch', what: string): Promise<RunRecord | null> {
    const file = recordFile(card!, run);
    const text = await read(file);
    // A record left on main by an earlier pull request of the card says nothing about this one.
    if (!text || !files.includes(file)) {
      problems.push(`No record of ${what}: ${file} is not part of this pull request.`);
      return null;
    }
    let found: RunRecord;
    try {
      found = JSON.parse(text);
    } catch {
      problems.push(`${file} is not a saved run.`);
      return null;
    }
    if (found.card !== card || found.run !== run || !Array.isArray(found.seen)) {
      problems.push(`${file} is not a saved ${run} run of ${card}.`);
      return null;
    }
    const practice = practicePages(found.pages ?? []);
    if (practice.length) problems.push(`${file} was run on a practice recipe (${practice.join(', ')}). The card’s case is a real recipe.`);
    if (steps === null || found.steps !== stepsHash(steps)) problems.push(`${file} was not made with ${stepsFile(card!)} as it is now.`);
    return found;
  }

  const before = await record('before', 'the card’s real case on the live site before the work');
  if (before) {
    if (before.site !== LIVE) problems.push(`The run before the work was on ${before.site}, not the live site ${LIVE}.`);
    if (before.outcome === 'broke') problems.push(`The run before the work could not be made (${before.failure ?? 'it saw nothing'}), so it shows nothing.`);
    if (before.outcome === 'passed' && !before.answered?.trim()) {
      problems.push('The run before the work passed: the fault stayed hidden, so its cause is unknown. Ask the supervisor, then save their answer with --answered.');
    }
  }
  const branch = await record('branch', 'the same run on this change, with real recipes read by the real AI');
  if (branch) {
    if (branch.outcome !== 'passed') problems.push(`The run on this change did not pass (${branch.failure ?? branch.seen.filter(one => !one.ok).map(one => one.line).join('; ')}).`);
    else {
      const later = (await changedSince(branch.commit)).filter(isProductPath);
      if (later.length) problems.push(`This pull request’s own app files changed after the run on ${branch.commit.slice(0, 8)} (${later.join(', ')}). Work that came in from main is not counted. Run it again: pnpm live-check --card ${card} --from HEAD`);
    }
  }
  return problems;
}

/** Why a card whose pull request saved a run before the work may not close yet. */
export function afterProblems(card: string, record: RunRecord | null, steps: string, deployed: boolean): string[] {
  const again = `Run it on the live site: pnpm live-check --card ${card} --after`;
  if (!record || record.card !== card || record.run !== 'after' || record.site !== LIVE) return [`No record of the card’s run on the live site after the merge. ${again}`];
  if (record.outcome !== 'passed') return [`The run on the live site after the merge did not pass. ${again}`];
  if (record.steps !== stepsHash(steps)) return [`The run after the merge used other steps than the ones merged. ${again}`];
  if (practicePages(record.pages ?? []).length) return [`The run after the merge used a practice recipe, not a real one. ${again}`];
  return deployed ? [] : [`The run after the merge saw ${record.commit.slice(0, 8)}, which is not main with this merge in it. ${again}`];
}
