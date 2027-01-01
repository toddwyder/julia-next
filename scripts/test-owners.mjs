// TRIAL branch only, never merged: the package-tests job runs the phone trial and nothing else.
import { execFileSync } from 'node:child_process';
const run = (command, args) => execFileSync(command, args, { stdio: 'inherit' });
if (process.env.GITHUB_JOB === 'package-tests') {
  if (process.argv.includes('--install')) run('pnpm', ['install', '--frozen-lockfile']);
  if (process.argv.includes('--run')) run('timeout', ['--signal=TERM', '--kill-after=30s', '25m', 'bash', 'trial/run.sh']);
} else {
  console.log('TRIAL branch: nothing runs in this job.');
}
