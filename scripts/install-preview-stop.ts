// `pnpm install-preview-stop` puts a pre-push hook in this server's shared Git hooks folder, which
// every Julia checkout uses. A push that would start a preview of julia-next asks
// scripts/preview-stop.ts first. It needs no sudo and is safe to run again.
//
// The hook runs the script of the main checkout, so that it is the same whatever branch is pushed.
// To take it away: delete the `pre-push` file it names.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** `/usr/bin/node` on the server is older and cannot run TypeScript. */
const NODE = '/usr/local/bin/node';
const MARK = '# julia preview stop (scripts/install-preview-stop.ts)';

/** The hook: it asks `script` about preview branches of julia-next, and leaves every other push. */
export const hook = (script: string, node = NODE) => `#!/bin/sh
${MARK}
pushed=$(cat)
case "$2" in
  *toddwyder/julia-next*)
    # A deletion (an all-zero commit) starts no deployment.
    starting=$(printf '%s\\n' "$pushed" | awk '$2 !~ /^0+$/ && ($3 ~ /^refs\\/heads\\/preview\\// || $3 == "refs/heads/temp-live-check") { print $3 }')
    if [ -n "$starting" ]; then
      '${node}' '${script}' "a push to" $starting >&2 || exit 1
    fi ;;
esac
own="$(git rev-parse --git-common-dir)/hooks/pre-push"
if [ -x "$own" ] && ! [ "$own" -ef "$0" ]; then
  printf '%s\\n' "$pushed" | "$own" "$@" || exit 1
fi
exit 0
`;

export function install(folder: string, script: string, node = NODE): string {
  const file = join(folder, 'pre-push');
  if (existsSync(file) && !readFileSync(file, 'utf8').includes(MARK)) {
    throw new Error(`${file} is another hook; it was left as it is`);
  }
  writeFileSync(file, hook(script, node));
  chmodSync(file, 0o755);
  return file;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: import.meta.dirname, encoding: 'utf8' }).trim();
  const script = join(dirname(common), 'scripts/preview-stop.ts');
  console.log(`installed ${install(join(homedir(), '.config/git/julia-hooks'), script)}, which runs ${script}`);
}
