// No test may leave a folder its owner cannot list or enter: it cannot be removed, and on the server
// such folders piled up until a person was needed. Every test file that takes permissions away is run
// here with scratch and temp folders of its own, which must hold no such folder afterwards. The other
// cases stop a test while its folder is shut, which is how the leftovers were made.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test, { type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';

import { testFolder } from './test-folder.ts';

const root = resolve(import.meta.dirname, '..');
const SELF = 'scripts/sealed-folders.test.ts';
/** A `chmod` to a mode written out whose owner digit is not 7: without read or without entry. */
const SHUTS = /chmod(?:Sync)?\([^\n]*?,\s*0o[0-6][0-7]{2}\b/;

/** Every folder under `top` that its owner cannot list or enter. */
function shut(top: string): string[] {
  return readdirSync(top, { withFileTypes: true, encoding: 'buffer' }).filter(entry => entry.isDirectory()).flatMap(entry => {
    const path = join(top, entry.name.toString());
    const info = statSync(path, { throwIfNoEntry: false });
    if (!info) return [];
    return (info.mode & 0o500) !== 0o500 ? [path] : shut(path);
  });
}

/** Scratch and temp folders for a child test run, and what to run it with. */
function apart(t: TestContext) {
  const top = testFolder(t, 'sealed-');
  const [scratch, tmp] = [join(top, 'scratch'), join(top, 'tmp')];
  for (const folder of [scratch, tmp]) mkdirSync(folder);
  const env: Record<string, string | undefined> = { ...process.env, JULIA_SCRATCH_DIR: scratch, TMPDIR: tmp };
  delete env.NODE_TEST_CONTEXT;
  return { top, env: env as NodeJS.ProcessEnv };
}

const shutting = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '*.test.ts', '*.test.mjs'], { cwd: root, encoding: 'utf8' })
  .split('\0').filter(file => file && file !== SELF && SHUTS.test(readFileSync(join(root, file), 'utf8')));

test('the test files that take permissions away are found', () => {
  assert.ok(shutting.includes('scripts/backup.test.ts'), shutting.join());
  assert.match("chmodSync(sealed, 0o300);", SHUTS);
  assert.match("chmodSync(join(a, 'b'), 0o000)", SHUTS);
  assert.doesNotMatch("chmodSync(made, 0o700); chmodSync(file, mode)", SHUTS);
});

for (const file of shutting) {
  test(`${file} leaves no folder shut`, t => {
    const { top, env } = apart(t);
    const run = spawnSync(process.execPath, ['--test', '--test-timeout=120000', file], { cwd: root, env, encoding: 'utf8', timeout: 300_000 });
    assert.equal(run.status, 0, run.stdout.slice(-3000));
    assert.deepEqual(shut(top), []);
  });
}

/** A test file of one case that shuts its folder and then never ends. */
function hanging(top: string) {
  const file = join(top, 'hang.test.mjs');
  writeFileSync(file, `
import { chmodSync } from 'node:fs';
import test from 'node:test';
import { testFolder } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'test-folder.ts')).href)};
test('hangs', async t => {
  chmodSync(testFolder(t, 'hang-'), 0o300);
  process.stdout.write('shut\\n');
  await new Promise(done => setTimeout(done, 8_000));
});
`);
  return file;
}

test('a test that times out with its folder shut leaves none', t => {
  const { top, env } = apart(t);
  const run = spawnSync(process.execPath, ['--test', '--test-timeout=1000', hanging(top)], { cwd: root, env, encoding: 'utf8', timeout: 30_000 });
  assert.notEqual(run.status, 0);
  assert.match(run.stdout, /shut/, 'the case got as far as shutting its folder');
  assert.deepEqual(shut(top), []);
});

test('a test run that is stopped with its folder shut leaves none', async t => {
  const { top, env } = apart(t);
  const child = spawn(process.execPath, [hanging(top)], { cwd: root, env, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => child.kill('SIGKILL'));
  await new Promise(done => child.stdout.on('data', data => { if (String(data).includes('shut')) done(undefined); }));
  assert.equal(shut(top).length, 1, 'shut while it runs');
  const ended = new Promise(done => child.once('exit', (_, signal) => done(signal)));
  child.kill('SIGTERM');
  assert.equal(await ended, 'SIGTERM');
  assert.deepEqual(shut(top), []);
});
