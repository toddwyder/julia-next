import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { checkEmulatorPorts } from './check-emulator-ports.ts';

const root = join(import.meta.dirname, '..');

test('no fixed emulator port is written into app or test code', () => {
  assert.deepEqual(checkEmulatorPorts(root), []);
});

test('a planted port is caught in every part of the test path, and a longer number is not', t => {
  const planted = mkdtempSync(join(tmpdir(), 'emulator-ports-'));
  t.after(() => rmSync(planted, { recursive: true, force: true }));
  execFileSync('git', ['init', '-q'], { cwd: planted });
  copyFileSync(join(root, 'firebase.json'), join(planted, 'firebase.json'));
  const write = (path: string, content: string) => {
    mkdirSync(join(planted, path, '..'), { recursive: true });
    writeFileSync(join(planted, path), content);
  };
  write('lib/a.ts', "connect('127.0.0.1', 8080);\n");
  write('scripts/b.mjs', "const host = '127.0.0.1:9099';\n");
  write('.agents/skills/verify-julia/tests/c.e2e.ts', '\nif (/:(4400)/.test(url)) {}\n');
  write('lib/fine.ts', 'const bytes = 180801; const ms = 8080.5;\n');
  assert.deepEqual(checkEmulatorPorts(planted).map(found => found.split(': ')[0]).sort(), [
    '.agents/skills/verify-julia/tests/c.e2e.ts:2', 'lib/a.ts:1', 'scripts/b.mjs:1',
  ]);
});
