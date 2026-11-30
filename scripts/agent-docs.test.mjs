import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = relativePath => readFileSync(new URL(`../${relativePath}`, import.meta.url), 'utf8');

test('coding standards retain framework rules and the trial retains learning tests', () => {
  const standards = read('CODING_STANDARDS.md');
  assert.match(standards, /official (framework )?docs/i);
  assert.match(standards, /framework map/i);
  assert.match(standards, /framework.*example/i);
  assert.match(standards, /built-in feature/i);
  assert.match(standards, /\/home\/ubuntu\/home\/\.agents\/skills\/tdd\/SKILL\.md/);
});

test('CLAUDE.md loads AGENTS.md as the one rulebook', () => {
  const claude = read('CLAUDE.md');
  assert.match(claude, /^@AGENTS\.md$/m);
  assert.ok(claude.split('\n').filter(Boolean).length <= 5, 'CLAUDE.md keeps no rules of its own');
});

test('agent instructions use the trial rulebook and the runbook marks Factory retired', () => {
  const runbook = read('docs/agents/server-runbook.md');
  assert.match(runbook, /GitHub/);
  assert.match(runbook, /retired/i);
  assert.match(runbook, /Todd/);
  assert.doesNotMatch(runbook, /Tick as you go|Finish the card/);
  const trial = read('AGENTS.md');
  // The shared rules (poteto-mode, Linear and GitHub, finishing a card) live in home's AGENTS.md;
  // this repo's AGENTS.md sends agents there first and keeps only Julia's own rules.
  assert.match(trial, /^Read \/home\/ubuntu\/home\/AGENTS\.md first/m);
  assert.doesNotMatch(trial, /scripts\/scorecard\.mjs|stop-ping/);
  assert.doesNotMatch(trial, /15 minutes with no activity|pauses on a runaway/);
  assert.doesNotMatch(trial, /one \$10 total model budget|Spending is \$0|cost readback above \$0 stops/);
  assert.match(read('docs/agents/work-execution.md'), /historical evidence only/);
  const tracker = read('docs/agents/issue-tracker.md');
  assert.match(tracker, /New Julia and machine cards live.*Linear/i);
  assert.match(tracker, /change status to `Ready` only after Todd says `settled` and launcher admission passes/);
  assert.doesNotMatch(tracker, /Factory's Intake.*current|GitHub issues.*current/i);
});

test('post-build reviewer checks and the plan-answers policy replace stop-and-ask builder gates', () => {
  const standards = read('CODING_STANDARDS.md');
  const checks = [
    'unit tests',
    'integration tests at affected boundaries',
    'end-to-end for the changed journey',
    'a clean browser console',
    'logging good enough to find a root cause',
  ];
  for (const name of checks) assert.ok(standards.includes(name), `CODING_STANDARDS.md must name the reviewer check: "${name}"`);
  const workExecution = read('docs/agents/work-execution.md');
  assert.match(workExecution, /approved plan|plan supplies|agreed seams/i);
  assert.match(workExecution, /park the card|park.*with one line/i);
  assert.match(workExecution, /Never ask Todd for an exception/i);
});

test('this repo keeps only its own skills and no pstack copies', () => {
  const fromHome = ['tdd', 'teach', 'poteto-mode', 'create-formal-verification-skill', 'maintain-formal-verification-skill'];
  for (const name of fromHome) {
    assert.equal(existsSync(new URL(`../.agents/skills/${name}/SKILL.md`, import.meta.url)), false, `${name} lives in home, not this repo`);
    assert.equal(existsSync(new URL(`../.claude/skills/${name}/SKILL.md`, import.meta.url)), false, `${name} lives in home, not this repo`);
  }
  for (const name of ['adversarial-review', 'verify-julia', 'verify-recipes-formally', 'verify-slice-latch']) {
    assert.ok(existsSync(new URL(`../.agents/skills/${name}/SKILL.md`, import.meta.url)), `${name} is this repo's own skill`);
  }
  for (const path of ['skills-lock.json', '.agents/skills/PSTACK-SOURCE.md', '.agents/skills/PSTACK-LICENSE.txt', '.agents/README.md', '.agents/docs', '.agents/agents']) {
    assert.equal(existsSync(new URL(`../${path}`, import.meta.url)), false, `${path} belonged to the pstack copies`);
  }
});

test('Todd\'s 19 October process vocabulary and restart stop are explicit', () => {
  const glossary = read('GLOSSARY.md');
  assert.match(glossary, /\*\*Acceptance criterion\*\*:\s*\nWhat must be true when the card is done\./);
  assert.match(glossary, /\*\*Proof\*\*:\s*\nThe process: a real pstack verification run against the real thing\./);
  assert.match(glossary, /\*\*Proof\*\*:[^\n]*\n[^\n]*tied to the exact candidate commit and dirty-tree digest\./);
  assert.match(glossary, /\*\*Evidence\*\*:\s*\nWhat Proof produces, showing that every acceptance criterion was met\. No Evidence means not done\./);
  assert.doesNotMatch(glossary, /_Avoid_: Pstack verification/);
});
