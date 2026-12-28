// `pnpm install-disk-alert` sets up the disk alert as a systemd user timer, run every 15 minutes.
// It needs no sudo. Safe to run again: a file is written only when its content changed. It also adds
// one crontab line, which tells the phone if the timer stops; other lines are left as they are.
//
// The alert is copied to ~/.local/share/julia-disk-alert, so that it runs whatever branch the
// checkout is on, and with no checkout at all. Run this again after the alert changes;
// `pnpm clean-server --check` says when the copy is old.
//
// To take it away: systemctl --user disable --now julia-disk-alert.timer, and `crontab -e` to delete
// the line that ends in julia-disk-watchdog.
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

export type Crontab = { read: () => string; write: (text: string) => void };
export type Install = { home: string; source: string; node: string; systemctl: (...args: string[]) => void; crontab: Crontab };

const MARK = '# julia-disk-watchdog';

export const cronLine = (home: string, node: string) => `7,37 * * * * ${node} ${join(appDir(home), 'disk-alert.ts')} --watchdog >/dev/null 2>&1 ${MARK}`;

/** The crontab with our one line in it and every other line as it was. */
export function withWatchdog(current: string, line: string): string {
  const others = current.split('\n').filter(entry => !entry.endsWith(MARK));
  while (others.at(-1) === '') others.pop();
  return `${[...others, line].join('\n')}\n`;
}

/** An empty crontab only when `crontab` says there is none: writing over one that was not read would lose it. */
export const crontab: Crontab = {
  read: () => {
    try {
      return execFileSync('crontab', ['-l'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      if (/no crontab for/.test(String((error as { stderr?: unknown }).stderr))) return '';
      throw error;
    }
  },
  write: text => { execFileSync('crontab', ['-'], { input: text }); },
};

const read = (path: string) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
};

export function wanted({ home, source, node }: Pick<Install, 'home' | 'source' | 'node'>): [path: string, content: string][] {
  const app = appDir(home);
  return [
    ...COPIED.map((name): [string, string] => [join(app, name), readFileSync(join(source, name), 'utf8')]),
    [join(app, 'package.json'), '{ "type": "module" }\n'],
    ...Object.entries(units(node)).map(([name, content]): [string, string] => [join(home, '.config', 'systemd', 'user', name), content]),
  ];
}

export function outOfDate(options: Omit<Install, 'systemctl'>): string[] {
  const files = wanted(options).filter(([path, content]) => read(path) !== content).map(([path]) => path);
  const table = options.crontab.read();
  return table === withWatchdog(table, cronLine(options.home, options.node)) ? files : [...files, 'crontab'];
}

export function install(options: Install): string[] {
  const written = outOfDate(options);
  for (const [path, content] of wanted(options)) {
    if (!written.includes(path)) continue;
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, content);
  }
  if (written.includes('crontab')) options.crontab.write(withWatchdog(options.crontab.read(), cronLine(options.home, options.node)));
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
    crontab,
  });
  console.log(written.length ? `wrote ${written.join(', ')}` : 'already up to date');
  console.log(`enabled ${UNIT}.timer`);
}
