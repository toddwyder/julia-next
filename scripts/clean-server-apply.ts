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

/** A clean that is written down: a run that throws is failed, one that is killed is left unfinished. */
async function recorded<Space>(mode: Mode, { state, clean, report }: Steps<Space>): Promise<number> {
  const file = join(state, 'cleaner.json');
  const run: CleanerRun = { startedAt: Date.now(), mode };
  writeJson(file, run);
  try {
    const result = clean();
    for (const { path, why } of result.removed) logEvent(state, `removed ${path} (${why})`);
    for (const line of [...result.refused, ...result.needsHuman]) logEvent(state, `kept ${line}`);
    const error = result.failed[0] ?? result.unreadable[0];
    writeJson(file, { ...run, finishedAt: Date.now(), exit: result.exit, error });
    logEvent(state, `clean-finished exit=${result.exit} removed=${result.removed.length}${error ? ` error: ${error}` : ''}`);
    if (error) await report(result.failed.length ? 'not-removed' : 'unreadable');
    return exitFor(mode, result.exit);
  } catch (error) {
    writeJson(file, { ...run, finishedAt: Date.now(), exit: 2, error: (error as Error).message });
    logEvent(state, `clean-failed: ${(error as Error).message}`);
    await report('threw');
    throw error;
  }
}

export async function applyAndRecord<Space>(mode: Mode, steps: Steps<Space>): Promise<number> {
  const start = steps.space();
  const exit = await recorded(mode, steps);
  steps.printSpace(start);
  return exit;
}
