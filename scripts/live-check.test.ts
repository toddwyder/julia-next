// What `pnpm live-check` sends, changes and deletes. Nothing here touches a network: the
// run against the real services is the check itself.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  addLiveTestGate, AI_KEY, blockers, deploymentRequest, envRequest, GATE_KEY, JOB_KEY, parseArgs,
  planCleanup, redact, TEMP_BRANCH, worktreeOfTempBranch, writeReport, type Observed, type RunReport,
} from './live-check-plan.ts';

const root = join(import.meta.dirname, '..');
const clean: Observed = { envs: [], deployments: [], remoteBranch: false, localBranch: false, worktree: null };

test('both env vars are encrypted, preview only, and for the temporary branch only', () => {
  for (const key of [AI_KEY, GATE_KEY, JOB_KEY] as const) {
    assert.deepEqual(envRequest(key, 'v'), { key, value: 'v', type: 'encrypted', target: ['preview'], gitBranch: TEMP_BRANCH });
  }
});

test('the deployment builds the temporary branch and names no target, so it is a preview', () => {
  const body = deploymentRequest('abc');
  assert.ok(!('target' in body));
  assert.deepEqual(body.gitSource, { type: 'github', repoId: 1372032836, ref: TEMP_BRANCH, sha: 'abc' });
});

test('the header gate still applies to the handler as it is today', () => {
  const handler = ['ts', 'js'].map(kind => join(root, `lib/recipe-reading/handle-request.${kind}`)).find(existsSync)!;
  const gated = addLiveTestGate(readFileSync(handler, 'utf8'));
  assert.match(gated, /if \(preview && !demo && !liveTest\) return answer\(403,/);
  assert.match(gated, /env\.JULIA_AI_LIVE_TEST && request\.headers\.get\('x-live-test'\) === env\.JULIA_AI_LIVE_TEST/);
  assert.throws(() => addLiveTestGate(gated), /has changed/);
});

test('cleanup deletes our preview env vars, the branch previews, then the branches', () => {
  const { actions, refusals } = planCleanup({
    envs: [
      { id: '1', key: AI_KEY, target: ['production'] },
      { id: '2', key: AI_KEY, target: ['preview'], gitBranch: TEMP_BRANCH },
      { id: '3', key: GATE_KEY, target: 'preview', gitBranch: TEMP_BRANCH },
      { id: '5', key: AI_KEY, target: ['preview'] },
      { id: '6', key: GATE_KEY, target: ['preview'], gitBranch: 'preview/other' },
      { id: '4', key: 'AXIOM_TOKEN', target: ['preview'] },
    ],
    deployments: [
      { uid: 'ours', target: null, meta: { githubCommitRef: TEMP_BRANCH } },
      { uid: 'live', target: 'production', meta: { githubCommitRef: TEMP_BRANCH } },
      { uid: 'other', target: null, meta: { githubCommitRef: 'main' } },
    ],
    remoteBranch: true,
    localBranch: true,
    worktree: '/w',
  });
  assert.deepEqual(refusals, []);
  assert.deepEqual(actions, [
    { kind: 'delete-env', id: '2', key: AI_KEY },
    { kind: 'delete-env', id: '3', key: GATE_KEY },
    { kind: 'delete-deployment', id: 'ours' },
    { kind: 'delete-remote-branch' },
    { kind: 'remove-worktree', path: '/w' },
    { kind: 'delete-local-branch' },
  ]);
});

test('a preview env var not scoped to the temporary branch is neither deleted nor in the way', () => {
  for (const gitBranch of [undefined, null, 'preview/other']) {
    const observed = { ...clean, envs: [{ id: '1', key: AI_KEY, target: ['preview'], gitBranch }] };
    assert.deepEqual(planCleanup(observed), { actions: [], refusals: [] });
    assert.deepEqual(blockers(observed), []);
  }
});

test('the report is written into a folder that did not exist, and a failed write is said, not thrown', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'live-check-report-'));
  const report: RunReport = { journeys: [], failure: null, cleanup: [], production: 'quiet' };
  try {
    const path = join(folder, 'new', 'report.json');
    assert.equal(await writeReport(path, report), null);
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), report);
    // A file where a folder has to be.
    assert.match((await writeReport(join(path, 'report.json'), report))!, /^The report could not be written: /);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('a key that also serves production is refused, never deleted', () => {
  const observed = { ...clean, envs: [{ id: '1', key: AI_KEY, target: ['production', 'preview'] }] };
  assert.deepEqual(planCleanup(observed).actions, []);
  assert.match(planCleanup(observed).refusals[0], /production and preview/);
  assert.equal(blockers(observed).length, 1);
});

test('a run is refused over a leftover env var or branch, not over a leftover deployment alone', () => {
  assert.deepEqual(blockers(clean), []);
  assert.deepEqual(blockers({ ...clean, deployments: [{ uid: 'd', meta: { githubCommitRef: TEMP_BRANCH } }] }), []);
  assert.equal(blockers({ ...clean, remoteBranch: true }).length, 1);
  assert.equal(blockers({ ...clean, localBranch: true }).length, 1);
  assert.equal(blockers({ ...clean, envs: [{ id: '1', key: GATE_KEY, target: ['preview'], gitBranch: TEMP_BRANCH }] }).length, 1);
});

test('finds the worktree that holds the temporary branch', () => {
  const list = `worktree /repo\nHEAD a\nbranch refs/heads/main\n\nworktree /tmp/w\nHEAD b\nbranch refs/heads/${TEMP_BRANCH}\n`;
  assert.equal(worktreeOfTempBranch(list), '/tmp/w');
  assert.equal(worktreeOfTempBranch('worktree /repo\nHEAD a\nbranch refs/heads/main\n'), null);
});

test('arguments: links, an optional base, or cleanup alone', () => {
  assert.deepEqual(parseArgs(['--cleanup']), { cleanup: true });
  assert.deepEqual(parseArgs(['https://a.test/1', 'https://a.test/2']), { cleanup: false, links: ['https://a.test/1', 'https://a.test/2'], button: [], from: 'origin/main' });
  assert.deepEqual(parseArgs(['--from', 'HEAD', 'https://a.test/1']), { cleanup: false, links: ['https://a.test/1'], button: [], from: 'HEAD' });
  for (const args of [[], ['--from', 'HEAD'], ['not-a-link'], ['--cleanup', 'https://a.test/1']]) assert.throws(() => parseArgs(args), /usage/);
});

test('secrets are taken out of anything printed', () => {
  assert.equal(redact('key abc, abc', ['abc', '']), 'key [secret], [secret]');
});

test('--check takes the checker’s own steps to the live site, and nothing beside them', () => {
  const command = parseArgs(['--card', 'jul-7', '--check', '/tmp/julia-check/steps.ts']);
  assert.ok(!command.cleanup);
  assert.deepEqual([command.live, command.steps], ['check', '/tmp/julia-check/steps.ts']);
  for (const args of [['--card', 'JUL-7', '--check'], ['--check', 's.ts'], ['--card', 'JUL-7', '--check', 's.ts', '--after'], ['--card', 'JUL-7', '--check', 's.ts', '--from', 'HEAD']]) {
    assert.throws(() => parseArgs(args), /usage/);
  }
});
