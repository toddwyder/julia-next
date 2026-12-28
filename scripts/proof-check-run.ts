// The gate's own run of a bug fix's check: it passes on the merge commit, and fails when the files
// the pull request changed are put back. Nobody's transcript is taken for either.
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export type CheckRun = { path: string; name: string };
export type CheckResult = { ok: boolean; why: string; base: string; reverted: string[] };

/** A test file node can run by itself. */
export const runnable = (path: string) => /\.test\.(ts|mjs|js)$/.test(path);
const isTest = (path: string) => /\.(test|spec|e2e)\.[cm]?[jt]sx?$/.test(path);

/** Whether a test of that name ran and failed on an assertion, not on loading or a thrown error. */
export function failedAssertion(tap: string, name: string): boolean {
  const lines = tap.split('\n');
  return lines.some((line, index) => {
    const found = /^(\s*)not ok \d+ - (.*)$/.exec(line);
    if (!found || !found[2].includes(name)) return false;
    const end = lines.findIndex((next, at) => at > index && next === `${found[1]}  ...`);
    const detail = lines.slice(index + 1, end < 0 ? index + 1 : end).join('\n');
    return /failureType: 'testCodeFailure'/.test(detail) && /code: 'ERR_ASSERTION'/.test(detail);
  });
}

function testRun(cwd: string, check: CheckRun): Promise<{ exit: number; passed: number; output: string }> {
  const pattern = check.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new Promise(done => {
    // No credentials reach a run: no tokens, and an empty home folder.
    const home = mkdtempSync(join(tmpdir(), 'julia-proof-home-'));
    const env = { PATH: process.env.PATH, HOME: home } as unknown as NodeJS.ProcessEnv;
    execFile(process.execPath, ['--test', '--test-reporter=tap', `--test-name-pattern=${pattern}`, check.path], { cwd, env, timeout: 600_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      // A pattern that matches nothing still counts the file as passed, so the test's own line is looked for.
      const passed = stdout.split('\n').filter(line => /^\s*ok \d+ - /.test(line) && line.includes(check.name) && !/# (SKIP|TODO)/i.test(line)).length;
      rmSync(home, { recursive: true, force: true });
      done({ exit: error ? 1 : 0, passed, output: `${stdout}${stderr}` });
    });
  });
}

/** The gate's way in: it runs nothing that is not a merge commit on main. */
export async function runMerged(root: string, merge: string, check: CheckRun, main = 'origin/main'): Promise<CheckResult> {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'ignore' });
  if (main.startsWith('origin/')) git('fetch', '--quiet', 'origin', main.slice('origin/'.length));
  try { git('merge-base', '--is-ancestor', merge, main); } catch { throw new Error(`${merge.slice(0, 8)} is not on ${main}, so none of it was run`); }
  return runAtBase(root, merge, `${merge}^1`, check);
}

/** Throws when the commits or a checkout cannot be had; answers when the check could be judged. */
export async function runAtBase(root: string, head: string, against: string, check: CheckRun): Promise<CheckResult> {
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  for (const commit of [head, against]) {
    // `abc^1` is fetched as `abc`, which brings its parent with it.
    try { git(root, 'cat-file', '-e', `${commit}^{commit}`); } catch { git(root, 'fetch', '--quiet', 'origin', commit.replace(/\^1$/, '')); }
  }
  const base = git(root, 'merge-base', head, against);
  const folder = mkdtempSync(join(tmpdir(), 'julia-proof-check-'));
  const tree = join(folder, 'tree');
  try {
    git(root, 'worktree', 'add', '--quiet', '--detach', tree, head);
    if (existsSync(join(root, 'node_modules'))) symlinkSync(join(root, 'node_modules'), join(tree, 'node_modules'));
    const changed = git(tree, 'diff', '--name-only', '--diff-filter=MD', base, head).split('\n').filter(path => path && !isTest(path));
    const at = await testRun(tree, check);
    if (at.exit || !at.passed) return { ok: false, why: at.exit ? 'fails at the merged commit' : 'ran no test of that name', base, reverted: [] };
    if (!changed.length) return { ok: false, why: 'cannot be shown red: the pull request changed no existing file to put back', base, reverted: [] };
    git(tree, 'checkout', '--quiet', base, '--', ...changed);
    const before = await testRun(tree, check);
    const why = !before.exit ? 'still passes with the fix put back, so it would not catch this bug'
      : !failedAssertion(before.output, check.name) ? 'does not fail on its own assertion with the fix put back (it did not load, did not run or threw), so nothing shows it catches this bug'
      : null;
    return { ok: !why, why: why ?? 'passes at the head and fails with the fix put back', base, reverted: changed };
  } finally {
    try { git(root, 'worktree', 'remove', '--force', tree); } catch {}
    rmSync(folder, { recursive: true, force: true });
  }
}
