// The test site's Vercel login (JUL-511), kept in a config folder of its own so that it is never
// the server's default login. A login session sees the whole account.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const LOGIN_FOLDER = join(homedir(), '.local/state/julia-secrets/vercel-test-site');

export const loggedIn = () => existsSync(join(LOGIN_FOLDER, 'auth.json'));

/** Runs the Vercel CLI on that login. A secret goes in `input`, never in `args`. */
export function vercel(args: string[], { input, cwd, env }: { input?: string; cwd?: string; env?: Record<string, string> } = {}): string {
  mkdirSync(LOGIN_FOLDER, { recursive: true, mode: 0o700 });
  return execFileSync('vercel', [...args, '--global-config', LOGIN_FOLDER], {
    input, cwd, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 600_000, maxBuffer: 20_000_000, stdio: ['pipe', 'pipe', 'pipe'],
  });
}
