// The rules for a Proof section and its reviews, with no network and no disk. The pull request check
// uses `parseProof`; `pnpm close-card` uses all of it. Only a tools change lists "Evidence".

export type Proof = { evidence: { file: string; line: string }[] };

const SECTIONS = ['Failures reported', 'Not proven'];

/** The lines under each heading of one level, keyed by the heading in lower case. A heading said twice keeps both. */
export function headed(lines: string[], level: number): Map<string, string[]> {
  const found = new Map<string, string[]>();
  let current: string[] | undefined;
  for (const line of lines) {
    const heading = /^(#{1,6})\s+(.*?)\s*$/.exec(line);
    if (!heading || heading[1].length > level) current?.push(line);
    else if (heading[1].length < level) current = undefined;
    else found.set(heading[2].toLowerCase(), current = found.get(heading[2].toLowerCase()) ?? []);
  }
  return found;
}

/** Comments are the template's instructions, never an answer. */
const sections = (body: string) => headed(body.replace(/<!--[\s\S]*?(-->|$)/g, '').split(/\r?\n/), 2);

export function parseProof(body: string): { proof: Proof; problems: string[] } {
  const proof: Proof = { evidence: [] };
  const section = sections(body).get('proof');
  if (!section) return { proof, problems: ['The description has no "## Proof" section.'] };
  const parts = headed(section, 3);
  const lines = (name: string) => (parts.get(name.toLowerCase()) ?? []).map(line => line.trim()).filter(Boolean);
  proof.evidence = lines('Evidence').flatMap(line => {
    const file = /^[-*]\s+`?([^\s`]+)/.exec(line)?.[1];
    return file ? [{ file, line }] : [];
  });
  return { proof, problems: SECTIONS.filter(name => !lines(name).length).map(name => `"### ${name}" is missing or empty.`) };
}

export type Comment = { body: string; createdAt: string };

/** Whose comments count on a public repository. */
export const TRUSTED = ['OWNER', 'MEMBER', 'COLLABORATOR'];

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
