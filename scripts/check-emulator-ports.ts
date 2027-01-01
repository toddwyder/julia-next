// A port written into the test path makes two runs on one machine collide: each
// run picks its own (lib/firebase-emulators.ts). firebase.json alone names ports,
// for running the emulators by hand.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const TEST_PATH = ['app', 'lib', 'scripts', 'browser-tests', '.agents/skills/verify-julia', 'package.json'];
// firebase-tools' own defaults for the hub, the log and Firestore's websocket.
const DEFAULTS = [4400, 4500, 9150];
const SOURCE = /\.(?:[cm]?[jt]sx?|json)$/;
const SKIPPED = new Set(['scripts/check-emulator-ports.ts', 'scripts/check-emulator-ports.test.ts']);

export function checkEmulatorPorts(root: string): string[] {
  const { emulators } = JSON.parse(readFileSync(join(root, 'firebase.json'), 'utf8'));
  const ports = [emulators.auth.port, emulators.firestore.port, ...DEFAULTS];
  const fixed = new RegExp(`(?<![\\w.-])(?:${ports.join('|')})(?![\\w.-])`);
  const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', ...TEST_PATH], { cwd: root, encoding: 'utf8' })
    .split('\0').filter(path => SOURCE.test(path) && !SKIPPED.has(path));
  return files.flatMap(path => {
    let text: string;
    try { text = readFileSync(join(root, path), 'utf8'); } catch { return []; }
    return text.split('\n').flatMap((line, index) =>
      fixed.test(line) ? [`${path}:${index + 1}: a fixed emulator port; read the run's address from the environment`] : []);
  });
}
