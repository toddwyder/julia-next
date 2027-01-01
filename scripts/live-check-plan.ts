// The parts of `pnpm live-check` that need no network: what to send to Vercel, what the
// temporary branch changes, and what a cleanup has to delete.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export const PROJECT = {
  name: 'julia-next',
  id: 'prj_aLufIsVzqwHdoEbjY4SIY6RGAvsX',
  teamId: 'team_LXKhcOhdlA8AIchT3EhsN9an',
  repoId: 1372032836,
} as const;

export const TEMP_BRANCH = 'temp-live-check';
export const HEADER = 'x-live-test';
export const AI_KEY = 'GEMINI_API_KEY';
export const GATE_KEY = 'JULIA_AI_LIVE_TEST';
/** Names the preview's build as live-check's, so that it gets the household's project (lib/site.ts). */
export const JOB_KEY = 'JULIA_JOB';
const OUR_KEYS: readonly string[] = [AI_KEY, GATE_KEY, JOB_KEY];

export type EnvVar = { id: string; key: string; target?: string | string[]; gitBranch?: string | null };
export type Deployment = { uid: string; target?: string | null; meta?: { githubCommitRef?: string } };

/** A preview-only value, and only for the temporary branch, so no other preview is built with it. */
export function envRequest(key: typeof AI_KEY | typeof GATE_KEY | typeof JOB_KEY, value: string) {
  return { key, value, type: 'encrypted', target: ['preview'], gitBranch: TEMP_BRANCH } as const;
}

// No `target`: Vercel then builds a preview.
export function deploymentRequest(sha: string) {
  return {
    name: PROJECT.name,
    project: PROJECT.name,
    gitSource: { type: 'github', repoId: PROJECT.repoId, ref: TEMP_BRANCH, sha },
  } as const;
}

const REFUSAL = '  if (preview && !demo) return answer(403,';

/**
 * The reading route's source with its one temporary change: a preview runs the real AI for a
 * request that carries the secret header. It is pushed to the temporary branch and nowhere else.
 */
export function addLiveTestGate(source: string): string {
  if (source.split(REFUSAL).length !== 2) {
    throw new Error('The preview refusal in the recipe-reading handler has changed; update scripts/live-check-plan.ts.');
  }
  return source.replace(REFUSAL, [
    `  const liveTest = env.${GATE_KEY} && request.headers.get('${HEADER}') === env.${GATE_KEY};`,
    '  if (preview && !demo && !liveTest) return answer(403,',
  ].join('\n'));
}

/** What exists right now that a run would have made. */
export type Observed = {
  envs: EnvVar[];
  deployments: Deployment[];
  remoteBranch: boolean;
  localBranch: boolean;
  worktree: string | null;
};

export type Action =
  | { kind: 'delete-env'; id: string; key: string }
  | { kind: 'delete-deployment'; id: string }
  | { kind: 'delete-remote-branch' }
  | { kind: 'remove-worktree'; path: string }
  | { kind: 'delete-local-branch' };

const targets = (env: EnvVar): string[] => [env.target ?? []].flat();

/** Entries of our two names that any preview would be built with. */
export function previewEnvs(envs: EnvVar[]): EnvVar[] {
  return envs.filter(env => OUR_KEYS.includes(env.key) && targets(env).includes('preview'));
}

/**
 * What to delete, the secrets first. An env var is ours only when it is scoped to the temporary
 * branch: any other is somebody's own setting and stays. One that also serves production or
 * development is refused, so that a person takes preview off it.
 */
export function planCleanup(observed: Observed): { actions: Action[]; refusals: string[] } {
  const actions: Action[] = [];
  const refusals: string[] = [];
  for (const env of previewEnvs(observed.envs)) {
    if (!targets(env).every(target => target === 'preview')) refusals.push(`${env.key} is set for ${targets(env).join(' and ')}; take preview off it by hand.`);
    else if (env.gitBranch === TEMP_BRANCH) actions.push({ kind: 'delete-env', id: env.id, key: env.key });
  }
  for (const deployment of observed.deployments) {
    if (deployment.meta?.githubCommitRef === TEMP_BRANCH && deployment.target !== 'production') {
      actions.push({ kind: 'delete-deployment', id: deployment.uid });
    }
  }
  if (observed.remoteBranch) actions.push({ kind: 'delete-remote-branch' });
  if (observed.worktree) actions.push({ kind: 'remove-worktree', path: observed.worktree });
  if (observed.localBranch) actions.push({ kind: 'delete-local-branch' });
  return { actions, refusals };
}

export function describe(action: Action): string {
  switch (action.kind) {
    case 'delete-env': return `env var ${action.key} (preview)`;
    case 'delete-deployment': return `deployment ${action.id}`;
    case 'delete-remote-branch': return `branch ${TEMP_BRANCH} on origin`;
    case 'remove-worktree': return `worktree ${action.path}`;
    case 'delete-local-branch': return `local branch ${TEMP_BRANCH}`;
  }
}

