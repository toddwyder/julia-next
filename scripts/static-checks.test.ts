// Lint, the type check and the TypeScript rule, run as tests: the `package-tests` CI job
// installs the locked dependencies and runs every test file, so a finding turns it red.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import test, { before } from 'node:test';

const root = join(import.meta.dirname, '..');

const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

function passes(command: string, ...args: string[]): void {
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(command, args, { cwd: root, env, encoding: 'utf8' });
  assert.equal(result.status, 0, `${command} ${args.join(' ')} failed\n${result.stdout}${result.stderr}`);
}

// CI clones one commit deep, which has no base branch to compare with.
before(() => {
  if (git('rev-parse', '--is-shallow-repository') !== 'true') return;
  const base = process.env.GITHUB_BASE_REF || 'main';
  git('fetch', '--quiet', '--no-tags', '--unshallow', 'origin', `+refs/heads/${base}:refs/remotes/origin/${base}`, git('rev-parse', 'HEAD'));
});

test('lint has no findings', () => passes('pnpm', 'run', 'lint'));

test('the project type-checks', () => passes('pnpm', 'run', 'typecheck'));

test('changed source is TypeScript', () => passes(process.execPath, 'scripts/check-new-files-typescript.ts'));
