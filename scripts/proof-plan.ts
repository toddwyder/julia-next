// The rules for a Proof section and its reviews, with no network and no disk. The pull request check
// uses `parseProof`; `pnpm close-card` uses all of it.

export type Proof = { evidence: { file: string; line: string }[]; why: string };

const SECTIONS = ['Real action', 'Evidence', 'Why this proves it is done', 'Not proven'];

/** The lines under each heading of one level, keyed by the heading in lower case. */
function headed(lines: string[], level: number): Map<string, string[]> {
  const found = new Map<string, string[]>();
  let current: string[] | undefined;
  for (const line of lines) {
    const heading = /^(#{1,6})\s+(.*?)\s*$/.exec(line);
    if (!heading || heading[1].length > level) current?.push(line);
    else if (heading[1].length < level) current = undefined;
    else found.set(heading[2].toLowerCase(), current = []);
  }
  return found;
}

/** Comments are the template's instructions, never an answer. */
const sections = (body: string) => headed(body.replace(/<!--[\s\S]*?(-->|$)/g, '').split(/\r?\n/), 2);

export function parseProof(body: string): { proof: Proof; problems: string[] } {
  const proof: Proof = { evidence: [], why: '' };
  const section = sections(body).get('proof');
  if (!section) return { proof, problems: ['The description has no "## Proof" section.'] };
  const parts = headed(section, 3);
  const lines = (name: string) => (parts.get(name.toLowerCase()) ?? []).map(line => line.trim()).filter(Boolean);
  proof.evidence = lines('Evidence').flatMap(line => {
    const file = /^[-*]\s+`?([^\s`]+)/.exec(line)?.[1];
    return file ? [{ file, line }] : [];
  });
  proof.why = lines('Why this proves it is done').join('\n');
  return { proof, problems: SECTIONS.filter(name => !lines(name).length).map(name => `"### ${name}" is missing or empty.`) };
}

export type Comment = { body: string; createdAt: string };

/** The comments with something under a "## <name>" heading, oldest first. */
export const commented = (comments: Comment[], name: string) => comments
  .map(comment => ({ ...comment, section: sections(comment.body).get(name) ?? [] }))
  .filter(comment => comment.section.join('').trim())
  .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

/** The newest "## Proof review" decides. Only its first list can block; a suggestion never does. */
export function reviewProblems(comments: Comment[]): string[] {
  const review = commented(comments, 'proof review').at(-1);
  if (!review) return ['No "## Proof review" comment from a reviewer.'];
  const lists = headed(review.section, 3);
  const [fixes, suggestions] = ['fixes within the approved sentence', 'suggestions for todd']
    .map(name => (lists.get(name) ?? []).map(line => line.trim()).filter(Boolean));
  if (!fixes.length || !suggestions.length) return ['The proof review needs "### Fixes within the approved sentence" and "### Suggestions for Todd", each with its items or "None".'];
  const open = fixes.filter(line => !/^([-*]\s*)?none\.?$/i.test(line));
  return open.length ? [`The proof review asks for fixes within the approved sentence: ${open.join(' ')}`] : [];
}

export type Push = { sha: string; at: string };
export type Commit = { sha: string; parents: string[] };

/** How many pushes after `since` brought the pull request a new commit that is not a merge. */
export function fixPushes(pushes: Push[], commits: Commit[], since: string): number {
  const known = new Map(commits.map(commit => [commit.sha, commit]));
  const seen = new Set<string>();
  let count = 0;
  for (const push of [...pushes].sort((a, b) => a.at.localeCompare(b.at))) {
    if (seen.has(push.sha)) continue;
    // A head that is no longer among the commits was rewritten away; it still counts.
    let fix = !known.has(push.sha);
    const walk = [push.sha];
    while (walk.length) {
      const sha = walk.pop()!;
      const commit = known.get(sha);
      if (seen.has(sha)) continue;
      seen.add(sha);
      if (commit?.parents.length === 1) fix = true;
      walk.push(...commit?.parents.filter(parent => known.has(parent)) ?? []);
    }
    if (fix && push.at > since) count += 1;
  }
  return count;
}

