// The smoke run must never end quietly: each way of failing has its exit code and its line.
// The journey itself is driven for real by `pnpm smoke`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { runSteps, type Step } from './smoke.ts';

const passes = (name: string): Step => ({ name, run: async () => 'seen' });
const breaks = (name: string): Step => ({ name, run: async () => { throw new Error('it broke\nat somewhere'); } });

async function run(prepare: Step[], proving: Step[]) {
  const said: string[] = [];
  return { exit: await runSteps(prepare, proving, line => said.push(line)), text: said.join('\n') };
}

test('a failed step on the live site ends 1, names the step and runs nothing after it', async () => {
  const result = await run([passes('sign in')], [passes('home'), breaks('keep'), passes('cook')]);
  assert.equal(result.exit, 1);
  assert.match(result.text, /FAIL {2}keep: it broke\nSMOKE FAILED at "keep"/);
  assert.doesNotMatch(result.text, /cook|somewhere|PASSED/);
});

test('a run that could not start ends 2 and says it is not a pass', async () => {
  const result = await run([breaks('sign in')], [passes('home')]);
  assert.equal(result.exit, 2);
  assert.match(result.text, /COULD NOT RUN at "sign in". This is not a pass/);
});

test('only a run of every step says passed', async () => {
  assert.deepEqual((await run([passes('a')], [passes('b')])), { exit: 0, text: 'ok    a: seen\nok    b: seen\nSMOKE PASSED' });
});

const command = (args: string[], env: Record<string, string>) => spawnSync(process.execPath, [fileURLToPath(new URL('./smoke.ts', import.meta.url)), ...args], {
  encoding: 'utf8', env: { PATH: '/nonexistent', HOME: '/nonexistent', JULIA_SMOKE_REPORTS: `/tmp/julia-smoke-test-${process.pid}`, ...env } as unknown as NodeJS.ProcessEnv,
});

test('with no address, or no password, the command ends 2', () => {
  const none = command([], {});
  assert.equal(none.status, 2, none.stderr);
  assert.match(none.stdout, /SMOKE COULD NOT RUN/);
});
