import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkLockfiles } from './check-lockfiles.mjs';

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const CHECK_SCRIPT = join(REPO_ROOT, 'scripts/check-lockfiles.mjs');

function fixture(t, name) {
  const root = mkdtempSync(join(tmpdir(), `lockfiles-${name}-`));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return {
    root,
    write(relative, content) {
      mkdirSync(join(root, relative, '..'), { recursive: true });
      writeFileSync(join(root, relative), content);
    },
    cli: (...args) => spawnSync(process.execPath, [CHECK_SCRIPT, root, ...args], { encoding: 'utf8' }),
  };
}

test('the repository installs every owner with pnpm', () => {
  assert.deepEqual(checkLockfiles(REPO_ROOT), []);
});

test('an owner with pnpm-lock.yaml and no npm lockfile passes', t => {
  const f = fixture(t, 'clean');
  f.write('package.json', '{}\n');
  f.write('pnpm-lock.yaml', "lockfileVersion: '9.0'\n");
  assert.deepEqual(checkLockfiles(f.root), []);
  assert.equal(f.cli().status, 0);
});

test('a planted package-lock.json fails the check and the CLI names it', t => {
  const f = fixture(t, 'npm');
  f.write('package.json', '{}\n');
  f.write('pnpm-lock.yaml', "lockfileVersion: '9.0'\n");
  f.write('ops/tool/package.json', '{}\n');
  f.write('ops/tool/pnpm-lock.yaml', "lockfileVersion: '9.0'\n");
  f.write('ops/tool/package-lock.json', '{}\n');
  const findings = checkLockfiles(f.root);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].path, 'ops/tool/package-lock.json');
  assert.ok(findings[0].message.includes('installs with pnpm'), findings[0].message);
  const result = f.cli();
  assert.equal(result.status, 1);
  assert.ok(result.stderr.includes('ops/tool/package-lock.json'), result.stderr);
});

test('a planted yarn.lock fails the check', t => {
  const f = fixture(t, 'yarn');
  f.write('package.json', '{}\n');
  f.write('pnpm-lock.yaml', "lockfileVersion: '9.0'\n");
  f.write('yarn.lock', '');
  const findings = checkLockfiles(f.root);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].path, 'yarn.lock');
  assert.equal(f.cli().status, 1);
});

test('an owner whose package.json has no pnpm-lock.yaml beside it fails the check', t => {
  const f = fixture(t, 'unlocked');
  f.write('package.json', '{}\n');
  f.write('pnpm-lock.yaml', "lockfileVersion: '9.0'\n");
  f.write('ops/tool/package.json', '{}\n');
  const findings = checkLockfiles(f.root);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].path, 'ops/tool/package.json');
  assert.ok(findings[0].message.includes('no pnpm-lock.yaml'), findings[0].message);
  assert.equal(f.cli().status, 1);
});

test('installed dependencies are not read', t => {
  const f = fixture(t, 'installed');
  f.write('package.json', '{}\n');
  f.write('pnpm-lock.yaml', "lockfileVersion: '9.0'\n");
  f.write('node_modules/some-package/package-lock.json', '{}\n');
  assert.deepEqual(checkLockfiles(f.root), []);
});
