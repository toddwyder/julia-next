// A closed card's saved runs have no reader left. `pnpm live-check --card` removes them as it saves
// another card's run, so the removal lands with that card's pull request.
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

import { cardIn, RUNS } from './card-run-plan.ts';
import { linearClient } from './close-card.ts';

type Pull = { title: string; headRefName: string; files: { path: string }[] };
function real(root: string) {
  let linear: ReturnType<typeof linearClient> | undefined;
  return {
    state: async (card: string) => (await (await (linear ??= linearClient())).card(card)).state,
    pulls: async (): Promise<Pull[]> => JSON.parse(execFileSync('gh', ['pr', 'list', '--state', 'open', '--limit', '200', '--json', 'title,headRefName,files'], { cwd: root, encoding: 'utf8', timeout: 30_000 })),
  };
}

export async function removeClosedRuns(root: string, current: string, say: (line: string) => void, { state, pulls } = real(root)) {
  const closed: string[] = [];
  try {
    const open = (await pulls()).flatMap(pull => [cardIn(pull.title, pull.headRefName), ...pull.files.map(file => file.path.startsWith(`${RUNS}/`) ? file.path.split('/')[2] : null)]);
    for (const card of readdirSync(join(root, RUNS))) if (card !== current && !open.includes(card) && await state(card) === 'completed') closed.push(card);
    if (!closed.length) return;
    execFileSync('git', ['rm', '-rq', '--ignore-unmatch', ...closed.map(card => `${RUNS}/${card}`)], { cwd: root, stdio: 'pipe' });
  } catch (error) {
    return say(`Closed cards’ saved runs were left: ${(error as Error).message.split('\n')[0]}`);
  }
  say(`Removed the saved runs of closed cards (${closed.join(', ')}), staged: commit them with this run.`);
}
