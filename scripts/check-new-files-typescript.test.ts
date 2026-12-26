import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test, { type TestContext } from 'node:test';

import { ALLOWLIST, checkNewFilesTypescript } from './check-new-files-typescript.ts';

const CHECK_SCRIPT = join(import.meta.dirname, 'check-new-files-typescript.ts');

/** A repository whose main holds one JavaScript file in each guarded folder, on a new branch. */
function branch(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'new-files-typescript-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // A copy without the caller's git settings or the test runner's marker.
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('GIT') || key === 'NODE_TEST_CONTEXT') delete env[key];
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, env, stdio: 'pipe' });
  const write = (path: string, content = 'export const value = 1;\n') => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  const commit = () => { git('add', '-A'); git('commit', '-qm', 'change'); };
  git('init', '-q', '-b', 'main');
  for (const path of ['app/page.jsx', 'lib/kept.js', 'scripts/tool.mjs']) write(path);
  commit();
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('switch', '-qc', 'work');
  const run = () => spawnSync(process.execPath, [CHECK_SCRIPT, root], { encoding: 'utf8', env: { ...env, GITHUB_BASE_REF: '' } });
  const failed = () => checkNewFilesTypescript(root, 'origin/main').map(message => message.split(':')[0]);
  return { root, write, commit, git, run, failed };
}

test('an untouched branch passes, though main holds JavaScript', t => {
  const f = branch(t);
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
});

test('planting new JavaScript or changing old JavaScript fails and names each file', t => {
  const f = branch(t);
  f.write('lib/planted.js');
  f.write('app/planted.cjs');
  f.commit();
  f.write('app/page.jsx', 'export const value = 2;\n');
  f.write('scripts/untracked.mjs');
  assert.deepEqual(f.failed(), ['app/page.jsx', 'app/planted.cjs', 'lib/planted.js', 'scripts/untracked.mjs']);
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /lib\/planted\.js: changed source must be TypeScript/);
});

test('converting, deleting, and JavaScript outside the guarded folders all pass', t => {
  const f = branch(t);
  renameSync(join(f.root, 'lib/kept.js'), join(f.root, 'lib/kept.ts'));
  rmSync(join(f.root, 'scripts/tool.mjs'));
  f.write('lib/added.ts');
  f.write('next.config.mjs');
  f.commit();
  assert.deepEqual(f.failed(), []);
});

test('moving JavaScript to another JavaScript name fails', t => {
  const f = branch(t);
  f.git('mv', 'lib/kept.js', 'lib/moved.js');
  f.commit();
  assert.deepEqual(f.failed(), ['lib/moved.js']);
});

test('the allowlist admits a named file only when its line gives a reason', t => {
  const f = branch(t);
  f.write('lib/required.js');
  f.write('lib/unexplained.js');
  f.write(ALLOWLIST, '# comment\nlib/required.js a tool loads only JavaScript\nlib/unexplained.js\n');
  assert.deepEqual(f.failed(), [ALLOWLIST, 'lib/unexplained.js']);
});

test('a base that cannot be read fails the check', t => {
  const f = branch(t);
  f.git('update-ref', '-d', 'refs/remotes/origin/main');
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Could not compare with origin\/main/);
});
