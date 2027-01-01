// `pnpm uat-due` lists the cards in Linear's UAT state that need something.
//   NOT READY        it fails `pnpm ready-for-todd` (scripts/ready-for-todd.ts)
//   NO UAT STEPS     nobody has commented "## UAT steps", so Todd cannot test it
//   WAITING ON TODD  the steps are over 24 hours old with no "UAT passed" from Todd
//
// Exit 0: nothing is due. 1: a card is not ready or has no steps. 3: only reminders. 2: Linear could not be read.
// `scripts/linear-access.ts` says how Linear is reached.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { realDeps, type Linear } from './close-card.ts';
import { redact } from './observe-plan.ts';
import { secrets } from './observe-read.ts';
import { readiness } from './ready-for-todd.ts';
import { uatState } from './uat-plan.ts';

export type Deps = {
  linear(): Promise<Pick<Linear, 'card' | 'inState'>>;
  /** Why `pnpm ready-for-todd` refuses the card, but for missing steps, which have their own line. */
  problems(card: string): Promise<string[]>;
  now(): number;
  say(line: string): void;
};

export async function run(deps: Deps): Promise<number> {
  try {
    const linear = await deps.linear();
    const unready: string[] = [];
    const missing: string[] = [];
    const waiting: string[] = [];
    for (const identifier of await linear.inState('UAT')) {
      const card = await linear.card(identifier);
      const { stepsAt, passed } = uatState(card.comments);
      const problems = await deps.problems(identifier);
      if (problems.length) unready.push(`NOT READY  ${identifier}  ${card.title}  (${problems.length} problem(s): pnpm ready-for-todd ${identifier})`);
      if (!stepsAt) missing.push(`NO UAT STEPS  ${identifier}  ${card.title}`);
      else if (!passed && !problems.length) {
        const hours = (deps.now() - Date.parse(stepsAt)) / 3_600_000;
        if (hours > 24) waiting.push(`WAITING ON TODD  ${identifier}  ${card.title}  (steps posted ${Math.floor(hours)} hours ago)`);
      }
    }
    for (const line of [...unready, ...missing, ...waiting]) deps.say(line);
    deps.say(`${unready.length} UAT card(s) not ready for Todd, ${missing.length} without steps, ${waiting.length} waiting on Todd over 24 hours.`);
    return unready.length || missing.length ? 1 : waiting.length ? 3 : 0;
  } catch (error) {
    deps.say(`COULD NOT READ LINEAR  ${(error as Error).message}`);
    return 2;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await run({
    linear: realDeps.linear,
    problems: async card => {
      const { old, problems } = await readiness(card, realDeps, true);
      // Judged by the rule it started under, which this list does not run.
      if (old) console.log(`OLD RULE  ${old}`);
      return problems;
    },
    now: Date.now,
    say: line => console.log(redact(line, secrets)),
  });
}
