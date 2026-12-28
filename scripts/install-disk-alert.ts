// `pnpm install-disk-alert` sets up the disk alert as a systemd user timer, run every 15 minutes.
// It needs no sudo. Safe to run again: a file is written only when its content changed.
//
// The alert is copied to ~/.local/share/julia-disk-alert, so that it runs whatever branch the
// checkout is on, and with no checkout at all. Run this again after the alert changes;
// `pnpm clean-server --check` says when the copy is old.
//
// To take it away: systemctl --user disable --now julia-disk-alert.timer
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const UNIT = 'julia-disk-alert';
export const COPIED = ['disk-alert.ts', 'disk-alert-plan.ts', 'disk-state.ts'];
export const appDir = (home: string) => join(home, '.local', 'share', UNIT);

export function units(node: string): Record<string, string> {
  return {
    [`${UNIT}.service`]: `[Unit]
Description=Tell Todd's phone when the server disk is filling up (julia-next scripts/disk-alert.ts)

[Service]
Type=oneshot
ExecStart=${node} %h/.local/share/${UNIT}/disk-alert.ts
MemoryMax=256M
TimeoutStartSec=2min
`,
    [`${UNIT}.timer`]: `[Unit]
Description=Check the server disk every 15 minutes

[Timer]
OnCalendar=*:0/15
Persistent=true

[Install]
WantedBy=timers.target
`,
  };
}

export type Install = { home: string; source: string; node: string; systemctl: (...args: string[]) => void };

const read = (path: string) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
};

export function wanted({ home, source, node }: Omit<Install, 'systemctl'>): [path: string, content: string][] {
  const app = appDir(home);
  return [
    ...COPIED.map((name): [string, string] => [join(app, name), readFileSync(join(source, name), 'utf8')]),
    [join(app, 'package.json'), '{ "type": "module" }\n'],
    ...Object.entries(units(node)).map(([name, content]): [string, string] => [join(home, '.config', 'systemd', 'user', name), content]),
  ];
}

export const outOfDate = (options: Omit<Install, 'systemctl'>) => wanted(options).filter(([path, content]) => read(path) !== content).map(([path]) => path);

export function install(options: Install): string[] {
  const written = outOfDate(options);
  for (const [path, content] of wanted(options)) {
    if (!written.includes(path)) continue;
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, content);
  }
  options.systemctl('daemon-reload');
  options.systemctl('enable', '--now', `${UNIT}.timer`);
  return written;
}

/** `/usr/bin/node` on the server is older and cannot run TypeScript. */
export const NODE = '/usr/local/bin/node';

if (import.meta.main) {
  const written = install({
    home: homedir(), source: import.meta.dirname, node: NODE,
    systemctl: (...args) => { execFileSync('systemctl', ['--user', ...args], { stdio: 'inherit' }); },
  });
  console.log(written.length ? `wrote ${written.join(', ')}` : 'already up to date');
  console.log(`enabled ${UNIT}.timer`);
}
