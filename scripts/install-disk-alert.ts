// `pnpm install-disk-alert` sets up the disk alert as a systemd user timer, run every 15 minutes.
// It needs no sudo and is safe to run again.
//
// The alert is copied to ~/.local/share/julia-disk-alert, so that it runs whatever branch the
// checkout is on, and with no checkout at all. Run this again after the alert changes.
//
// To take it away: systemctl --user disable --now julia-disk-alert.timer
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const UNIT = 'julia-disk-alert';
/** `/usr/bin/node` on the server is older and cannot run TypeScript. */
const NODE = '/usr/local/bin/node';

const app = join(homedir(), '.local', 'share', UNIT);
const units = join(homedir(), '.config', 'systemd', 'user');
for (const folder of [app, units]) mkdirSync(folder, { recursive: true });
for (const name of ['disk-alert.ts', 'disk-state.ts']) copyFileSync(join(import.meta.dirname, name), join(app, name));
writeFileSync(join(app, 'package.json'), '{ "type": "module" }\n');
writeFileSync(join(units, `${UNIT}.service`), `[Unit]
Description=Tell Todd's phone when the server disk is filling up (julia-next scripts/disk-alert.ts)

[Service]
Type=oneshot
ExecStart=${NODE} %h/.local/share/${UNIT}/disk-alert.ts
MemoryMax=256M
TimeoutStartSec=2min
`);
writeFileSync(join(units, `${UNIT}.timer`), `[Unit]
Description=Check the server disk every 15 minutes

[Timer]
OnCalendar=*:0/15
Persistent=true

[Install]
WantedBy=timers.target
`);
for (const args of [['daemon-reload'], ['enable', '--now', `${UNIT}.timer`]]) execFileSync('systemctl', ['--user', ...args], { stdio: 'inherit' });
console.log(`enabled ${UNIT}.timer`);
