import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';

import { checkBrief, checkCriterion, findCopiedText, parseCriteria } from './check-agent-brief.ts';

const SURFACE = 'A change the household can notice is proven by ONE e2e test as a household member on the test site and goes live only on the Chief of Staff’s release yes; any other shows its tool working; a change to what is stored also shows that the version now live reads what the new one stores.';
const REPORTS = 'It reports its failures, proven in `pnpm observe`.';
const SUITES = 'Push when a piece is ready, not after every small edit, first as a draft pull request; GitHub runs the suites, type check and lint once per push, so run here only the test files you touch and the card’s own case; mark it ready when its Proof section is in.';
const PLAN = 'Before you change anything, end your turn with your plan as your answer: what you will do, how you will prove it on Todd\'s real case, and what is unclear. Then wait for the answer.';
const TRIAL = `${PLAN}\nFiles it will touch: \`scripts/x.ts\`\nProduct files: none\nRepairs a fault: no`;
const PROOF = `${SURFACE} ${REPORTS} ${SUITES}\n\n${TRIAL}`;

function root(t: TestContext, doc = '') {
  const directory = mkdtempSync(join(tmpdir(), 'agent-brief-'));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  if (doc) writeFileSync(join(directory, 'AGENTS.md'), doc);
  return directory;
}

test('reads criteria under the section heading', () => {
  const criteria = parseCriteria('## Outcome\n\nOne outcome.\n\n## Acceptance criteria\n\n- [ ] The dashboard shows each finished step.\n- [x] Each skipped step has its own count.\n\n## Proof\n');
  assert.deepEqual(criteria.map(criterion => criterion.text), [
    'The dashboard shows each finished step.',
    'Each skipped step has its own count.',
  ]);
});

test('reads plain bullets in the current triage shape', () => {
  const criteria = parseCriteria('## Acceptance criteria\n\n* The dashboard displays the checklist.\n* Each step is marked finished.\n');
  assert.deepEqual(criteria.map(criterion => criterion.text), [
    'The dashboard displays the checklist.',
    'Each step is marked finished.',
  ]);
});

test('reads criteria under the Agent Brief field', () => {
  const criteria = parseCriteria('## Agent Brief\n\n**Acceptance criteria:**\n\n- [ ] The card is admitted.\n- [ ] The build starts.\n\n**Out of scope:**\n\n- Another card.\n');
  assert.deepEqual(criteria.map(criterion => criterion.text), ['The card is admitted.', 'The build starts.']);
});

test('refuses text copied from a repository doc', () => {
  const copied = 'The dashboard shows the running build checklist and ticks off every step as the build finishes.';
  const findings = findCopiedText({ text: copied, docs: [{ file: 'AGENTS.md', text: `Rule: ${copied}` }] });
  assert.equal(findings.length, 1);
  assert.match(findings[0], /copies text from AGENTS\.md/);
});

test('refuses a procedural criterion', () => {
  assert.deepEqual(checkCriterion({ id: 'AC1', text: 'Add a checklist to the dashboard.' }), [
    'AC1 is procedural ("add ..."); write the observed outcome instead',
  ]);
});

test('refuses an implementation word in a criterion', () => {
  assert.deepEqual(checkCriterion({ id: 'AC1', text: 'The dashboard renders the JSON payload.' }), [
    'AC1 uses the implementation word "JSON"; describe what Todd sees instead',
  ]);
});

test('refuses a negation in a criterion', () => {
  assert.deepEqual(checkCriterion({ id: 'AC1', text: 'The dashboard does not show pending steps.' }), [
    'AC1 uses the negation "not"; state the positive behavior instead',
  ]);
});

test('accepts an outcome criterion with no implementation words or negations', () => {
  assert.deepEqual(checkCriterion({ id: 'AC1', text: 'Each skipped step shows its own count.' }), []);
});

test('accepts any number of criteria; pstack slices large cards', t => {
  const directory = root(t, '# Rules\n\nWrite the observed behavior.\n');
  const six = `${PROOF}\n\n` + '## Outcome\n\nOne outcome.\n\n## Acceptance criteria\n\n- One.\n- Two.\n- Three.\n- Four.\n- Five.\n- Six.\n';
  assert.deepEqual(checkBrief({ text: six, file: 'brief.md', root: directory }), []);
});

test('accepts a clean brief and refuses one with no criteria', t => {
  const directory = root(t, '# Rules\n\nWrite the observed behavior.\n');
  const clean = `${PROOF}\n\n` + '## Outcome\n\nThe dashboard shows the live checklist.\n\n## Acceptance criteria\n\n- [ ] The dashboard shows each finished step.\n- [ ] Each skipped step has its own count.\n';
  assert.deepEqual(checkBrief({ text: clean, file: 'brief.md', root: directory }), []);
  assert.deepEqual(checkBrief({ text: `${PROOF}\n\n## Outcome\n\nOne outcome.\n`, file: 'brief.md', root: directory }), [
    'brief.md:1: no acceptance criteria found; a brief needs testable criteria',
  ]);
});

