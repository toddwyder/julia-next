// The gate's own run of a bug fix's check: it passes at the merged head, and fails when the files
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

function testRun(cwd: string, check: CheckRun): Promise<{ exit: number; passed: number; output: string }> {
  const pattern = check.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new Promise(done => {
    // No tokens reach a run: only what a program needs to start.
    const env = { PATH: process.env.PATH, HOME: process.env.HOME } as unknown as NodeJS.ProcessEnv;
    execFile(process.execPath, ['--test', '--test-reporter=tap', `--test-name-pattern=${pattern}`, check.path], { cwd, env, timeout: 600_000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      // A pattern that matches nothing still counts the file as passed, so the test's own line is looked for.
      const passed = stdout.split('\n').filter(line => /^\s*ok \d+ - /.test(line) && line.includes(check.name) && !/# (SKIP|TODO)/i.test(line)).length;
      done({ exit: error ? 1 : 0, passed, output: `${stdout}${stderr}` });
    });
  });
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
    if (at.exit || !at.passed) return { ok: false, why: at.exit ? 'fails at the merged head' : 'ran no test of that name', base, reverted: [] };
    if (!changed.length) return { ok: false, why: 'cannot be shown red: the pull request changed no existing file to put back', base, reverted: [] };
    git(tree, 'checkout', '--quiet', base, '--', ...changed);
    const before = await testRun(tree, check);
    return before.exit
      ? { ok: true, why: 'passes at the head and fails with the fix put back', base, reverted: changed }
      : { ok: false, why: 'still passes with the fix put back, so it would not catch this bug', base, reverted: changed };
  } finally {
    try { git(root, 'worktree', 'remove', '--force', tree); } catch {}
    rmSync(folder, { recursive: true, force: true });
  }
}
