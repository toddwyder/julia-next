// The rules for a pull request's Proof section, with no network and no disk. `pnpm close-card`
// applies all of them; the pull request check in CI applies the ones a description alone can show.

export const HOW = 'The layout is in .github/pull_request_template.md.';

/** One thing that is missing or wrong. `rule` is a stable name, `message` is for a person. */
export type Problem = { rule: string; message: string };

export type Proof = {
  card: string;
  head: string;
  madeBy: string;
  action: string;
  evidence: string[];
  /** Each listed thing's whole line, where its address and commit are written. */
  lines: Record<string, string>;
  why: string;
  notProven: string;
  observability: string;
  /** For a bug fix, the checks in code that would catch it again. Empty when it says it is not one. */
  checks: { path: string; name: string }[];
};

const SECTIONS = {
  action: 'Real action',
  evidence: 'Evidence',
  why: 'Why this proves it is done',
  notProven: 'Not proven',
  observability: 'Observability',
  recurrence: 'Recurrence check',
} as const;

export const CARD = /^JUL-\d+$/;
const SHA = /^[0-9a-f]{8,40}$/;

/** Comments are the template's instructions, never an answer. */
const uncommented = (body: string) => body.replace(/\r\n?/g, '\n').replace(/<!--[\s\S]*?(-->|$)/g, '');

/**
 * The lines under each heading of one level, keyed by the heading in lower case. A `#` inside a
 * code block is text.
 */
