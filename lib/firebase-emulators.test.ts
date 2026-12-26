import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import test from 'node:test';

import { pickStack, reapOrphans, runProcesses, startEmulators, type Stack } from './firebase-emulators.ts';

async function listening(port: number) {
  try {
    await fetch(`http://127.0.0.1:${port}/`);
    return true;
  } catch {
    return false;
  }
}

const open = async ({ ports }: Stack) => (await Promise.all(Object.values(ports).map(listening))).filter(Boolean).length;

/** Stops listening, and leaves no process, within a few seconds. */
async function assertGone(stack: Stack) {
  for (let i = 0; i < 100 && (runProcesses(stack.run).length || await open(stack)); i++) await new Promise(r => setTimeout(r, 100));
  assert.deepEqual(runProcesses(stack.run), []);
  assert.equal(await open(stack), 0);
}

const accounts = ({ projectId, ports }: Stack) => `http://127.0.0.1:${ports.auth}/identitytoolkit.googleapis.com/v1/projects/${projectId}/accounts`;

test('two runs at once have their own ports and data, and stopping one leaves the other', async t => {
  const [one, two] = await Promise.all([startEmulators(), startEmulators()]);
  t.after(() => Promise.all([one.stop(), two.stop()]));
  assert.equal(new Set([...Object.values(one.stack.ports), ...Object.values(two.stack.ports)]).size, 10);
  const made = await fetch(accounts(one.stack), { method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: '{"email":"a@household.test"}' });
  assert.equal(made.status, 200);
  const count = async (stack: Stack) => {
    const response = await fetch(`${accounts(stack)}:query`, { method: 'POST', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: '{}' });
    return Number((await response.json()).recordsCount);
  };
  assert.deepEqual([await count(one.stack), await count(two.stack)], [1, 0]);

  await one.stop();
  await assertGone(one.stack);
  assert.ok(await listening(two.stack.ports.firestore));
  await two.stop();
  await assertGone(two.stack);
});

test('emulators whose owner was killed are reaped, and a live run is left alone', async t => {
  const live = await startEmulators();
  t.after(() => live.stop());
  const stack = await pickStack();
  const owner = spawn(process.execPath, [join(import.meta.dirname, 'firebase-emulators.ts')], {
    env: { ...process.env, JULIA_EMULATOR_STACK: JSON.stringify(stack) }, stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => { owner.kill('SIGKILL'); reapOrphans(); });
  await new Promise<void>((resolve, reject) => {
    owner.stdout.on('data', chunk => { if (String(chunk).includes('ready')) resolve(); });
    owner.once('exit', code => reject(new Error(`the owner exited ${code}`)));
  });
  assert.ok(!reapOrphans().includes(stack.run));
  const dead = new Promise(resolve => owner.once('exit', resolve));
  owner.kill('SIGKILL');
  await dead;
  assert.ok(runProcesses(stack.run).length, 'the emulators should outlive their killed owner');
  assert.ok(reapOrphans().includes(stack.run));
  await assertGone(stack);
  assert.ok(runProcesses(live.stack.run).length);
  assert.ok(await listening(live.stack.ports.firestore));
});

for (const [ending, script] of [
  ['is sent SIGINT', 'process.kill(process.pid, "SIGINT"); setInterval(() => {}, 1000);'],
  ['is sent SIGTERM', 'process.kill(process.pid, "SIGTERM"); setInterval(() => {}, 1000);'],
  ['crashes', 'throw new Error("crash");'],
]) {
  test(`a run whose owner ${ending} leaves nothing behind`, async () => {
    const stack = await pickStack();
    const source = `import { startEmulators } from ${JSON.stringify(join(import.meta.dirname, 'firebase-emulators.ts'))};
      await startEmulators({ stack: ${JSON.stringify(stack)} });
      ${script}`;
    const owner = spawn(process.execPath, ['--input-type=module', '--eval', source], { stdio: 'ignore' });
    const code = await new Promise(resolve => owner.once('exit', resolve));
    assert.notEqual(code, 0);
    await assertGone(stack);
  });
}
