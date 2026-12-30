// `pnpm ready-for-todd JUL-n` says "ready for Todd" exactly when everything `pnpm close-card` asks for
// is there except Todd's own "UAT passed". It is close-card's own judgement.
//   pnpm ready-for-todd JUL-n                  check
//   pnpm ready-for-todd JUL-n --post <file>    check, post the file as the card's "## UAT steps" and
//                                              move the card to UAT. Refused while the check fails.
// That is the only way a card goes to Todd. `pnpm uat-due` lists a card in UAT that fails the check.
//
// The Proof of the card's newest merged pull request names each line of the frozen done list:
//   ### Done list
//   - 1: /full/path/shot.png
//   - 2: Only Todd can show this: it needs his own phone's Share menu.
// The pictures are lines of "### Evidence". The reviewer opens each one and says so in "## Proof review":
//   ### Line by line
//   - 1: Yes, shot.png shows the line on the live site.
//   ### Are these real recipes?
//   Yes
//
// Exit 0: ready (and posted). 1: refused. 2: could not check or could not write.
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { assess, realDeps, type Deps } from './close-card.ts';
import { PRODUCT, uatProblems, uatState } from './uat-plan.ts';

/** Why a card may not be in Todd's hands. Before the steps are posted, their absence is not a reason. */
export async function readiness(card: string, deps: Deps, posting = false) {
  const assessed = await assess(card, deps);
  const { found, problems } = assessed;
  if (!posting && found.labels.includes(PRODUCT) && !uatState(found.comments).stepsAt) problems.push(...uatProblems(found));
  return assessed;
}

export async function run(args: string[], deps: Deps): Promise<number> {
  const [first = '', flag, file, extra] = args.filter(arg => arg !== '--');
  const card = first.toUpperCase();
  if (!/^JUL-\d+$/.test(card) || (flag && (flag !== '--post' || !file)) || extra) {
    deps.say('usage: pnpm ready-for-todd JUL-n [--post <file that begins "## UAT steps">]');
    return 2;
  }
  try {
    const steps = file ? await readFile(file, 'utf8') : null;
    if (steps !== null && !uatState([{ body: steps, createdAt: new Date().toISOString(), userId: null }]).stepsAt) {
      deps.say(`${file} does not begin "## UAT steps".`);
      return 2;
    }
    const { problems, onlyTodd, linear, found, pull } = await readiness(card, deps, steps !== null);
    if (problems.length) {
      deps.say(`NOT READY FOR TODD  ${card}${pull ? `  pull request #${pull.number}` : ''}`);
      for (const problem of problems) deps.say(`  ${problem}`);
      return 1;
    }
    if (steps !== null) {
      const uat = found.states.find(state => state.name === 'UAT');
      if (!uat) throw new Error('Linear has no state named UAT');
      if (!found.comments.some(one => one.body.trim() === steps.trim())) await linear.comment(found.id, steps);
      await linear.move(found.id, uat.id);
    }
    deps.say(`READY FOR TODD  ${card}  pull request #${pull!.number}${steps === null ? '' : '  (steps posted, card in UAT)'}`);
    for (const line of onlyTodd) deps.say(`  Only Todd can show ${line}`);
    return 0;
  } catch (error) {
    deps.say(`COULD NOT CHECK  ${(error as Error).message}`);
    return 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await run(process.argv.slice(2), realDeps);
}