test('the command exits nonzero and names the failing criterion', t => {
  const directory = root(t, '# Rules\n');
  const result = spawnSync(process.execPath, [
    join(import.meta.dirname, 'check-agent-brief.ts'),
    '--text', '## Acceptance criteria\n\n- [ ] Update the API endpoint.\n',
    '--root', directory,
  ], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /brief\.md:3: AC1 is procedural/);
  assert.match(result.stderr, /brief\.md:3: AC1 uses the implementation word "API"/);
});

test('accepts a PR, which Todd reads on GitHub', () => {
  assert.deepEqual(checkCriterion({ id: 'AC1', text: 'The PR carries the title the building agent wrote.' }), []);
  assert.deepEqual(checkCriterion({ id: 'AC1', text: 'Shipping runs the pull request itself.' }), []);
});

test('refuses a criterion that names a specific model', () => {
  const findings = checkCriterion({ id: 'AC1', text: 'The determination names commandcode/reflection/beam:free.' });
  assert.equal(findings.length, 1);
  assert.match(findings[0], /AC1 names the model "commandcode\//);
});

test('accepts a criterion that names a kind of model', () => {
  assert.deepEqual(checkCriterion({ id: 'AC1', text: 'The Shipping review runs on a free model.' }), []);
  assert.deepEqual(checkCriterion({ id: 'AC1', text: 'The build runs on a paid model.' }), []);
});

test('refuses a criterion naming a model family only', () => {
  const findings = checkCriterion({ id: 'AC1', text: 'The build runs on DeepSeek.' });
  assert.equal(findings.length, 1);
  assert.match(findings[0], /names the model "deepseek"/i);
});

test('the required poteto-mode opener is not reported as copied text', () => {
  const opener = 'Read /home/ubuntu/home/.agents/skills/poteto-mode/SKILL.md and follow it.';
  const docs = [{ file: 'handoff.md', text: `Prompt: ${opener} Then the work.` }];
  assert.deepEqual(findCopiedText({ text: `${opener}\n\n## Goal\n\nSomething new.`, docs }), []);
  const copied = 'The dashboard shows every finished step together with the time each step took to finish.';
  assert.equal(findCopiedText({ text: `${opener}\n\n${copied}`, docs: [{ file: 'AGENTS.md', text: `Rule: ${copied}` }] }).length, 1);
});

test('refuses a brief that does not say how the change is proven and released', t => {
  // AGENTS.md quotes the sentence, which must not count as copying it.
  const directory = root(t, `# Rules\n\nPut "${SURFACE} ${REPORTS} ${SUITES}" in every builder brief.\n`);
  const without = '## Acceptance criteria\n\n- [ ] The dashboard shows each finished step.\n';
  const findings = checkBrief({ text: `Fill in the Proof section later.\n\n${REPORTS} ${SUITES}\n\n${TRIAL}\n\n${without}`, file: 'brief.md', root: directory });
  assert.equal(findings.length, 1);
  assert.match(findings[0], /does not say how the change is proven and released/);
  assert.deepEqual(checkBrief({ text: `${PROOF}\n\n${without}`, file: 'brief.md', root: directory }), []);
});

test('refuses a brief that does not require failures to be reported', t => {
  const directory = root(t, `# Rules\n\nPut "${SURFACE} ${REPORTS} ${SUITES}" in every builder brief.\n`);
  const without = '## Acceptance criteria\n\n- [ ] The dashboard shows each finished step.\n';
  const findings = checkBrief({ text: `${SURFACE} ${SUITES}\n\n${TRIAL}\n\n${without}`, file: 'brief.md', root: directory });
  assert.equal(findings.length, 1);
  assert.match(findings[0], /does not require failures to be reported/);
});

test('refuses a brief that leaves the full suites to this server', t => {
  const directory = root(t, `# Rules\n\nPut "${SUITES}" in every builder brief.\n`);
  const rest = '## Acceptance criteria\n\n- [ ] The dashboard shows each finished step.\n';
  const findings = checkBrief({ text: `${SURFACE} ${REPORTS}\n\n${TRIAL}\n\n${rest}`, file: 'brief.md', root: directory });
  assert.equal(findings.length, 1);
  assert.match(findings[0], /does not say where the full suites run/);
  assert.deepEqual(checkBrief({ text: `${PROOF}\n\n${rest}`, file: 'brief.md', root: directory }), []);
  assert.deepEqual(checkBrief({ text: `${PROOF.replaceAll('’', "'")}\n\n${rest}`, file: 'brief.md', root: directory }), []);
});

test('a review brief needs only the question, and a brief that names files is a builder\'s', t => {
  const directory = root(t);
  const review = 'Comment `## Proof review` with a `Reviewed commit: <full sha>` line.';
  const check = (text: string) => checkBrief({ text, file: 'brief.md', root: directory });
  assert.deepEqual(check(`${review}\nDoes the test follow the done list and not the code, and would it fail if Julia were wrong?`), []);
  const findings = check(review);
  assert.equal(findings.length, 1);
  assert.match(findings[0], /would it fail if Julia were wrong/);
  assert.match(check(`${review}\nDoes the test follow the done list and not the code, and would it fail if Julia were wrong?\nDo not use T3_thread_send.`).join('\n'), /write "send no message to any thread"/);
  assert.deepEqual(check(`${review}\nDoes the test follow the done list and not the code, and would it fail if Julia were wrong?\nSend no message to any thread.`), []);
  assert.match(check(`${review}\nFiles it will touch: \`scripts/x.ts\``).join('\n'), /how the change is proven/);
});

const CAUSE_REPORT = 'Looked for by: a fresh agent, who built none of it.\nWhat decides this: the one timer.\nWhere else the same is decided: nowhere else.\nWhat goes when it is made right: the second timer.\n';

test('a builder brief says whether it repairs a fault, and a repair names a filled-in report of its cause', t => {
  const directory = root(t);
  const brief = (line: string) => checkBrief({ text: `${PROOF.replace('Repairs a fault: no', line)}\n\n## Acceptance criteria\n\n- [ ] The list shows each change.\n`, file: 'brief.md', root: directory });
  const report = (text: string) => writeFileSync(join(directory, 'cause.md'), text);
  const refusal = (line: string) => {
    const findings = brief(line);
    assert.equal(findings.length, 1, findings.join('\n'));
    return findings[0];
  };

  const silent = refusal('');
  assert.ok(silent.includes('"Repairs a fault: no" or "Repairs a fault: cause in `<path of the report>`"'), silent);

  const holds = /`Looked for by:`, `What decides this:`, `Where else the same is decided:`, `What goes when it is made right:`.*built none of it/;
  assert.match(refusal('Repairs a fault: yes'), holds);
  assert.match(refusal('Repairs a fault: cause in `cause.md`'), /no readable cause report at `cause\.md`/);
  report(CAUSE_REPORT.replace('the one timer.', '').replace(/What goes.*\n/, ''));
  const lacking = refusal('Repairs a fault: cause in `cause.md`');
  assert.match(lacking, /lacks `What decides this:`, `What goes when it is made right:`\. The report holds/);

  // A folder is no report.
  assert.match(refusal('Repairs a fault: cause in `.`'), /no readable cause report at `\.`; give an absolute path, or one from `.*where a relative path starts\. The report holds/);

  report(CAUSE_REPORT);
  // A line left over from a copied brief.
  assert.match(refusal('Repairs a fault: no\nRepairs a fault: cause in `missing.md`'), /more than one line starts with "Repairs a fault:"/);
  assert.deepEqual(brief('Repairs a fault: cause in `cause.md`'), []);
  // The report may be outside the repository.
  assert.deepEqual(brief(`Repairs a fault: cause in \`${join(directory, 'cause.md')}\``), []);
  assert.deepEqual(brief('Repairs a fault: no'), []);
});