function headed(lines: string[], level: number): Map<string, string[]> {
  const found = new Map<string, string[]>();
  let current: string[] | null = null;
  let fence = '';
  for (const line of lines) {
    const mark = /^\s*(```|~~~)/.exec(line)?.[1];
    if (mark) fence = fence === mark ? '' : fence || mark;
    const heading = fence ? null : /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    if (heading && heading[1].length <= level) {
      current = null;
      if (heading[1].length === level) found.set(heading[2].toLowerCase(), current = []);
    } else current?.push(line);
  }
  return found;
}

/** A placeholder nobody filled in. */
const blank = (text: string) => /^(|<[^>]*>|todo|tbd|\.\.\.|…|-)$/i.test(text.trim());
const field = (lines: string[], name: string) => {
  const value = lines.map(line => new RegExp(`^\\s*${name}:(.*)$`, 'i').exec(line)?.[1]).find(found => found !== undefined);
  return (value ?? '').trim().replace(/^`(.*)`$/, '$1');
};

/** `- path`, `- [name](url)`, `- url (what it shows)` or the same in backticks. */
function item(line: string): string | null {
  const listed = /^\s*[-*]\s+(.*)$/.exec(line)?.[1].trim();
  if (!listed) return null;
  const linked = /\[[^\]]*\]\(([^)\s]+)\)/.exec(listed)?.[1];
  const quoted = /^`([^`]+)`/.exec(listed)?.[1];
  return linked ?? quoted ?? listed.split(/\s+/)[0].replace(/^<(.*)>$/, '$1');
}

/** A pull request that says it fixes a bug: `fix: …`, `fix(scope): …` or a `fix/` branch. */
export const isBugFix = (title: string, branch = '') => /^\s*(fix|bug|hotfix)\b/i.test(title) || /(^|\/)(fix|hotfix)[/-]/i.test(branch);

/** What CI runs: a test file, or a repository check. Prose and helpers catch nothing. */
export const isCheck = (path: string) => /\.(test|spec)\.[cm]?[jt]sx?$|\.e2e\.ts$|^scripts\/check-[^/]+\.(ts|mjs)$/.test(path) && !path.startsWith('/') && !path.includes('..');

export function parseProof(body: string, pull: { title?: string; branch?: string } = {}): { proof: Proof; problems: Problem[] } {
  const problems: Problem[] = [];
  const proof: Proof = { card: '', head: '', madeBy: '', action: '', evidence: [], lines: {}, why: '', notProven: '', observability: '', checks: [] };
  const section = headed(uncommented(body).split('\n'), 2).get('proof');
  const missing = (rule: string, message: string) => problems.push({ rule, message });
  if (!section) {
    missing('no-proof', `The description has no "## Proof" section. ${HOW}`);
    return { proof, problems };
  }
  const parts = headed(section, 3);
  const text = (name: string) => (parts.get(name.toLowerCase()) ?? []).join('\n').trim();

  const top: string[] = [];
  for (const line of section) {
    if (line.startsWith('###')) break;
    top.push(line);
  }
  proof.card = field(top, 'Card').toUpperCase();
  if (!CARD.test(proof.card)) missing('card', 'The Proof section needs a "Card: JUL-n" line.');
  proof.head = field(top, 'Head').toLowerCase();
  if (!SHA.test(proof.head)) missing('head', 'The Proof section needs a "Head:" line naming the commit the evidence was made at (8 to 40 characters).');

  proof.action = text(SECTIONS.action);
  if (blank(proof.action)) missing('action', `"### ${SECTIONS.action}" is missing or empty: say what was really done, and where.`);

  const listing = parts.get(SECTIONS.evidence.toLowerCase()) ?? [];
  proof.evidence = listing.map(item).filter((found): found is string => !!found && !blank(found));
  if (!proof.evidence.length) missing('evidence', `"### ${SECTIONS.evidence}" lists no file or link (one per "- " line).`);
  for (const line of listing) { const found = item(line); if (found) proof.lines[found] = line.trim(); }
  proof.madeBy = field(listing, 'Made by');
  if (blank(proof.madeBy)) missing('made-by', `"### ${SECTIONS.evidence}" needs a "Made by:" line naming the script that produced it.`);

  proof.why = text(SECTIONS.why);
  if (blank(proof.why) || proof.why.split(/\s+/).length < 8) missing('why', `"### ${SECTIONS.why}" needs a sentence saying why this evidence shows the card is done.`);

  proof.notProven = text(SECTIONS.notProven);
  if (blank(proof.notProven)) missing('not-proven', `"### ${SECTIONS.notProven}" is missing or empty: say what this does not show.`);

  proof.observability = text(SECTIONS.observability);
  const seen = /pnpm observe/.test(proof.observability) && /julia-next\.[a-z-]+|\brecipes\s+[a-z-]+/.test(proof.observability);
  const none = /^no event:\s*\S+(\s+\S+){3}/im.test(proof.observability);
  if (!seen && !none) missing('observability', `"### ${SECTIONS.observability}" must name the event and show it in \`pnpm observe\`, or say "No event: <why>".`);

  const recurrence = parts.get(SECTIONS.recurrence.toLowerCase()) ?? [];
  const notABug = recurrence.some(line => /^\s*not a bug fix\b/i.test(line));
  proof.checks = recurrence.filter(line => /^\s*[-*]\s/.test(line)).map(line => {
    const [path, ...name] = line.replace(/^\s*[-*]\s+/, '').split('::');
    return { path: path.trim().replace(/^`(.*)`$/, '$1'), name: name.join('::').trim().replace(/^`(.*)`$/, '$1') };
  }).filter(check => !blank(check.path));
  const fix = isBugFix(pull.title ?? '', pull.branch);
  if (!proof.checks.length && !(notABug && !fix)) {
    missing('recurrence', fix && notABug
      ? 'This pull request says it is a fix, so "Not a bug fix" is not an answer: name the check in code that would catch the bug again.'
      : `"### ${SECTIONS.recurrence}" needs "- <test file> :: <test name>" for a bug fix, or the line "Not a bug fix".`);
  }
  for (const check of proof.checks) {
    if (!isCheck(check.path)) missing('recurrence', `${check.path} is not a check CI runs (a test file or scripts/check-*), so it would catch nothing.`);
  }
  if (proof.checks.length && !proof.checks.some(check => /\.test\.(ts|mjs|js)$/.test(check.path) && check.name)) {
    missing('recurrence', `"### ${SECTIONS.recurrence}" needs at least one "- <file>.test.ts :: <test name>", which the gate can run itself.`);
  }

  return { proof, problems };
}

export const sameCommit = (named: string, head: string) => SHA.test(named) && head.toLowerCase().startsWith(named);

export const isUrl = (value: string) => /^https?:\/\//i.test(value);

/** Every address in the Proof section, whether it is listed as evidence or not. */
export function proofLinks(body: string): string[] {
  const section = headed(uncommented(body).split('\n'), 2).get('proof') ?? [];
  const found = section.join('\n').match(/https?:\/\/[^\s<>()[\]`"']+/g) ?? [];
  return [...new Set(found.map(url => url.replace(/[.,;:]+$/, '')))];
}

export type Review = { body: string; createdAt: string; author?: { login?: string } | null };

/** The comments that have a "## <name>" heading with something under it, oldest first. */
const commented = (comments: Review[], name: string) => comments
  .map(comment => ({ ...comment, section: headed(uncommented(comment.body).split('\n'), 2).get(name) }))
  .filter((comment): comment is Review & { section: string[] } => !!comment.section?.join('').trim())
  .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

export const proofReviews = (comments: Review[]) => commented(comments, 'proof review');
export const designReviews = (comments: Review[]) => commented(comments, 'design review');

const LISTS = ['Fixes within the approved sentence', 'Suggestions for Todd'] as const;

/** The newest "## Proof review" comment decides. Only its first list can block; a suggestion never does. */
export function reviewProblems(comments: Review[], head: string): Problem[] {
  const last = proofReviews(comments).at(-1)?.section;
  if (!last) return [{ rule: 'review', message: `No proof review: a reviewer other than the builder comments "## Proof review" with a "Head:" line and the lists "### ${LISTS[0]}" and "### ${LISTS[1]}".` }];
  const reviewed = field(last, 'Head').toLowerCase();
  if (!sameCommit(reviewed, head)) return [{ rule: 'review-head', message: `The proof review is of ${reviewed || 'no commit'}, not the merged head ${head.slice(0, 8)}.` }];
  const lists = headed(last, 3);
  const [fixes, suggestions] = LISTS.map(name => (lists.get(name.toLowerCase()) ?? []).map(line => line.trim()).filter(Boolean));
  if (!fixes.length || !suggestions.length) return [{ rule: 'review-lists', message: `The proof review needs both "### ${LISTS[0]}" and "### ${LISTS[1]}", each with its items or "None".` }];
  const open = fixes.filter(line => !/^([-*]\s*)?none\.?$/i.test(line));
  return open.length ? [{ rule: 'review-fixes', message: `The proof review still asks for fixes within the approved sentence: ${open.join(' ')}` }] : [];
}

export type Push = { sha: string; at: string };
export type Commit = { sha: string; parents: string[] };

/**
 * How many pushes after `since` brought the pull request a new commit of its own. A push that only
 * merges main is not a fix; a commit since rewritten away still counts.
 */
export function fixPushes(pushes: Push[], commits: Commit[], since: string): number {
  const known = new Map(commits.map(commit => [commit.sha, commit]));
  const seen = new Set<string>();
  let count = 0;
  for (const push of [...pushes].sort((a, b) => a.at.localeCompare(b.at))) {
    if (seen.has(push.sha)) continue;
    let fix = !known.has(push.sha);
    seen.add(push.sha);
    const walk = [push.sha];
    while (walk.length) {
      const commit = known.get(walk.pop()!);
      if (!commit) continue;
      if (commit.parents.length === 1) fix = true;
      for (const parent of commit.parents) if (known.has(parent) && !seen.has(parent)) { seen.add(parent); walk.push(parent); }
    }
    if (fix && push.at > since) count += 1;
  }
  return count;
}
