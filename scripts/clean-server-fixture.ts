// Real folders and git repositories for the cleaner's tests. GitHub and the processes to look at are
// plain data. The one stand-in for a whole disk: everything sits under one folder in the scratch folder.
import { execFileSync } from 'node:child_process';
import { lstatSync, lutimesSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';

import { sessionPrefixes, type Pull } from './clean-server-plan.ts';
import { apply, plan, type Config } from './clean-server-run.ts';
import { openFolders } from './open-folders.ts';
import { scratchDir, SHARED_DISK } from './scratch-dir.mjs';

const identity = { GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))), ...identity } as unknown as NodeJS.ProcessEnv;
export const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
export const head = (cwd: string) => git(cwd, 'rev-parse', 'HEAD').trim();
export const adminDir = (tree: string) => git(tree, 'rev-parse', '--absolute-git-dir').trim();

export function write(path: string, text = 'x') {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

/** Makes everything under `path` look untouched for `hours`. Links are not followed. */
export function age(path: string | Buffer, hours = 100) {
  const at = new Date(Date.now() - hours * 3_600_000);
  if (lstatSync(path).isDirectory()) {
    for (const name of readdirSync(path, { encoding: 'buffer' })) age(Buffer.concat([Buffer.from(path), Buffer.from('/'), name]), hours);
  }
  lutimesSync(path, at, at);
}

export function fixture(t: TestContext) {
  mkdirSync(scratchDir, { recursive: true });
  const base = realpathSync(mkdtempSync(join(scratchDir, 'cs-test-')));
  // A case may shut a folder, which would stop the removal and every cleanup registered after it.
  t.after(() => { openFolders(base); rmSync(base, { recursive: true, force: true }); });
  const main = join(base, 'main');
  const origin = join(base, 'origin.git');
  git(base, 'init', '-q', '-b', 'main', main);
  git(base, 'init', '-q', '--bare', origin);
  git(main, 'remote', 'add', 'origin', origin);
  write(join(main, '.gitignore'), 'node_modules/\n.next/\nbuild/\n*.log\nnext-env.d.ts\n*.tsbuildinfo\n.emulators-*\n.e2e*\n');
  // Tracked, so git lists what is ignored beneath each folder and not the folder itself.
  for (const folder of ['.agents/skills/verify-julia', 'other']) write(join(main, folder, 'tracked'));
  git(main, 'add', '-A');
  git(main, 'commit', '-q', '-m', 'first');
  git(main, 'push', '-q', 'origin', 'main');
  const worktreeHome = join(base, 'home', '.t3', 'worktrees', 'julia-next');
  const tmp = join(base, 'tmp');
  const sessions = join(tmp, 'claude');
  const scratch = join(base, 'julia-scratch');
  const runs = join(scratch, 'verify-julia', '0123456789abcdef');
  for (const folder of [worktreeHome, sessions, runs]) mkdirSync(folder, { recursive: true });

  const pulls: Pull[] = [];
  const onMain = new Set([head(main)]);
  const prHeads = new Set<string>();
  /** Commits a pull request holds below its head, and the tips of the branches on GitHub. */
  const inPulls = new Set<string>();
  const tips = new Set<string>();
  /** The branches GitHub still has, by name. */
  const branches = new Set<string>();
  const asked: string[] = [];
  const pids: string[] = [];
  /** What the questions about commits are answered with. An unknown commit is not found. */
  const ask = (path: string): unknown => {
    asked.push(path);
    const branch = /\/matching-refs\/heads\/(.+)$/.exec(path)?.[1];
    if (branch) return branches.has(decodeURIComponent(branch)) ? [{ ref: `refs/heads/${decodeURIComponent(branch)}` }] : [];
    if (path.includes('/matching-refs/')) return [...tips].map((sha, n) => ({ ref: `refs/heads/b${n}`, object: { sha } }));
    const sha = /[0-9a-f]{40}/.exec(path)![0];
    if (![onMain, prHeads, inPulls, tips].some(set => set.has(sha))) throw new Error('HTTP 404');
    if (path.includes('/compare/')) return { status: onMain.has(sha) ? 'behind' : 'diverged' };
    if (prHeads.has(sha)) return [{ number: 1, head: { sha } }];
    return inPulls.has(sha) ? [{ number: 1, head: { sha: 'f'.repeat(40) } }] : [];
  };
  const config: Config = {
    origin: [origin], pulls: () => pulls, ask, pids: () => pids, repo: main, worktreeHome, tmp, sessions,
    sessionPrefixes: sessionPrefixes(join(base, 'home'), scratch), scratch, disks: [SHARED_DISK],
  };

  /** A worktree on a branch whose one commit ends a merged pull request. */
  const finished = (name: string, state = 'MERGED') => {
    const commit = git(main, 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', name).trim();
    git(main, 'branch', name, commit);
    const path = join(worktreeHome, name);
    git(main, 'worktree', 'add', '-q', path, name);
    pulls.push({ number: pulls.length + 1, headRefName: name, headRefOid: commit, state, isCrossRepository: false });
    prHeads.add(commit);
    // GitHub deletes a merged pull request's branch and keeps a closed one's.
    if (state !== 'MERGED') branches.add(name);
    return path;
  };
  /** A worktree with a detached HEAD at `commit`, as a review makes. */
  const review = (name = 'review', commit = 'main') => {
    const path = join(worktreeHome, name);
    git(main, 'worktree', 'add', '-q', '--detach', path, commit);
    return path;
  };
  const run = (suffix = 'abc123') => join(runs, `2026-12-01T00-00-00-000Z-${suffix}`);
  const idle = () => age(base);
  const clean = (next: Config = config) => {
    idle();
    return apply(next, plan(next));
  };
  return { base, main, origin, worktreeHome, tmp, sessions, scratch, runs, config, pulls, onMain, prHeads, inPulls, tips, branches, asked, pids, finished, review, run, idle, clean };
}
export type Fixture = ReturnType<typeof fixture>;
