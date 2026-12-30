// Fails a pull request that changes what the household sees unless it carries the card's saved runs:
// the one on the live site before the work and the passing one on this change (`scripts/card-run.ts`).
// scripts/check-branch-pr.ts runs it in CI.
import { readFile } from 'node:fs/promises';

import { cardIn, ownChangedSince, pathsOf, runProblems, type OwnFile } from './card-run-plan.ts';

export async function run({ env = process.env, fetchImpl = fetch, say = console.log as (line: string) => void, root = '.' } = {}): Promise<number> {
  if (env.GITHUB_EVENT_NAME !== 'pull_request') return 0;
  const event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH!, 'utf8'));
  const repository = `${env.GITHUB_API_URL ?? 'https://api.github.com'}/repos/${env.GITHUB_REPOSITORY}`;
  const ask = async (path: string) => {
    const response = await fetchImpl(`${repository}/${path}`, { headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${env.GITHUB_TOKEN}` } });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} to ${path}`);
    return response.json() as Promise<any>;
  };
  const number = event.pull_request.number;
  const pull = await ask(`pulls/${number}`);
  // A dependency bot has no card and no builder to run one.
  if (pull.user?.type === 'Bot') return 0;
  const files: OwnFile[] = [];
  for (let page = 1; ; page += 1) {
    const found: OwnFile[] = await ask(`pulls/${number}/files?per_page=100&page=${page}`);
    files.push(...found);
    if (found.length < 100) break;
  }
  const compare = async (range: string) => {
    const found = await ask(`compare/${range}`);
    // GitHub lists at most 300, so a longer list may hide a change to the app.
    if ((found.files?.length ?? 0) >= 300) throw new Error(`Too much changed in ${range} to tell; run it again`);
    return { base: found.merge_base_commit?.sha as string, files: (found.files ?? []) as OwnFile[] };
  };
  const problems = await runProblems({
    card: cardIn(pull.title, pull.head.ref),
    files: pathsOf(files),
    read: path => readFile(`${root}/${path}`, 'utf8').catch(() => null),
    changedSince: async commit => {
      // Against the branch by name, which is main as it is now, so that a merge of main adds nothing.
      const atRun = await compare(`${pull.base.ref}...${commit}`);
      const now = await compare(`${pull.base.ref}...${pull.head.sha}`);
      const main = atRun.base === now.base ? [] : pathsOf((await compare(`${atRun.base}...${now.base}`)).files);
      return ownChangedSince(atRun.files, now.files, main);
    },
  });
  if (!problems.length) {
    say('Card runs: complete.');
    return 0;
  }
  say('::error title=Card runs::A product change needs the card’s real case run on the live site and on the change. scripts/card-run.ts says how.');
  for (const problem of problems) say(`  ${problem}`);
  return 1;
}
