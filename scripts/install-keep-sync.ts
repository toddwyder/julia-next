// `pnpm install-keep-sync` sets up the Google Keep sync (scripts/keep-sync.ts) on this server: the
// Python library it needs, and a systemd user service that runs it from this checkout. It needs no
// sudo and is safe to run again, which also restarts the sync.
//
// To take it away: systemctl --user disable --now julia-keep-sync.service
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

import { KEEP_HOME, PYTHON } from './keep-helper.ts';

const UNIT = 'julia-keep-sync';
/** `/usr/bin/node` on the server is older and cannot run TypeScript. */
const NODE = '/usr/local/bin/node';
const checkout = resolve(import.meta.dirname, '..');
const units = join(homedir(), '.config', 'systemd', 'user');
const run = (command: string, args: string[]) => execFileSync(command, args, { stdio: 'inherit' });

for (const folder of [KEEP_HOME, units]) mkdirSync(folder, { recursive: true });
run('python3', ['-m', 'venv', join(KEEP_HOME, 'venv')]);
run(PYTHON, ['-m', 'pip', 'install', '--quiet', '--no-deps', '-r', join(import.meta.dirname, 'keep', 'requirements.txt')]);
// RuntimeMaxSec restarts it twice a day, so that a changed token or checkout is picked up.
writeFileSync(join(units, `${UNIT}.service`), `[Unit]
Description=Put what was said to Google on Julia's shopping list (julia-next scripts/keep-sync.ts)

[Service]
WorkingDirectory=${checkout}
Environment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=${NODE} scripts/keep-sync.ts
Restart=always
RestartSec=5min
RuntimeMaxSec=12h
MemoryMax=384M

[Install]
WantedBy=default.target
`);
for (const args of [['daemon-reload'], ['enable', `${UNIT}.service`], ['restart', `${UNIT}.service`]]) run('systemctl', ['--user', ...args]);
console.log(`enabled ${UNIT}.service, running from ${checkout}`);
