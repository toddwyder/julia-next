// Fails a pull request whose description has no complete Proof section. It reads the description from
// GitHub each time, so a rerun sees an edit. scripts/check-branch-pr.mjs runs it in CI.
import { readFile } from 'node:fs/promises';

import { parseProof } from './proof-plan.ts';

export async function run({ env = process.env, fetchImpl = fetch, say = console.log as (line: string) => void } = {}): Promise<number> {
  if (env.GITHUB_EVENT_NAME !== 'pull_request') return 0;
  const event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH!, 'utf8'));
  const response = await fetchImpl(`${env.GITHUB_API_URL ?? 'https://api.github.com'}/repos/${env.GITHUB_REPOSITORY}/pulls/${event.pull_request.number}`, {
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${env.GITHUB_TOKEN}` },
  });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const pull = await response.json() as { body: string | null; user?: { type?: string } };
  // A dependency bot writes no proof.
  const problems = pull.user?.type === 'Bot' ? [] : parseProof(pull.body ?? '').problems;
  if (!problems.length) {
    say('Proof section: complete.');
    return 0;
  }
  say('::error title=Proof section::The layout is in .github/pull_request_template.md. After editing the description, rerun this job.');
  for (const problem of problems) say(`  ${problem}`);
  return 1;
}
