// Every way an `--apply` can fail is reported. Nothing here cleans anything.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test, { type TestContext } from 'node:test';

import { applyAndRecord, type Steps } from './clean-server-apply.ts';
import { testFolder } from './test-folder.ts';

function steps(t: TestContext, change: Partial<Steps<number>>) {
  const folder = testFolder(t, 'cs-test-');
  const reported: string[] = [];
  const cleaned: string[] = [];
  const made: Steps<number> = {
    state: join(folder, 'state'),
    space: () => 0,
    printSpace: () => {},
    clean: () => { cleaned.push('cleaned'); return { exit: 0, removed: [], refused: [], needsHuman: [], failed: [], unreadable: [] }; },
    report: async code => { reported.push(code); },
    ...change,
  };
  return { folder, reported, cleaned, made };
}

const fail = (why: string) => () => { throw new Error(why); };

test('a clean that goes well reports nothing', async t => {
  const { made, reported } = steps(t, {});
  assert.equal(await applyAndRecord('apply', made), 0);
  assert.deepEqual(reported, []);
});

for (const [what, change] of [
  ['the measurement before the clean fails', { space: fail('git worktree list failed') }],
  ['the measurement after the clean fails', { printSpace: fail('git worktree list failed') }],
] as const) {
  test(`when ${what}, it is reported`, async t => {
    const { made, reported } = steps(t, change);
    await assert.rejects(applyAndRecord('apply', made), /git worktree list failed/);
    assert.deepEqual(reported, ['threw']);
  });
}

test('when the first state write fails, it is reported and nothing is cleaned', async t => {
  const { folder, made, reported, cleaned } = steps(t, {});
  const file = join(folder, 'a-file');
  writeFileSync(file, '');
  await assert.rejects(applyAndRecord('apply', { ...made, state: file }), /ENOTDIR|EEXIST/);
  assert.deepEqual(reported, ['threw']);
  assert.deepEqual(cleaned, []);
});

// The real command, so that nothing it does before the apply run is left unreported. It cleans
// nothing: its state folder is a file, and a clean starts only once that has been written to.
test('when the first disk measurement of `--apply` fails, the command reports it', t => {
  const folder = testFolder(t, 'cs-test-');
  const state = join(folder, 'a-file');
  const sent = join(folder, 'sent');
  const op = join(folder, 'op');
  const preload = join(folder, 'preload.mjs');
  writeFileSync(state, '');
  writeFileSync(op, '#!/bin/sh\necho stand-in\n');
  chmodSync(op, 0o755);
  writeFileSync(preload, `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    const measure = fs.statfsSync;
    let first = true;
    fs.statfsSync = (...args) => {
      if (!first) return measure(...args);
      first = false;
      throw new Error('forced: the disk cannot be measured');
    };
    syncBuiltinESMExports();
    globalThis.fetch = async (url, init) => {
      fs.appendFileSync(${JSON.stringify(sent)}, init.body);
      return new Response(JSON.stringify({ ingested: 1, failed: 0 }));
    };
  `);
  const run = spawnSync(process.execPath, ['--import', pathToFileURL(preload).href, join(import.meta.dirname, 'clean-server.ts'), '--apply'], {
    encoding: 'utf8', timeout: 60_000,
    env: { ...process.env, PATH: `${folder}${delimiter}${process.env.PATH}`, JULIA_DISK_STATE: state, JULIA_CLEAN_TEST: '1', VERCEL_TARGET_ENV: '' },
  });
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /forced: the disk cannot be measured/);
  assert.doesNotMatch(run.stdout, /Listed for removal/);
  assert.match(existsSync(sent) ? readFileSync(sent, 'utf8') : '', /"action":"clean-server","outcome":"failed","code":"threw".*"test":"yes"/);
});
