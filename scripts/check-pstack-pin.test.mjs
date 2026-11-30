import assert from 'node:assert/strict';
import test from 'node:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { LEFT_OUT, MIRROR, checkPstackPin, readPin } from './check-pstack-pin.mjs';

const commit = 'fad8d01588a1b1ae803f87c8a1e0de79e28cffec';

function workspace(body) {
  const root = mkdtempSync(join(tmpdir(), 'pstack-pin-test-'));
  try { return body(root); } finally { rmSync(root, { recursive: true, force: true }); }
}

function writeTree(root, files) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

const RELEASE = {
  'skills/how/SKILL.md': 'how\n',
  'skills/poteto-mode/SKILL.md': 'poteto mode\n',
  'automations/benny/skills/setup-benny/SKILL.md': 'benny\n',
  'agents/poteto-agent.md': 'poteto agent\n',
  'agents/comment-sicko.md': 'comment sicko\n',
  'docs/guide/01-setup.md': 'setup\n',
  'README.md': 'readme\n',
  'LICENSE': 'license\n',
  '.cursor-plugin/plugin.json': '{"version": "0.15.46"}\n',
  'plugin.json': '{"name": "pstack"}\n',
  '.git/HEAD': 'ref: refs/heads/main\n',
  '.gitignore': 'node_modules\n',
  'MIRROR.md': 'mirror instructions\n',
  'SYNC-LOG.md': 'sync log\n',
  'assets/logo.png': 'logo bytes\n',
  'mirror-assets/header.svg': '<svg/>\n',
  'automations/benny/README.md': 'benny readme\n',
  'automations/benny/FOR_AGENTS.md': 'benny agent notes\n',
  'automations/benny/templates/repro.md': 'repro template\n',
};

const INSTALL = {
  '.agents/skills/PSTACK-SOURCE.md': `# pstack source\n\nMirror: ${MIRROR}\nCommit: ${commit}\n`,
  '.agents/skills/PSTACK-LICENSE.txt': 'license\n',
  '.agents/skills/how/SKILL.md': 'how\n',
  '.agents/skills/poteto-mode/SKILL.md': 'poteto mode\n',
  '.agents/skills/setup-benny/SKILL.md': 'benny\n',
  '.agents/skills/verify-julia/SKILL.md': 'julia verification\n',
  '.agents/agents/poteto-agent.md': 'poteto agent\n',
  '.agents/agents/comment-sicko.md': 'comment sicko\n',
  '.agents/docs/guide/01-setup.md': 'setup\n',
  '.agents/README.md': 'readme\n',
};

for (const helper of ['poteto-agent.md', 'comment-sicko.md']) {
  const text = readFileSync(join(import.meta.dirname, '..', '.agents/agents', helper), 'utf8');
  RELEASE[`agents/${helper}`] = text;
  INSTALL[`.agents/agents/${helper}`] = text;
}

function fixture(root) {
  writeTree(join(root, 'release'), RELEASE);
  writeTree(join(root, 'install'), INSTALL);
  return { release: join(root, 'release'), install: join(root, 'install') };
}

function copyRelease(release) {
  return (_pin, checkout) => {
    for (const entry of readdirSync(release)) cpSync(join(release, entry), join(checkout, entry), { recursive: true });
  };
}

function problemsFor({ release, install }) {
  return checkPstackPin(install, { fetchMirror: copyRelease(release) }).problems;
}

test('readPin needs the mirror and a full commit', () => {
  workspace(root => {
    writeTree(root, { '.agents/skills/PSTACK-SOURCE.md': `Mirror: ${MIRROR}\nCommit: ${commit}\n` });
    assert.deepEqual(readPin(root), { mirror: MIRROR, commit });
    writeTree(root, { '.agents/skills/PSTACK-SOURCE.md': `Mirror: ${MIRROR}\nCommit: fad8d01\n` });
    assert.throws(() => readPin(root), /40-character commit/);
    writeTree(root, { '.agents/skills/PSTACK-SOURCE.md': `Mirror: https://example.invalid/x\nCommit: ${commit}\n` });
    assert.throws(() => readPin(root), /must name/);
  });
});

test('a clean fixture install that merges both skill roots and keeps Julia skills reports nothing', () => {
  workspace(root => {
    assert.deepEqual(problemsFor(fixture(root)), []);
  });
});

