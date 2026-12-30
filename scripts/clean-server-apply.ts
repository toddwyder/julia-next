// One `pnpm clean-server --apply`: written to `cleaner.json` and `events.log`, measured before and
// after, and reported if it fails. What it cleans and how it is measured are passed in.
import { join } from 'node:path';

import { exitFor, type Mode } from './clean-server-plan.ts';
import type { CleanFailure } from './clean-server-report.ts';
import { logEvent, writeJson, type CleanerRun } from './disk-state.ts';

export type Cleaned = {
  exit: number; removed: { path: string; why: string }[];
  refused: string[]; needsHuman: string[]; failed: string[]; unreadable: string[];
};
export type Steps<Space> = {
  state: string;
  space: () => Space;
  printSpace: (before: Space) => void;
  clean: () => Cleaned;
  report: (code: CleanFailure) => Promise<void>;
};

async function recorded<Space>(mode: Mode, run: CleanerRun, { state, clean, report }: Steps<Space>): Promise<number> {
  const file = join(state, 'cleaner.json');
  writeJson(file, run);
  const result = clean();
  for (const { path, why } of result.removed) logEvent(state, `removed ${path} (${why})`);
  for (const line of [...result.refused, ...result.needsHuman]) logEvent(state, `kept ${line}`);
  const error = result.failed[0] ?? result.unreadable[0];
  writeJson(file, { ...run, finishedAt: Date.now(), exit: result.exit, error });
  logEvent(state, `clean-finished exit=${result.exit} removed=${result.removed.length}${error ? ` error: ${error}` : ''}`);
  if (error) await report(result.failed.length ? 'not-removed' : 'unreadable');
  return exitFor(mode, result.exit);
}

/**
 * A clean that is written down and measured. Whatever throws, from the first measurement to the
 * last, is reported; then it is written down as failed, which the state folder itself may refuse.
 * A run that is killed is left unfinished.
 */
export async function applyAndRecord<Space>(mode: Mode, steps: Steps<Space>): Promise<number> {
  const run: CleanerRun = { startedAt: Date.now(), mode };
  try {
    const start = steps.space();
    const exit = await recorded(mode, run, steps);
    steps.printSpace(start);
    return exit;
  } catch (error) {
    await steps.report('threw');
    try {
      writeJson(join(steps.state, 'cleaner.json'), { ...run, finishedAt: Date.now(), exit: 2, error: (error as Error).message });
      logEvent(steps.state, `clean-failed: ${(error as Error).message}`);
    } catch (unwritten) {
      console.log(`Could not write down the failure: ${(unwritten as Error).message}`);
    }
    throw error;
  }
}
