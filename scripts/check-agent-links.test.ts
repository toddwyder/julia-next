import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';

const cli = join(import.meta.dirname, 'check-agent-links.ts');

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'agent-links-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  for (const file of ['AGENTS.md', 'CLAUDE.md', 'CODING_STANDARDS.md']) writeFileSync(join(root, file), '# Work\n');
  const write = (file: string, content: string) => {
    mkdirSync(join(root, file, '..'), { recursive: true });
    writeFileSync(join(root, file), content);
  };
  const run = () => spawnSync(process.execPath, [cli, root], { encoding: 'utf8' });
  return { root, write, run };
}

test('agent entry points resolve their actual destinations', () => {
  const result = spawnSync(process.execPath, ['scripts/check-agent-links.ts'], { cwd: join(import.meta.dirname, '..'), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});

test('missing learning directories and removed headings fail with the source line and repair', t => {
  const f = fixture(t);
  f.write('AGENTS.md', '# Work\nLearning tests under framework/.\n');
  f.write('CLAUDE.md', '[Build](AGENTS.md#building-and-reviewing)\n');
  let result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /AGENTS\.md:2: framework\/ does not exist; fix the reference/);
  assert.match(result.stderr, /CLAUDE\.md:1: AGENTS\.md#building-and-reviewing has no matching heading/);
  mkdirSync(join(f.root, 'framework'));
  f.write('CLAUDE.md', '[Build](AGENTS.md#work)\n');
  result = f.run();
  assert.equal(result.status, 0, result.stderr);
});

test('relative links, duplicate headings and source paths are checked without treating external URLs or templates as local files', t => {
  const f = fixture(t);
  mkdirSync(join(f.root, 'docs'));
  f.write('docs/guide.md', '# A guide\n# A guide\n');
  f.write('AGENTS.md', '[Guide](docs/guide.md#a-guide-1)\nhttps://example.com/missing/\n`node_modules/next/dist/docs/`\n`docs/agents/<card>/`\n');
  assert.equal(f.run().status, 0);
  f.write('CODING_STANDARDS.md', 'Run `scripts/missing.mjs`.\n');
  assert.equal(f.run().status, 1);
  f.write('CODING_STANDARDS.md', '[Missing](docs/missing.md)\n');
  assert.equal(f.run().status, 1);
  rmSync(join(f.root, 'CLAUDE.md'));
  assert.match(f.run().stderr, /CLAUDE\.md:1: missing entry point/);
});

test('root file references and source files beyond JavaScript must exist', t => {
  const f = fixture(t);
  f.write('AGENTS.md', 'Domain words: [GLOSSARY.md](GLOSSARY.md).\nRun scripts/windows.ps1.\n');
  let result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /AGENTS\.md:1: GLOSSARY\.md does not exist/);
  assert.match(result.stderr, /AGENTS\.md:2: scripts\/windows\.ps1 does not exist/);
  mkdirSync(join(f.root, 'scripts'));
  f.write('GLOSSARY.md', '# Domain\n');
  f.write('scripts/windows.ps1', '');
  result = f.run();
  assert.equal(result.status, 0, result.stderr);
});

test('skill instructions cannot point agents at missing files regardless of phrasing', t => {
  const f = fixture(t);
  f.write('.agents/skills/recovery/SKILL.md', 'Review guidance is in `.agents/skills/code-review/SKILL.md`.\n');
  f.write('.claude/skills/review/SKILL.md', 'Use `.claude/skills/missing/SKILL.md` and [the local guide](./references/missing.md).\n');
  const result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /\.agents\/skills\/recovery\/SKILL\.md:1: \.agents\/skills\/code-review\/SKILL\.md does not exist/);
  assert.match(result.stderr, /\.claude\/skills\/review\/SKILL\.md:1: \.claude\/skills\/missing\/SKILL\.md does not exist/);
  assert.match(result.stderr, /\.claude\/skills\/review\/SKILL\.md:1: \.\/references\/missing\.md does not exist/);
});

test('a skill may point at a repository-root script or its own script', t => {
  const f = fixture(t);
  mkdirSync(join(f.root, 'scripts'), { recursive: true });
  mkdirSync(join(f.root, '.claude/skills/review/scripts'), { recursive: true });
  f.write('scripts/check.mjs', '');
  f.write('.claude/skills/review/scripts/local.mjs', '');
  f.write('.claude/skills/review/SKILL.md', 'Run `node scripts/check.mjs` or `node scripts/local.mjs`.\n');
  assert.equal(f.run().status, 0);
  f.write('.claude/skills/review/SKILL.md', 'Run `node scripts/missing.mjs`.\n');
  assert.match(f.run().stderr, /does not exist; fix the reference or restore \.claude\/skills\/review\/scripts\/missing\.mjs or scripts\/missing\.mjs/);
});

