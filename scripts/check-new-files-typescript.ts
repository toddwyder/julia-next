// New and changed source is TypeScript. A JavaScript file under app/, lib/, scripts/ or browser-tests/ that
// differs from the base branch fails until it is renamed to .ts or .tsx and typed.
// Node runs this file as it is. CI runs it through static-checks.test.ts.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ALLOWLIST = 'scripts/typescript-allowlist.txt';

const JAVASCRIPT_SOURCE = /^(?:app|lib|scripts|browser-tests)\/.*\.(?:js|jsx|mjs|cjs)$/;

function git(root: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

/** Each line is a path, whitespace, and why that file has to stay JavaScript. */
function readAllowlist(root: string): { allowed: Set<string>; unexplained: string[] } {
  const allowed = new Set<string>();
  const unexplained: string[] = [];
  const file = join(root, ALLOWLIST);
  const lines = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : [];
  for (const line of lines.map(text => text.trim()).filter(text => text && !text.startsWith('#'))) {
    const [path, ...reason] = line.split(/\s+/);
    if (reason.length) allowed.add(path);
    else unexplained.push(path);
  }
  return { allowed, unexplained };
}

/**
 * Added or modified since the branch left `base`, committed or not. Renames are read as a
 * delete and an add, so a .js file renamed to .ts passes and one renamed to another
 * JavaScript name does not.
 */
function changedFiles(root: string, base: string): string[] {
  const fork = git(root, 'merge-base', base, 'HEAD').trim();
  const tracked = git(root, 'diff', '--name-only', '--no-renames', '--diff-filter=d', '-z', fork);
  const untracked = git(root, 'ls-files', '--others', '--exclude-standard', '-z');
  return [...new Set(`${tracked}${untracked}`.split('\0').filter(Boolean))].sort();
}

export function checkNewFilesTypescript(root: string, base: string): string[] {
  const { allowed, unexplained } = readAllowlist(root);
  return [
    ...unexplained.map(path => `${ALLOWLIST}: ${path} has no reason on its line`),
    ...changedFiles(root, base)
      .filter(path => JAVASCRIPT_SOURCE.test(path) && !allowed.has(path))
      .map(path => `${path}: changed source must be TypeScript; rename it to .ts or .tsx and type it, or list it in ${ALLOWLIST} with a reason`),
  ];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(process.argv[2] ?? '.');
  // GitHub names a pull request's base branch; everywhere else the base is main.
  const base = `origin/${process.env.GITHUB_BASE_REF || 'main'}`;
  try {
    const failures = checkNewFilesTypescript(root, base);
    if (failures.length) {
      console.error(failures.join('\n'));
      process.exitCode = 1;
    } else {
      console.log(`Every source file changed since ${base} is TypeScript or listed with a reason.`);
    }
  } catch (error) {
    console.error(`Could not compare with ${base}: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
