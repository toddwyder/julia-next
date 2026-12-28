// `pnpm clean-server` looks after the shared server's disk.
//
//   pnpm clean-server                        list what would be removed, and what needs a person. Writes nothing.
//   pnpm clean-server --apply                remove the listed items
//   pnpm clean-server --apply --after-merge  the same, run after every merge: ends 0 unless the clean itself failed
//   pnpm clean-server --check                ends 1 if the disk is too full, something is overdue for a
//                                            person, or the disk alert has stopped
//
// It removes, after 2 days untouched: verify-julia run folders that no run.json names, and worktrees under the T3
// worktree folder that hold nothing else and whose commits GitHub shows it has: every commit its
// HEAD reflog and ORIG_HEAD name, and either a branch whose merged or closed pull request ends at
// its HEAD, or a detached HEAD on GitHub's main, in a pull request or at a branch tip.
// `clean-server-scratch.ts` says what else it removes and when. Everything else is only listed.
// It ends 1 when something needs a person (with --check, only for lines older than 3 days, or a disk
// over 85% full or under 10 GB free) and 2 when it could not read what it needed.
//
// Every `--apply` leaves what it did in `~/.local/state/julia-disk`: `cleaner.json` for the last run
// and `events.log`, one line for the start, the end, and each thing removed or kept and why. The disk
// alert, `disk-alert.ts`, reads it and tells Todd's phone when a run failed.
//
// This file only starts it, and imports nothing that can fail to load: a clean that could not start
// is written down too.
import { stateDir, startupFailed } from './disk-state.ts';

const args = process.argv.slice(2);
try {
  const { parseArgs } = await import('./clean-server-plan.ts');
  const mode = parseArgs(args);
  const { main } = await import('./clean-server-cli.ts');
  process.exitCode = main(mode);
} catch (error) {
  console.error(`CLEAN FAILED: ${error instanceof Error ? error.message : String(error)}`);
  if (args.includes('--apply') || args.includes('--after-merge')) startupFailed(stateDir(), args.join(' '), error);
  process.exitCode = 2;
}