// Todd's trial of 30 Dec 2026, five jobs: this block goes with `trialFindings`.
const CRITERIA = '## Acceptance criteria\n\n- [ ] The dashboard shows each finished step.\n';
const TOUCHES = 'Files it will touch: `scripts/x.ts`\nProduct files: none';

function trial(t: TestContext, lines: string, doc = '') {
  return checkBrief({ text: `${SURFACE} ${REPORTS} ${SUITES}\n\n${lines}\nRepairs a fault: no\n\n${CRITERIA}`, file: 'brief.md', root: root(t, doc) });
}

test('accepts a brief that asks for the plan first, or says why its job is tiny', t => {
  assert.deepEqual(trial(t, `${PLAN}\n${TOUCHES}`), []);
  assert.deepEqual(trial(t, `  ${PLAN.replace("'", '’')} Then build.\n${TOUCHES}`), []);
  assert.deepEqual(trial(t, `This job is tiny: one word in one message.\n${TOUCHES}`), []);
});

test('refuses a brief that lacks both, and one that only quotes the sentence inside a line', t => {
  for (const lines of [TOUCHES, `Either the plan sentence: \`${PLAN}\`\n${TOUCHES}`]) {
    const findings = trial(t, lines);
    assert.equal(findings.length, 1);
    assert.ok(findings[0].includes(`on a line of its own: "${PLAN.replace("'", '’')}"`), findings[0]);
    assert.match(findings[0], /This job is tiny: /);
  }
});

