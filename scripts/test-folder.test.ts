// A test that takes a folder's permissions away must leave nothing behind, however it ends. A folder
// left shut cannot be listed or removed, and the server's cleaner used to ask a person about each.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';

import { testFolder } from './test-folder.ts';

/** A test file of one case that shuts a folder in its own and then ends as `ending` says. */
function shutting(t: TestContext, ending: string) {
  const top = testFolder(t, 'shut-');
  const scratch = join(top, 'scratch');
  mkdirSync(scratch);
  const file = join(top, 'case.test.mjs');
  writeFileSync(file, `
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { testFolder } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, 'test-folder.ts')).href)};
test('case', async t => {
  const made = testFolder(t, 'case-');
  mkdirSync(made + '/shut');
  writeFileSync(made + '/shut/file', 'x');
  chmodSync(made + '/shut', 0o300);
  chmodSync(made, 0o300);
  process.stdout.write('shut\\n');
  ${ending}
});
`);
  const env = { ...process.env, JULIA_SCRATCH_DIR: scratch };
  delete (env as Record<string, string | undefined>).NODE_TEST_CONTEXT;
  return { file, scratch, env: env as NodeJS.ProcessEnv };
}

for (const [how, ending] of [
  ['passes', ''],
  ['fails', "throw new Error('failed');"],
  ['times out', 'await new Promise(done => setTimeout(done, 5_000));'],
]) {
  test(`a test that ${how} with its folder shut leaves nothing`, t => {
    const { file, scratch, env } = shutting(t, ending);
    const run = spawnSync(process.execPath, ['--test', '--test-timeout=1000', file], { env, encoding: 'utf8', timeout: 30_000 });
    assert.match(run.stdout, /shut/, run.stdout + run.stderr);
    assert.equal(run.status === 0, how === 'passes', run.stdout);
    assert.deepEqual(readdirSync(scratch), []);
  });
}

test('a hung test run that is stopped with its folder shut leaves nothing', async t => {
  const { file, scratch, env } = shutting(t, 'await new Promise(done => setTimeout(done, 30_000));');
  const child = spawn(process.execPath, [file], { env, stdio: ['ignore', 'pipe', 'ignore'] });
  t.after(() => child.kill('SIGKILL'));
  await new Promise(done => child.stdout.on('data', data => { if (String(data).includes('shut')) done(undefined); }));
  const ended = new Promise(done => child.once('exit', (_, signal) => done(signal)));
  child.kill('SIGTERM');
  assert.equal(await ended, 'SIGTERM');
  assert.deepEqual(readdirSync(scratch), []);
});
