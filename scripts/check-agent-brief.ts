#!/usr/bin/env node
// The five writing-for-agents rules for a card brief, as one check, the three lines every brief needs,
// saying how a change is proven and released, for failures to be reported
// (JUL-508) and for the full suites to run on GitHub, and for an app change the card's done list
// (`scripts/done-plan.ts`), which then stands in place of acceptance criteria, and for every builder
// brief whether it repairs a fault, a repair with the report of its cause (`causeFindings`):
//   1. no text copied from repository docs
//   2. acceptance criteria in outcome form
//   3. no implementation words in acceptance criteria
//   4. no negations in acceptance criteria
//   5. no specific model named in acceptance criteria
//
// Triage runs this before showing Todd a brief.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { isProductPath } from './card-run-plan.ts';
import { doneList } from './done-plan.ts';

const BULLET = /^ {0,2}[-*+]\s+(?:\[( |x|X)\]\s+)?(.*)$/;
const ACCEPTANCE_HEADING = /^\s*(#{1,6})?\s*\**\s*acceptance criteria\s*:?\s*\**\s*:?\s*$/i;
const AGENT_FIELD = /^\*\*Acceptance criteria:\*\*\s*(.*)$/i;
const NEXT_FIELD = /^\*\*[^*]+:\*\*/;
const AGENT_FIELD_END = /^\*\*(?:Category|Summary|Current behavior|Desired behavior|Key interfaces|Out of scope):\*\*/i;
const HEADING = /^\s*(#{1,6})\s/;
const SHINGLE = 10;

const IMPERATIVE = new Set([
  'add', 'build', 'change', 'click', 'configure', 'create', 'delete', 'deploy', 'drop',
  'edit', 'ensure', 'expose', 'fix', 'implement', 'import', 'install', 'introduce', 'make',
  'modify', 'move', 'open', 'parse', 'refactor', 'remove', 'rename', 'replace', 'return',
  'run', 'set', 'store', 'support', 'update', 'use', 'wire', 'write',
]);

const IMPLEMENTATION = /\b(?:api|apis|argument|arguments|branch|class|classes|code|column|commit|component|components|constant|constants|controller|css|database|dependency|dependencies|deploy|deployment|endpoint|endpoints|file|files|function|functions|git|handler|html|implementation|interface|interfaces|javascript|json|merge|method|methods|middleware|migration|module|modules|next\.js|npm|package|parameter|parameters|parser|query|queries|react|refactor|regex|route|router|schema|schemas|script|sql|type|types|typescript|variable|variables|yaml)\b/i;

const NEGATION = /\b(?:no|not|never|none|nothing|without|cannot|can[’']?t|won[’']?t|isn[’']?t|aren[’']?t|doesn[’']?t|don[’']?t|didn[’']?t|shouldn[’']?t|mustn[’']?t|nor|neither|nowhere)\b/i;

const MODEL = new RegExp(
  `\\b(?:${[
    'claude', 'opus', 'sonnet', 'haiku', 'gpt', 'grok', 'deepseek', 'kimi', 'gemini', 'llama',
    'mistral', 'qwen', 'beam', 'sol',
    'anthropic/', 'openai/', 'commandcode/', 'reflection/', 'moonshotai/', 'opencode/', 'kilo/',
    ':free',
  ].join('|')})\\b`,
  'i',
);

type Criterion = { id: string; text: string; line: number };
type Doc = { file: string; text: string };

function textOf(line: string) {
  return line
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~>#]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function normalize(text: string) {
  return textOf(String(text ?? '')).toLowerCase();
}

function words(text: string) {
  return normalize(text).split(' ').filter(Boolean);
}

export function parseCriteria(text: string) {
  const lines = String(text ?? '').split(/\r?\n/);
  const criteria: Criterion[] = [];
  let level: number | null = null;
  let field = false;
  lines.forEach((raw, index) => {
    const line = raw.replace(/\r$/, '');
    const opening = ACCEPTANCE_HEADING.exec(line);
    if (opening) {
      level = opening[1] ? opening[1].length : 6;
      field = false;
      return;
    }
    const heading = AGENT_FIELD.exec(line);
    if (heading) {
      level = null;
      field = true;
      if (heading[1].trim()) criteria.push({ id: `AC${criteria.length + 1}`, text: heading[1].trim(), line: index + 1 });
      return;
    }
    if (field && NEXT_FIELD.test(line)) {
      field = false;
      return;
    }
    if (level !== null) {
      const section = HEADING.exec(line);
      if (section && section[1].length <= level) {
        level = null;
        return;
      }
      if (AGENT_FIELD_END.test(line)) {
        level = null;
        return;
      }
    }
    if (!level && !field) return;
    const box = BULLET.exec(line);
    if (!box) return;
    criteria.push({ id: `AC${criteria.length + 1}`, text: box[2].trim(), line: index + 1 });
  });
  return criteria;
}

// Every builder brief asks for this. AGENTS.md quotes the sentence, so it is not copied text.
const SENTENCE = 'A change the household can notice is proven by ONE e2e test as a household member on the test site and goes live only on the Chief of Staff’s release yes; any other shows its tool working; a change to what is stored also shows that the version now live reads what the new one stores.';
const PROOF_SENTENCE = new RegExp(SENTENCE.replaceAll('.', '\\.').replaceAll('’', '[’\']'), 'i');
const EVERY_PROOF_SENTENCE = new RegExp(PROOF_SENTENCE.source, 'gi');
// Full suites on this server kept the one browser lock for half an hour each, while GitHub ran the same ones.
const SUITES = 'Push when a piece is ready, not after every small edit, first as a draft pull request; GitHub runs the suites, type check and lint once per push, so run here only the test files you touch and the card’s own case; mark it ready when its Proof section is in.';
const SUITES_SENTENCE = new RegExp(SUITES.replaceAll('.', '\\.').replace('’', '[’\']'), 'g');
// A reviewer's brief asks for that line (supervisor-rules.md) and names no files to touch; it needs this alone.
const isReview = (text: string) => /\bReviewed commit:/.test(text) && lineAfter(text, 'Files it will touch:') === null;
const REVIEW = 'Does the test follow the done list and not the code, and would it fail if Julia were wrong?';
const REVIEW_SENTENCE = new RegExp(REVIEW.replace('?', '\\?'), 'gi');
const REPORTS_SENTENCE = /It reports its failures, proven in `?pnpm observe`?\.?/gi;

// Every brief opens with this line (AGENTS.md), so the copied-text check leaves it out.
const REQUIRED_OPENER = /^[ \t]*Read \/home\/ubuntu\/home\/\.agents\/skills\/poteto-mode\/SKILL\.md and follow it\.?[ \t]*$/gim;

// Todd's trial of 30 Dec 2026, five jobs: a brief asks for the plan first, or says why its job is tiny,
// and says truly which app files it touches. To take it out, remove this block down to the end of
// `trialFindings`, the call to it in `checkBrief`, `.replace(EVERY_PLAN_SENTENCE, '')` in
// `findCopiedText`, the `isProductPath` import, and the trial's test block.
const PLAN = 'Before you change anything, end your turn with your plan as your answer: what you will do, how you will prove it on Todd’s real case, and what is unclear. Then wait for the answer.';
const PLAN_PATTERN = /Before you change anything, end your turn with your plan as your answer: what you will do, how you will prove it on Todd[’']s real case, and what is unclear\. Then wait for the answer\./;
const PLAN_LINE = new RegExp(`^[ \\t]*${PLAN_PATTERN.source}`, 'm');
const EVERY_PLAN_SENTENCE = new RegExp(PLAN_PATTERN.source, 'g');
const PATHS = /^`[^`,\s]+`(?:\s*,\s*`[^`,\s]+`)*\.?$/;
const quoted = (paths: string[]) => paths.map(path => `\`${path}\``).join(', ');

/** What follows `label` on the first line that starts with it, or null for no such line. */
const lineAfter = (text: string, label: string) => new RegExp(`^[ \\t]*${label}(.*)$`, 'm').exec(text)?.[1].trim() ?? null;
const pathsIn = (value: string) => PATHS.test(value) ? [...value.matchAll(/`([^`]+)`/g)].map(match => match[1]) : null;

const timesSaid = (text: string, label: string) => text.match(new RegExp(`^[ \\t]*${label}`, 'gm'))?.length ?? 0;
const severalLines = (label: string) => `more than one line starts with "${label}"; put everything on one line`;

export function trialFindings(text: string) {
  const findings: string[] = [];
  for (const label of ['This job is tiny:', 'Files it will touch:', 'Product files:']) {
    if (timesSaid(text, label) > 1) findings.push(severalLines(label));
  }
  const tiny = lineAfter(text, 'This job is tiny:');
  if (tiny !== null && !/[\p{L}\p{N}]/u.test(tiny)) findings.push('the line "This job is tiny:" gives no reason; write the reason on that line, or take the line out and ask for the plan');
  else if (tiny === null && !PLAN_LINE.test(text)) findings.push(`the brief does not ask for the plan first; add, on a line of its own: "${PLAN}" For a tiny job, add instead a line that starts with "This job is tiny: " and gives the reason.`);

  const files = pathsIn(lineAfter(text, 'Files it will touch:') ?? '');
  if (!files) findings.push('the brief does not name the files it touches; add a line: "Files it will touch: `path/one`, `path/two`" with the real paths, each in backticks');
  const value = lineAfter(text, 'Product files:');
  const claimed = value === 'none' || value === 'none.' ? [] : pathsIn(value ?? '');
  if (!files) {
    if (!claimed) findings.push('the brief does not say which of its files are part of the app; add a line: "Product files: none", or the app’s paths in backticks');
    return findings;
  }
  const product = files.filter(isProductPath);
  const right = `"Product files: ${product.length ? quoted(product) : 'none'}"`;
  if (!claimed) {
    findings.push(`the brief does not say which of its files are part of the app; add the line: ${right}`);
    return findings;
  }
  const missing = product.filter(path => !claimed.includes(path));
  const extra = claimed.filter(path => !product.includes(path));
  const differences = [missing.length ? `leaves out ${quoted(missing)}` : '', extra.length ? `wrongly names ${quoted(extra)}` : ''].filter(Boolean);
  if (differences.length) findings.push(`the "Product files:" line ${differences.join(' and ')}; write: ${right}`);
  return findings;
}

function shingles(wordsList: string[], size: number) {
  const values = new Set<string>();
  for (let index = 0; index + size <= wordsList.length; index += 1) {
    values.add(wordsList.slice(index, index + size).join(' '));
  }
  return values;
}

const DONE_LIST = /^##[ \t]+Done list[ \t]*$[\s\S]*?(?=^#{1,2}[ \t]|(?![\s\S]))/gim;

export function findCopiedText({ text, docs }: { text: string; docs: Doc[] }) {
  // The done list is the card's own, word for word.
  const brief = String(text ?? '').replace(DONE_LIST, '').replace(REQUIRED_OPENER, '').replace(EVERY_PROOF_SENTENCE, '').replace(REPORTS_SENTENCE, '').replace(SUITES_SENTENCE, '').replace(EVERY_PLAN_SENTENCE, '').replace(REVIEW_SENTENCE, '');
  const briefWords = words(brief);
  const briefShingles = shingles(briefWords, SHINGLE);
  const findings: string[] = [];
  if (!briefShingles.size) return findings;
  for (const doc of docs) {
    const docShingles = shingles(words(doc.text), SHINGLE);
    for (const shingle of briefShingles) {
      if (docShingles.has(shingle)) {
        findings.push(`copies text from ${doc.file}: "${shingle}"`);
        break;
      }
    }
  }
  return findings;
}

export function checkCriterion(criterion: { id: string; text: string }) {
  const findings: string[] = [];
  const text = String(criterion.text ?? '').trim();
  const plain = textOf(text);
  const first = normalize(plain).split(' ')[0];
  if (IMPERATIVE.has(first)) {
    findings.push(`${criterion.id} is procedural ("${first} ..."); write the observed outcome instead`);
  }
  const implementation = IMPLEMENTATION.exec(plain);
  if (implementation) {
    findings.push(`${criterion.id} uses the implementation word "${implementation[0]}"; describe what Todd sees instead`);
  }
  const negation = NEGATION.exec(plain);
  if (negation) {
    findings.push(`${criterion.id} uses the negation "${negation[0]}"; state the positive behavior instead`);
  }
  // Matched against the raw text, because plain drops the slash from a provider address such as commandcode/reflection/beam.
  const model = MODEL.exec(text);
  if (model) {
    findings.push(`${criterion.id} names the model "${model[0]}"; name a kind of model, such as a free model, and leave the specific one in the pstack models file`);
  }
  return findings;
}

function markdownFiles(root: string, except: string) {
  let files: string[];
  try {
    files = execFileSync('git', ['ls-files', '*.md'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean);
  } catch {
    files = [];
    const visit = (directory: string) => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === '.git') continue;
        const path = join(directory, entry.name);
        if (entry.isDirectory()) visit(path);
        else if (entry.name.endsWith('.md')) files.push(relative(root, path));
      }
    };
    visit(root);
  }
  return files.map(file => resolve(root, file)).filter(file => file !== except && existsSync(file));
}

// Three repairs of one slow list each covered one path, because nobody had looked for the cause first.
const REPAIR = 'Repairs a fault:';
const REPORT_LINES = ['Looked for by:', 'What decides this:', 'Where else the same is decided:', 'What goes when it is made right:'];
const HOLDS = `The report holds four lines, each with its answer behind it: ${quoted(REPORT_LINES)}; "Looked for by:" says who looked, and that they built none of it.`;
const CAUSE = `"${REPAIR} cause in \`<path of the report>\`"`;

/** Reads that the report's lines are there and filled in. It cannot judge whether what they say is true. */
function causeFindings(text: string, root: string) {
  if (timesSaid(text, REPAIR) > 1) return [severalLines(REPAIR)];
  const value = lineAfter(text, REPAIR);
  if (value === null) return [`the brief does not say whether it repairs a fault; add one of these two lines: "${REPAIR} no" or ${CAUSE}`];
  if (/^no\.?$/i.test(value)) return [];
  const path = /^cause in `([^`]+)`\.?$/.exec(value)?.[1];
  if (!path) return [`the brief repairs a fault and names no report of its cause; write ${CAUSE}. ${HOLDS}`];
  const file = resolve(root, path);
  let report: string;
  try {
    report = readFileSync(file, 'utf8');
  } catch { // unreported: the refusal is printed to whoever ran the check
    return [`there is no readable cause report at \`${path}\`; give an absolute path, or one from \`${root}\`, where a relative path starts. ${HOLDS}`];
  }
  const empty = REPORT_LINES.filter(label => !/[\p{L}\p{N}]/u.test(lineAfter(report, label) ?? ''));
  return empty.length ? [`the cause report \`${path}\` lacks ${quoted(empty)}. ${HOLDS}`] : [];
}

/** What only a builder's brief needs. */
function buildFindings(text: string, criteria: number, root: string) {
  const findings: string[] = [];
  const app = (pathsIn(lineAfter(text, 'Files it will touch:') ?? '') ?? []).some(isProductPath);
  if (!app && !criteria) findings.push('no acceptance criteria found; a brief needs testable criteria');
  if (!PROOF_SENTENCE.test(text)) findings.push(`the brief does not say how the change is proven and released; add: "${SENTENCE}"`);
  // `search` ignores the global flag, which `test` would carry from one brief to the next.
  if (text.search(REPORTS_SENTENCE) < 0) findings.push('the brief does not require failures to be reported; add: "It reports its failures, proven in `pnpm observe`."');
  if (text.search(SUITES_SENTENCE) < 0) findings.push(`the brief does not say where the full suites run; add: "${SUITES}"`);
  findings.push(...causeFindings(text, root));
  findings.push(...trialFindings(text));
  if (app) findings.push(...doneList([text]).problems);
  return findings;
}

export function checkBrief({ text, file = 'brief.md', root = process.cwd() }: { text: string; file?: string; root?: string }) {
  const criteria = parseCriteria(text);
  const findings = isReview(String(text ?? ''))
    ? (String(text).search(REVIEW_SENTENCE) < 0 ? [`the review brief does not ask what the test is worth; add: "${REVIEW}"`] : [])
    : buildFindings(String(text ?? ''), criteria.length, root);
  if (/t3_thread_send/i.test(String(text ?? ''))) findings.push('the brief names `t3_thread_send`; take it out, and to forbid a message write "send no message to any thread". The last answer of a turn, a report or a question, reaches the supervisor by itself, and a message too wakes it twice');
  findings.push(...findCopiedText({
    text,
    docs: markdownFiles(root, resolve(root, file)).map(path => ({ file: relative(root, path), text: readFileSync(path, 'utf8') })),
  }));
  for (const criterion of criteria) findings.push(...checkCriterion(criterion));
  const complete = findings.map(finding => `${file}:${criteria.find(criterion => finding.startsWith(`${criterion.id} `))?.line ?? 1}: ${finding}`);
  return complete;
}

function main(args: string[]) {
  const root = resolve(args.includes('--root') ? args[args.indexOf('--root') + 1] : '.');
  const textIndex = args.indexOf('--text');
  const file = textIndex > -1 ? 'brief.md' : args.find(arg => !arg.startsWith('--'));
  if (!file) {
    console.error('usage: node scripts/check-agent-brief.ts <file> [--root <dir>]');
    return 2;
  }
  const text = textIndex > -1 ? args[textIndex + 1] : readFileSync(resolve(file), 'utf8');
  const findings = checkBrief({ text, file, root });
  if (!findings.length) {
    console.log('The brief passes the five writing-for-agents rules.');
    return;
  }
  console.error(findings.join('\n'));
  process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const code = main(process.argv.slice(2));
    if (code) process.exitCode = code;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