test('refuses a tiny line with an empty reason', t => {
  for (const lines of [`This job is tiny:\n${TOUCHES}`, `This job is tiny:   \r\n${TOUCHES}`, `${PLAN}\nThis job is tiny: .\n${TOUCHES}`]) {
    const findings = trial(t, lines);
    assert.equal(findings.length, 1);
    assert.match(findings[0], /gives no reason/);
  }
});

test('refuses a brief without both path lines, or with a path outside backticks', t => {
  assert.equal(trial(t, PLAN).length, 2);
  assert.match(trial(t, `${PLAN}\nProduct files: none`)[0], /add a line: "Files it will touch: /);
  assert.match(trial(t, `${PLAN}\nFiles it will touch: \`scripts/x.ts\`, app/page.tsx\nProduct files: none`)[0], /add a line: "Files it will touch: /);
  assert.match(trial(t, `${PLAN}\nFiles it will touch: \`app/page.tsx\``)[0], /add the line: "Product files: `app\/page\.tsx`"/);
  assert.match(trial(t, `${PLAN}\nFiles it will touch: \`app/page.tsx\`\nProduct files: app/page.tsx`)[0], /add the line: "Product files: `app\/page\.tsx`"/);
});

test('refuses a product files line that differs from the paths listed, in either direction', t => {
  const touches = 'Files it will touch: `next.config.mjs`, `tsconfig.json`, `AGENTS.md`';
  const [left] = trial(t, `${PLAN}\n${touches}\nProduct files: none`);
  assert.match(left, /leaves out `next\.config\.mjs`, `tsconfig\.json`/);
  assert.doesNotMatch(left, /AGENTS/);
  const [extra] = trial(t, `${PLAN}\n${touches}\nProduct files: \`next.config.mjs\`, \`tsconfig.json\`, \`AGENTS.md\``);
  assert.match(extra, /wrongly names `AGENTS\.md`/);
  const list = '## Done list\nWritten by the Chief of Staff, 1 January.\n1. It starts.';
  assert.deepEqual(trial(t, `${PLAN}\n${touches}\nProduct files: \`tsconfig.json\`, \`next.config.mjs\`\n\n${list}`), []);
});

test('the plan sentence quoted in a repository document is not copied text', t => {
  assert.deepEqual(trial(t, `${PLAN}\n${TOUCHES}`, `# Rules\n\nPut "${PLAN}" in a brief.\n`), []);
});

test('refuses a second line with any of the three labels', t => {
  for (const [label, lines] of [
    ['Files it will touch:', `${PLAN}\n${TOUCHES}\n  Files it will touch: \`app/page.tsx\``],
    ['Product files:', `${PLAN}\n${TOUCHES}\nProduct files: \`app/page.tsx\``],
    ['This job is tiny:', `This job is tiny: one word.\nThis job is tiny:\n${TOUCHES}`],
  ]) {
    assert.deepEqual(trial(t, lines), [`brief.md:1: more than one line starts with "${label}"; put everything on one line`]);
  }
});

test('refuses two paths in one pair of backticks', t => {
  for (const paths of ['`scripts/x.ts, app/page.tsx`', '`scripts/x.ts app/page.tsx`']) {
    assert.match(trial(t, `${PLAN}\nFiles it will touch: ${paths}\nProduct files: none`)[0], /does not name the files it touches/);
  }
});

test('a brief for an app change is refused until it holds the Chief of Staff’s done list, which then stands for criteria', t => {
  const touches = `${PLAN}\nFiles it will touch: \`app/page.tsx\`\nProduct files: \`app/page.tsx\``;
  const list = '## Done list\nWritten by the Chief of Staff, 1 January.\n1. We never see the old code, whatever we do.';
  const check = (rest: string, lines = touches, doc = '') => checkBrief({ text: `${SURFACE} ${REPORTS} ${SUITES}\n\n${lines}\nRepairs a fault: no\n\n${rest}`, file: 'brief.md', root: root(t, doc) });
  assert.deepEqual(check(list), []);
  // The list is the card's own, even where a document holds the same words.
  assert.deepEqual(check(list, touches, '# Rules\n\nWe never see the old code, whatever we do, on any day.\n'), []);
  assert.match(check(CRITERIA)[0], /no "## Done list" written by the Chief of Staff/);
  assert.match(check(list.replace(/Written.*\n/, ''))[0], /no line "Written by the Chief of Staff/);
  // Criteria still written are checked.
  assert.match(check(`${list}\n\n## Acceptance criteria\n\n- The code changes.`)[0], /implementation word/);
  assert.match(check(list, `${PLAN}\n${TOUCHES}`)[0], /no acceptance criteria/);
});
