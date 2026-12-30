// `pnpm install-free-slot` puts the end-of-turn check (scripts/free-slot.ts) into both Claude
// settings files on this server, and takes out every call to the step gates, which were removed on
// purpose on 23 Dec (the `home` repository, commit f07f4e1) from one file only. Every other hook is
// left as it is. Run it again at any time; the file before a change is kept beside it.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The script the dead entry calls. */
const DEAD = 'scripts/step-gates/hook.mjs';
const OURS = 'scripts/free-slot-hook.ts';

type Hook = { type: string; command?: string; timeout?: number };
type Settings = { hooks?: Record<string, { matcher?: string; hooks: Hook[] }[]>; [key: string]: unknown };

/** The settings without the dead entry, and with `command` run at the end of a turn when it is given. */
export function withHook(settings: Settings, command: string | null): Settings {
  const hooks = Object.fromEntries(Object.entries(settings.hooks ?? {}).flatMap(([event, groups]) => {
    const kept = groups
      .map(group => ({ ...group, hooks: group.hooks.filter(hook => !hook.command?.includes(DEAD) && !(command && hook.command?.includes(OURS))) }))
      .filter(group => group.hooks.length);
    return kept.length ? [[event, kept]] : [];
  }));
  if (command) hooks.Stop = [...hooks.Stop ?? [], { hooks: [{ type: 'command', command, timeout: 120 }] }];
  return { ...settings, hooks };
}

async function main() {
  const main = dirname(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: import.meta.dirname, encoding: 'utf8' }).trim());
  const script = join(main, OURS);
  const command = existsSync(script) ? `node '${script}' || true` : null;
  if (!command) console.log(`${script} is not in the main checkout yet: only the dead entry is taken out. Run this again after the merge and a pull.`);
  for (const folder of ['.claude', '.claude-backup']) {
    const file = join(homedir(), folder, 'settings.json');
    if (!existsSync(file)) continue;
    const before = await readFile(file, 'utf8');
    const after = `${JSON.stringify(withHook(JSON.parse(before) as Settings, command), null, 2)}\n`;
    if (JSON.stringify(JSON.parse(before)) === JSON.stringify(JSON.parse(after))) {
      console.log(`${file}: nothing to change.`);
      continue;
    }
    await copyFile(file, `${file}.before-free-slot`);
    await writeFile(`${file}.tmp`, after);
    await rename(`${file}.tmp`, file);
    console.log(`${file}: written. The one before is ${file}.before-free-slot.`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
