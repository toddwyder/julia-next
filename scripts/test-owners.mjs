// TRIAL, never merge (JUL-536): does e2e tap and swipe in Chrome on an emulated Android phone?
// The workflow is unchanged, so the package-tests job is borrowed through this file.
import { execFileSync } from 'node:child_process';

const run = (command, args) => execFileSync(command, args, { stdio: 'inherit' });
if (process.env.GITHUB_JOB === 'package-tests') {
  if (process.argv.includes('--install')) run('pnpm', ['install', '--frozen-lockfile']);
  if (process.argv.includes('--run')) run('timeout', ['--signal=TERM', '--kill-after=30s', '20m', 'bash', 'trial/run.sh']);
} else {
  console.log('TRIAL branch: nothing runs in this job.');
}
