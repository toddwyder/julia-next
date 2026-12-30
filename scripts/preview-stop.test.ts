import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { install } from './install-preview-stop.ts';
import { keptKey } from './observe-read.ts';
import { previewStop, type Sources } from './preview-stop.ts';

type Answer = Awaited<ReturnType<Sources['count']>>;

async function asked(answer: Answer, env = { NODE_ENV: 'test' } as NodeJS.ProcessEnv) {
  const told: string[] = [];
  let counted = 0;
  const refusal = await previewStop('a push to refs/heads/preview/x', {
    env,
    count: async () => { counted += 1; return answer; },
    report: async (why, marked) => { told.push(`${why} ${marked ? 'test' : 'real'}`); },
  });
  return { refusal, told, counted };
}

test('below 70 a preview starts and nothing is reported', async () => {
  assert.deepEqual(await asked({ line: '69 of 100', code: 0 }), { refusal: null, told: [], counted: 1 });
});

test('from 70 on it is refused and reported', async () => {
  for (const code of [3, 4] as const) {
    const { refusal, told } = await asked({ line: `${code === 3 ? 70 : 92} of 100`, code });
    assert.match(refusal!, /^Refused: a push to refs\/heads\/preview\/x, because \d\d of 100\n/);
    assert.deepEqual(told, ['over-limit real']);
  }
});

test('a count that cannot be read, or only in part, refuses and says why', async () => {
  for (const answer of [{ line: 'Could not read Vercel: 403', code: 2 }, { line: 'GitHub could not be read (down)', code: 0, partial: true }] as Answer[]) {
    const { refusal, told } = await asked(answer);
    assert.ok(refusal!.includes(`could not be read in full. ${answer.line}`));
    assert.deepEqual(told, ['unread real']);
  }
});

test('a forced count refuses without reading Vercel, and can never allow', async () => {
  const forced = await asked({ line: '', code: 0 }, { NODE_ENV: 'test', JULIA_PREVIEW_STOP_FORCE_COUNT: '70' });
  assert.match(forced.refusal!, /a forced count of 70/);
  assert.deepEqual([forced.told, forced.counted], [['over-limit test'], 0]);
  assert.match((await asked({ line: '92 of 100', code: 4 }, { NODE_ENV: 'test', JULIA_PREVIEW_STOP_FORCE_COUNT: '1' })).refusal!, /92 of 100/);
});

test('the pre-push hook asks about preview branches only', t => {
  const root = mkdtempSync(join(tmpdir(), 'julia-preview-stop-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const hooks = join(root, 'hooks');
  const remote = join(root, 'toddwyder/julia-next.git');
  const work = join(root, 'work');
  const log = join(root, 'asked');
  mkdirSync(hooks);
  // Stands for the script: it notes what it was asked and refuses.
  const refuses = join(root, 'refuses');
  writeFileSync(refuses, `require('node:fs').appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(' ') + '\\n'); process.exit(1);\n`);
  install(hooks, refuses, process.execPath);
  execFileSync('git', ['init', '--quiet', '--bare', remote]);
  execFileSync('git', ['init', '--quiet', '--initial-branch=main', work]);
  const git = (...args: string[]) => spawnSync('git', ['-c', `core.hooksPath=${hooks}`, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: work, encoding: 'utf8' });
  git('commit', '--quiet', '--allow-empty', '--message', 'one');
  const push = (ref: string) => git('push', '--quiet', remote, ref).status;

  assert.equal(push('HEAD:refs/heads/main'), 0);
  assert.equal(push('HEAD:refs/heads/t3/previews'), 0);
  assert.notEqual(push('HEAD:refs/heads/preview/x'), 0);
  assert.notEqual(push('HEAD:refs/heads/temp-live-check'), 0);
  assert.equal(readFileSync(log, 'utf8'), 'a push to refs/heads/preview/x\na push to refs/heads/temp-live-check\n');
  // Deleting starts no deployment.
  execFileSync('git', ['-C', remote, 'update-ref', 'refs/heads/preview/old', 'refs/heads/main']);
  assert.equal(push(':refs/heads/preview/old'), 0);
});

test('another pre-push hook is left as it is', t => {
  const root = mkdtempSync(join(tmpdir(), 'julia-preview-stop-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'pre-push'), '#!/bin/sh\n');
  chmodSync(join(root, 'pre-push'), 0o755);
  assert.throws(() => install(root, '/nowhere'), /another hook/);
  assert.equal(readFileSync(join(root, 'pre-push'), 'utf8'), '#!/bin/sh\n');
});

test('a key in the keys file costs no 1Password read; a missing or broken file falls back, and broken is reported', async () => {
  const read: string[] = [];
  const told: string[] = [];
  const sources = (keys: () => Promise<string>) => ({
    keys,
    onePassword: async (item: string, field: string) => { read.push(`${item} ${field}`); return 'from-1password'; },
    broken: async () => { told.push('broken'); },
  });
  assert.equal(await keptKey('Julia Sentry', 'SENTRY_AUTH_TOKEN', sources(async () => '{"SENTRY_AUTH_TOKEN":"kept"}')), 'kept');
  assert.deepEqual(read, []);
  const missing = () => Promise.reject(Object.assign(new Error('none'), { code: 'ENOENT' }));
  assert.equal(await keptKey('Julia Sentry', 'SENTRY_AUTH_TOKEN', sources(missing)), 'from-1password');
  assert.deepEqual(told, []);
  assert.equal(await keptKey('Julia Axiom', 'AXIOM_TOKEN', sources(async () => 'not json')), 'from-1password');
  assert.deepEqual(told, ['broken']);
});