test('skill and feature backticked paths must exist from the skill folder or repository root', t => {
  const f = fixture(t);
  f.write('.agents/skills/sample/SKILL.md', 'The app lives in `app/` and installs with `package-lock.json`.\n');
  f.write('.agents/skills/sample/features/guide.md', 'See `tests/a.e2e.ts`, `missing/`, `../tests/` and `docs/root.md`.\n');
  let result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /\.agents\/skills\/sample\/SKILL\.md:1: app\/ does not exist/);
  assert.match(result.stderr, /\.agents\/skills\/sample\/SKILL\.md:1: package-lock\.json does not exist/);
  assert.match(result.stderr, /\.agents\/skills\/sample\/features\/guide\.md:1: tests\/a\.e2e\.ts does not exist/);
  assert.match(result.stderr, /\.agents\/skills\/sample\/features\/guide\.md:1: missing\/ does not exist/);
  assert.match(result.stderr, /\.agents\/skills\/sample\/features\/guide\.md:1: \.\.\/tests\/ does not exist/);
  assert.match(result.stderr, /\.agents\/skills\/sample\/features\/guide\.md:1: docs\/root\.md does not exist/);
  mkdirSync(join(f.root, 'app'), { recursive: true });
  mkdirSync(join(f.root, '.agents/skills/sample/tests'), { recursive: true });
  mkdirSync(join(f.root, '.agents/skills/sample/features/missing'), { recursive: true });
  mkdirSync(join(f.root, 'docs'), { recursive: true });
  f.write('.agents/skills/sample/tests/a.e2e.ts', '');
  f.write('docs/root.md', '');
  f.write('package-lock.json', '');
  result = f.run();
  assert.equal(result.status, 0, result.stderr);
});

test('npm commands are wrong and pnpm commands must name a package.json script or a pnpm command', t => {
  const f = fixture(t);
  f.write('package.json', JSON.stringify({ scripts: { 'test:e2e': 'e2e', build: 'next build' } }));
  f.write('.agents/skills/sample/SKILL.md', 'Run `npm run test:e2e` or `npm ci` or `npm install`.\n');
  let result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /SKILL\.md:1: npm run test:e2e uses npm; this repository installs and runs scripts with pnpm/);
  assert.match(result.stderr, /SKILL\.md:1: npm ci uses npm/);
  assert.match(result.stderr, /SKILL\.md:1: npm install uses npm/);
  f.write('.agents/skills/sample/SKILL.md', 'Run `pnpm run build`, `pnpm test:e2e` and `pnpm install --frozen-lockfile`.\n');
  result = f.run();
  assert.equal(result.status, 0, result.stderr);
  f.write('.agents/skills/sample/SKILL.md', 'Run `pnpm run missing`.\n');
  result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /SKILL\.md:1: pnpm run missing names script `missing`, which is not in package\.json/);
  f.write('.agents/skills/sample/SKILL.md', 'Run `pnpm missing`.\n');
  result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /SKILL\.md:1: pnpm missing names script `missing`, which is not in package\.json/);
});

test('commands inside code fences are checked while paths inside fences stay unchecked', t => {
  const f = fixture(t);
  f.write('package.json', JSON.stringify({ scripts: { build: 'next build' } }));
  f.write('.agents/skills/sample/SKILL.md', '```bash\npnpm install --frozen-lockfile\nnpm run build\nmissing/folder/\n```\n');
  let result = f.run();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /SKILL\.md:3: npm run build uses npm/);
  assert.doesNotMatch(result.stderr, /missing\/folder/);
  f.write('.agents/skills/sample/SKILL.md', '```bash\npnpm install --frozen-lockfile\nmissing/folder/\n```\n');
  result = f.run();
  assert.equal(result.status, 0, result.stderr);
});

test('placeholders and git-ignored paths need not exist', t => {
  const f = fixture(t);
  f.write('.gitignore', '.e2e/\n');
  spawnSync('git', ['init', '-q'], { cwd: f.root });
  f.write('.agents/skills/sample/SKILL.md', 'Output goes in `.e2e/`, `<run>/` and `scripts/out/<id>.json`.\n');
  const result = f.run();
  assert.equal(result.status, 0, result.stderr);
});
