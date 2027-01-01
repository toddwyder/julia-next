// Runs scripts/keep/helper.py in the sync's own Python environment (scripts/install-keep-sync.ts).
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const KEEP_HOME = join(homedir(), '.local', 'share', 'julia-keep-sync');
export const PYTHON = join(KEEP_HOME, 'venv', 'bin', 'python');
const HELPER = join(import.meta.dirname, 'keep', 'helper.py');

/**
 * What went wrong, as the events name it. Only a person can put three of them right:
 * `never-signed-in`, where no sign-in was ever kept, `not-signed-in`, where the one that was kept is
 * gone, and `rejected`, where Google refused the one there is.
 */
export type KeepProblem = 'never-signed-in' | 'not-signed-in' | 'rejected' | 'list-not-found' | 'unguarded' | 'failed';
export class KeepError extends Error {
  problem: KeepProblem;
  constructor(problem: KeepProblem) {
    super(`Google Keep: ${problem}`);
    this.problem = problem;
  }
}

/** Google wants a device id that stays the same from one sign-in to the next. */
export const deviceFor = (email: string) => createHash('sha256').update(`julia-keep:${email}`).digest('hex').slice(0, 16);

export function askKeep<Answer>(request: Record<string, unknown>): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const helper = spawn(PYTHON, [HELPER], { stdio: ['pipe', 'pipe', 'inherit'], timeout: 60_000 });
    let out = '';
    helper.stdout.on('data', chunk => { out += chunk; });
    helper.on('error', () => reject(new KeepError('failed')));
    helper.on('close', () => {
      let answer: { error?: KeepProblem };
      try {
        answer = JSON.parse(out);
      } catch {
        return reject(new KeepError('failed'));
      }
      if (answer.error) reject(new KeepError(answer.error));
      else resolve(answer as Answer);
    });
    // A helper that dies early closes its input; the close above says so.
    helper.stdin.on('error', () => {});
    helper.stdin.end(JSON.stringify(request));
  });
}