/** The card's frozen done list: the newest "## Done list" comment, or else that section of the card. */
export function doneList(card: { description: string; comments: Comment[] }): { number: number; text: string }[] {
  const section = (body: string) => [...headed(body.split(/\r?\n/), 2)].find(([name]) => name.startsWith('done list'))?.[1];
  const newest = [...card.comments].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(comment => section(comment.body)).filter(Boolean).at(-1);
  return (newest ?? section(card.description) ?? []).flatMap(line => {
    // Linear writes "5\\." where a number would otherwise start a list again.
    const found = /^(\d+)\\?[.)]\s+(.*)$/.exec(line.trim());
    return found ? [{ number: Number(found[1]), text: found[2] }] : [];
  });
}

const PICTURE = /\.(png|jpe?g|webm|mp4)$/i;
const ONLY_TODD = /only Todd can (show|see|do)\b.*?(because|[:,])\s*\S.{9,}/i;

/**
 * What a product card needs before Todd is asked to try it: a picture for every line of its done list,
 * and a reviewer's answer line by line.
 * `onlyTodd` holds the lines the Proof leaves to him.
 */
export function lineProblems({ done, body, evidence, comments }: {
  done: { number: number; text: string }[];
  /** The newest merged pull request's description. */
  body: string;
  evidence: Proof['evidence'];
  comments: Comment[];
}): { problems: string[]; onlyTodd: string[] } {
  const problems: string[] = [];
  const onlyTodd: string[] = [];
  if (!done.length) return { problems: ['The card has no frozen done list: a "## Done list" with numbered lines, on the card or in a comment.'], onlyTodd };
  const named = (headed(sections(body).get('proof') ?? [], 3).get('done list') ?? []).map(line => line.trim()).filter(Boolean);
  const files = (line: string) => evidence.map(one => one.file).filter(file => PICTURE.test(file) && line.includes(file));
  const review = commented(comments, 'proof review').at(-1);
  const parts = headed(review?.section ?? [], 3);
  const answers = (parts.get('line by line') ?? []).map(line => line.trim());

  for (const { number, text } of done) {
    const label = `line ${number}, "${text}"`;
    const line = named.find(one => new RegExp(`^[-*]\\s*${number}\\s*:`).test(one));
    if (!line) {
      problems.push(`Not in the Proof’s "### Done list": ${label}`);
      continue;
    }
    const pictures = files(line);
    if (!pictures.length) {
      if (ONLY_TODD.test(line)) onlyTodd.push(`${label} (${line.replace(/^[-*]\s*/, '')})`);
      else problems.push(`No picture or recording from the evidence, and no "Only Todd can show this: why", for ${label}`);
      continue;
    }
    if (!review) continue;
    const answer = answers.find(one => new RegExp(`^[-*]?\\s*${number}\\s*[:.]`).test(one));
    if (!answer || !/^[-*]?\s*\d+\s*[:.]\s*\**yes\b/i.test(answer)) problems.push(`The reviewer has not said "Yes" to ${label}.`);
    else {
      const unopened = pictures.map(file => file.split('/').at(-1)!).filter(name => !answer.includes(name));
      if (unopened.length) problems.push(`The reviewer's line ${number} does not name ${unopened.join(', ')}, so it does not show they were opened.`);
    }
  }
  const real = (parts.get('are these real recipes?') ?? []).map(line => line.trim()).find(Boolean);
  if (!/^([-*]\s*)?\**yes\b/i.test(real ?? '')) problems.push('The newest "## Proof review" needs "### Are these real recipes?" answered "Yes".');
  if (!answers.length) problems.push('The newest "## Proof review" needs "### Line by line": "- 1: Yes, <picture names>" for each line of the done list.');
  return { problems, onlyTodd };
}
