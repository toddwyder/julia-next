import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test('terminateProcessGroup escalates to SIGKILL when a child ignores SIGTERM', async () => {
  const { terminateProcessGroup } = await import('./process-group.mjs');
  const child = spawn(
    process.execPath,
    ['-e', 'process.on("SIGTERM", () => {}); setInterval(() => {}, 1000);'],
    { detached: process.platform !== 'win32', stdio: 'ignore' }
  );
  await delay(200);
  assert.equal(pidAlive(child.pid), true);
  await terminateProcessGroup(child.pid, { graceMs: 250 });
  await delay(100);
  assert.equal(pidAlive(child.pid), false, 'child ignoring SIGTERM should be killed by SIGKILL escalation');
});