/**
 * Why a new run must not start. A leftover deployment alone does not stop one: without its
 * env vars it is an ordinary preview, and the run's own cleanup takes it.
 */
export function blockers(observed: Observed): string[] {
  const { actions, refusals } = planCleanup(observed);
  return [...actions.filter(action => action.kind !== 'delete-deployment').map(describe), ...refusals];
}

/** The path of the worktree that holds the temporary branch, from `git worktree list --porcelain`. */
export function worktreeOfTempBranch(porcelain: string): string | null {
  const block = porcelain.split('\n\n').find(entry => entry.split('\n').includes(`branch refs/heads/${TEMP_BRANCH}`));
  return block?.match(/^worktree (.+)$/m)?.[1] ?? null;
}

/** What `/api/recipe-import` answered: how the import ended and, for a refusal, why. */
export type Answer = { status: string; tried?: string };

/** One link's run: why it failed, the review's "From" line and title, what the server answered, and where its screenshots are. */
export type Journey = { link: string; failure: string | null; from: string | null; shots: string; title?: string; answer?: Answer };

/** What `--report` writes, for a caller that must not read the console. Secrets are already out. */
export type RunReport = {
  journeys: Journey[];
  /** Why the run could not go on, which says nothing about the links not yet tried. */
  failure: string | null;
  /** What cleanup could not delete or verify. */
  cleanup: string[];
  production: 'quiet' | 'errors' | 'unchecked';
};

/** Writes the report, making its folder. Returns what went wrong, or null. */
export async function writeReport(path: string, report: RunReport): Promise<string | null> {
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify(report));
    return null;
  } catch (error) {
    return `The report could not be written: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** `button` holds the links that are driven with the bookmark button instead of pasted. */
export type Command = { cleanup: true } | {
  cleanup: false; links: string[]; button: string[]; from: string; report?: string;
  /** Take this card's steps instead of links; `live` names a run on the live site. */
  card?: string; live?: 'before' | 'after' | 'check'; steps?: string; answered?: string;
};

export function parseArgs(args: string[]): Command {
  const usage = 'usage: pnpm live-check [--from <ref>] [--report <file>] [--button] <recipe-link>...  |  pnpm live-check --card JUL-n (--before [--answered <words>] | --from <ref> | --after | --check <steps file>)  |  pnpm live-check --cleanup';
  const rest = args.filter(arg => arg !== '--');
  if (rest.length === 1 && rest[0] === '--cleanup') return { cleanup: true };
  let from = 'origin/main';
  let report: string | undefined;
  const links: string[] = [];
  const button: string[] = [];
  let pressed = false;
  let card: string | undefined;
  let live: 'before' | 'after' | 'check' | undefined;
  let steps: string | undefined;
  let answered: string | undefined;
  let based = false;
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === '--from') {
      const ref = rest[index += 1];
      if (!ref || ref.startsWith('-')) throw new Error(usage);
      from = ref;
      based = true;
    } else if (arg === '--card') {
      card = rest[index += 1]?.toUpperCase();
      if (!card || !/^JUL-\d+$/.test(card)) throw new Error(usage);
    } else if (arg === '--before' || arg === '--after') {
      if (live) throw new Error(usage);
      live = arg === '--before' ? 'before' : 'after';
    } else if (arg === '--check') {
      steps = rest[index += 1];
      if (live || !steps || steps.startsWith('-')) throw new Error(usage);
      live = 'check';
    } else if (arg === '--answered') {
      answered = rest[index += 1]?.trim();
      if (!answered) throw new Error(usage);
    } else if (arg === '--report') {
      report = rest[index += 1];
      if (!report || report.startsWith('-')) throw new Error(usage);
    } else if (arg === '--button') pressed = true;
    else if (/^https?:\/\/\S+$/.test(arg)) {
      links.push(arg);
      // It marks the one link after it.
      if (pressed) button.push(arg);
      pressed = false;
    } else throw new Error(`Not a recipe link: ${arg}\n${usage}`);
  }
  // A card run takes its recipes from its steps. On the change it needs `--from`, so that nobody
  // takes a run of `main` for a run of their work.
  if (card ? links.length || report || (live ? based : !based) || (answered && live !== 'before') : !links.length || live || answered) throw new Error(usage);
  return { cleanup: false, links, button, from, ...(report ? { report } : {}), ...(card ? { card } : {}), ...(live ? { live } : {}), ...(steps ? { steps } : {}), ...(answered ? { answered } : {}) };
}

export function redact(text: string, secrets: string[]): string {
  return secrets.filter(Boolean).reduce((out, secret) => out.replaceAll(secret, '[secret]'), text);
}
