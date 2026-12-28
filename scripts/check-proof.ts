// Fails a pull request whose description has no complete Proof section, or one naming another
// commit than its head. It reads the description from GitHub each time, so a rerun sees an edit.
// Links, the run records and the review are
// judged by `pnpm close-card` after the merge, on the machine that holds the evidence.
// scripts/check-branch-pr.mjs runs it, in the one CI job that runs on every pull request.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { HOW, isCheck, parseProof, sameCommit } from './proof-plan.ts';

/** A dependency bot writes no proof; a person or an agent does. */
type Pull = { body: string | null; title?: string; head?: { ref?: string; sha?: string }; user?: { type?: string } };

export async function run({ env = process.env, fetchImpl = fetch, say = console.log as (line: string) => void, root = '.' } = {}): Promise<number> {
  if (env.GITHUB_EVENT_NAME !== 'pull_request') return 0;
  try {
    const event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH!, 'utf8'));
    const response = await fetchImpl(`${env.GITHUB_API_URL ?? 'https://api.github.com'}/repos/${env.GITHUB_REPOSITORY}/pulls/${event.pull_request.number}`, {
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${env.GITHUB_TOKEN}` },
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    const pull = await response.json() as Pull;
    if (pull.user?.type === 'Bot') {
      say('Proof section: not asked of a bot.');
      return 0;
    }
    const { proof, problems } = parseProof(pull.body ?? '', { title: pull.title, branch: pull.head?.ref });
    const head = pull.head?.sha?.toLowerCase() ?? '';
    if (!head) throw new Error('GitHub named no head commit');
    if (proof.head && !sameCommit(proof.head, head)) problems.push({ rule: 'head-mismatch', message: `The Proof section names ${proof.head.slice(0, 8)}, but this pull request's head is ${head.slice(0, 8)}. Make the evidence again and edit the description.` });
    for (const check of proof.checks.filter(one => isCheck(one.path))) {
      const source = await readFile(join(root, check.path), 'utf8').catch(() => null);
      if (source === null) problems.push({ rule: 'recurrence', message: `${check.path} does not exist.` });
      else if (check.name && !source.includes(check.name)) problems.push({ rule: 'recurrence', message: `${check.path} has no check named "${check.name}".` });
    }
    if (!problems.length) {
      say('Proof section: complete.');
      return 0;
    }
    say(`::error title=Proof section::This pull request's Proof section is not complete. ${HOW} After editing the description, rerun this job.`);
    for (const problem of problems) say(`  [${problem.rule}] ${problem.message}`);
    return 1;
  } catch (error) {
    say(`::error title=Proof section::The description could not be read: ${(error as Error).message}`);
    return 1;
  }
}