test('deleting an installed helper prompt fails as a missing pstack file', () => {
  workspace(root => {
    const paths = fixture(root);
    rmSync(join(paths.install, '.agents/agents/poteto-agent.md'));
    const problems = problemsFor(paths);
    assert.ok(
      problems.some(problem => problem.includes('missing pstack file .agents/agents/poteto-agent.md')),
      problems.join('\n'),
    );
  });
});

test('changing one byte of an installed helper prompt fails as a changed pstack file', () => {
  workspace(root => {
    const paths = fixture(root);
    const helper = join(paths.install, '.agents/agents/poteto-agent.md');
    const bytes = readFileSync(helper);
    bytes[0] ^= 0x20;
    writeFileSync(helper, bytes);
    assert.equal(readFileSync(helper).length, readFileSync(join(paths.release, 'agents/poteto-agent.md')).length);
    const problems = problemsFor(paths);
    assert.ok(
      problems.some(problem => problem.includes('changed pstack file .agents/agents/poteto-agent.md')),
      problems.join('\n'),
    );
  });
});

test('an unlisted release file inside node_modules fails by name', () => {
  workspace(root => {
    const paths = fixture(root);
    writeTree(paths.release, { 'node_modules/hidden/part.js': 'part\n' });
    const problems = problemsFor(paths);
    assert.ok(
      problems.some(problem => problem.includes('release path not installed and not listed as left out: node_modules/hidden/part.js')),
      problems.join('\n'),
    );
  });
});

test('an unexpected installed file inside node_modules fails by name', () => {
  workspace(root => {
    const paths = fixture(root);
    writeTree(paths.install, { '.agents/skills/how/node_modules/dep/index.js': 'dep\n' });
    const problems = problemsFor(paths);
    assert.ok(
      problems.some(problem => problem.includes('unexpected pstack file .agents/skills/how/node_modules/dep/index.js')),
      problems.join('\n'),
    );
  });
});

test('an unlisted release file fails as not installed and not left out', () => {
  workspace(root => {
    const paths = fixture(root);
    writeFileSync(join(paths.release, 'surprise.md'), 'surprise\n');
    const problems = problemsFor(paths);
    assert.ok(
      problems.some(problem => problem.includes('release path not installed and not listed as left out: surprise.md')),
      problems.join('\n'),
    );
  });
});

test('an unexpected installed file fails as an unexpected pstack file', () => {
  workspace(root => {
    const paths = fixture(root);
    writeFileSync(join(paths.install, '.agents/agents/extra.md'), 'extra\n');
    const problems = problemsFor(paths);
    assert.ok(
      problems.some(problem => problem.includes('unexpected pstack file .agents/agents/extra.md')),
      problems.join('\n'),
    );
  });
});

test('every left-out release path has a reason and every release top-level entry is mapped or left out', () => {
  workspace(root => {
    for (const [path, reason] of LEFT_OUT) {
      assert.ok(path.length > 0, 'a left-out entry has an empty path');
      assert.equal(typeof reason, 'string', `${path} has no reason`);
      assert.ok(reason.trim().length > 0, `${path} has an empty reason`);
    }

    const paths = fixture(root);
    assert.deepEqual(problemsFor(paths), []);

    for (const entry of readdirSync(paths.release)) {
      if (LEFT_OUT.has(entry)) continue;
      const release = join(root, `top-${entry.replaceAll('.', 'dot')}`);
      mkdirSync(release, { recursive: true });
      cpSync(join(paths.release, entry), join(release, entry), { recursive: true });
      const unmapped = checkPstackPin(paths.install, { fetchMirror: copyRelease(release) }).problems
        .filter(problem => problem.startsWith('release path not installed and not listed as left out:'));
      assert.deepEqual(unmapped, [], `release top-level entry ${entry} is neither mapped nor listed in LEFT_OUT`);
    }

    mkdirSync(join(paths.release, 'surprise'), { recursive: true });
    writeFileSync(join(paths.release, 'surprise/note.md'), 'note\n');
    assert.ok(
      problemsFor(paths).some(problem => problem.includes('release path not installed and not listed as left out: surprise/note.md')),
      'a synthetic top-level release entry is not reported as unmapped',
    );
  });
});

test('the checked-in pstack install matches the mirror', () => {
  const { pin, problems } = checkPstackPin(resolve(import.meta.dirname, '..'));
  assert.deepEqual(problems, []);
  assert.equal(pin.mirror, MIRROR);
});
