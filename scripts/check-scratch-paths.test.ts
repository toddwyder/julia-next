import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { scratchProblems } from './check-scratch-paths.ts';

const root = join(import.meta.dirname, '..');
/** What an agent runs or reads to act. Tests make their own folders, and the check names bad ones. */
const agentFiles = () => execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'scripts', 'browser-tests', 'lib', 'app', '.agents', 'AGENTS.md'], { cwd: root, encoding: 'utf8' })
  .split('\0')
  .filter(file => /\.(ts|tsx|mjs|js|sh|py|md)$/.test(file) && !/\.(test|e2e)\.|\/tests\/|check-scratch-paths/.test(file));

test('no script or skill writes scratch where clean-server does not look', () => {
  assert.deepEqual(agentFiles().flatMap(file => scratchProblems(file, readFileSync(join(root, file), 'utf8'))), []);
});

test('scratch anywhere else is named', () => {
  const bad = [
    "mkdtempSync(join(tmpdir(), 'vendor-fonts-'))",
    'const work = tmpdir();',
    "writeFileSync('/tmp/review-notes.md', text)",
    "join('/tmp', 'proof')",
    'dir=$(mktemp -d)',
    "join(homedir(), '.local', 'state', 'ai-read-test')",
    'Save it in ~/.local/state/my-notes/x.',
  ];
  for (const line of bad) assert.equal(scratchProblems('f', line).length, 1, line);
});

test('scratch clean-server removes is let through', () => {
  const good = [
    "mkdtempSync(join(tmpdir(), 'julia-fonts-'))",
    'mkdtempSync(join(current || tmpdir(), PREFIX))',
    'mktemp -d /tmp/julia-pr12-review.XXXXXX',
    "join(homedir(), '.local', 'state', 'julia-scratch')",
    'sessions: `/tmp/claude-${uid}`,',
    "tmp: '/tmp',",
  ];
  for (const line of good) assert.deepEqual(scratchProblems('f', line), [], line);
});
