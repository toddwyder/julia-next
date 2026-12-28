// One clean from a given set of folders: list, remove if asked, and say what happened.
import { size, type Mode } from './clean-server-plan.ts';
import { record, type Recorded } from './clean-server-record.ts';
import { apply, plan, type Config } from './clean-server-run.ts';

export const section = (title: string, lines: string[]) => {
  if (lines.length) console.log(`\n${title}:\n${lines.map(line => `  ${line}`).join('\n')}`);
};

/** 2: something could not be read or removed. 1: something waits for a person. */
export function clean(config: Config, { apply: applying }: { apply: boolean }): Recorded {
  const planned = plan(config);
  console.log(applying ? 'Listed for removal:' : 'Would remove:');
  for (const target of planned.targets) console.log(`  ${target.bytes ? size(target.bytes) : '-'}  ${target.path} (${target.age}, ${target.worktree ? 'worktree: ' : ''}${target.why})`);
  console.log(`Total: ${planned.targets.length} item(s), about ${size(planned.targets.reduce((sum, target) => sum + target.bytes, 0))}`);
  const result = applying ? apply(config, planned) : { ...planned, removed: [], failed: [] };
  section('Kept', result.refused);
  section('Needs a human', result.needsHuman);
  section('Could not read', result.unreadable);
  section('FAILED', result.failed);
  return { ...result, exit: result.unreadable.length || result.failed.length ? 2 : result.needsHuman.length ? 1 : 0 };
}

/** After a merge, what waits for a person is not a failure of the merge; a clean that failed is. */
export const exitFor = (mode: Mode, exit: number) => (mode === 'after-merge' && exit === 1 ? 0 : exit);

/** `--apply` and `--after-merge`: cleans, writes it down, and says what the command should exit with. */
export function applyAndRecord(config: Config, mode: Mode, run: Omit<Parameters<typeof record>[0], 'mode'>) {
  const { exit, freed } = record({ ...run, mode }, () => clean(config, { apply: true }));
  return { exit: exitFor(mode, exit), freed };
}
