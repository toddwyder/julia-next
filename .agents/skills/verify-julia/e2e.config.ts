import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'e2e';
import { web } from '@e2e-dev/web';
import { useJuliaTmp } from '../../../scripts/julia-tmp.ts';
import { appServer, emulators, ownStack } from './stack.ts';
import { DEMO_ONLY } from './suite-parts.ts';

// Browser profiles go where the server's cleaner knows them for Julia's.
useJuliaTmp();

try {
  process.loadEnvFile?.('.env');
} catch {}

// JULIA_VERIFY_URL names an address that is already serving: a Vercel preview,
// or a local server launched elsewhere. Nothing is started for it, and the
// household suite stays out, because those tests write to Firebase. With no URL
// the runner starts its own Firebase emulators on free ports, then one Next dev
// server two levels up at the repository root wired to them, one worker, because
// the tests of one run share its household library.
const url = process.env.JULIA_VERIFY_URL;
const demo = process.env.JULIA_VERIFY_DEMO === '1';
const household = !demo && (process.env.JULIA_VERIFY_HOUSEHOLD === '1' || !url);

// A URL run is a card's proof of one build, so it names the commit the address
// must serve. Left unset, the deployment-identity test skips, and the card's
// report shows a feature with no passes at all. The commit is the one checked
// out here, which is the commit a preview of this work serves.
// JULIA_SMOKE_COMMIT overrides it for an address that should serve another commit.
if (url && !process.env.JULIA_SMOKE_COMMIT) {
  try {
    process.env.JULIA_SMOKE_COMMIT = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: fileURLToPath(new URL('../../..', import.meta.url)),
      encoding: 'utf8',
    }).trim();
  } catch {}
}

const stack = !url && !demo ? await ownStack() : undefined;

// One server serves one library: the household library from the emulators, or
// the synthetic demonstration library. So a household run takes every file
// except the three that drive the demonstration library, and a demonstration run
// (JULIA_VERIFY_DEMO=1, or any URL) takes the top level, which never reaches
// the household files; with no URL it takes tests/decisions too, though a whole
// demonstration run is only given DEMO_ONLY (run-e2e.ts).
const tests = household ? ['tests/**/*.e2e.ts', ...DEMO_ONLY.map(file => `!${file}`)]
  // A decision can be driven on both libraries. A deployed address has no stand-in AI.
  : url ? ['tests/*.e2e.ts'] : ['tests/*.e2e.ts', 'tests/decisions/*.e2e.ts'];

export default defineConfig({
  targets: [
    {
      engine: web(),
      app: url ? { url } : appServer(stack, { JULIA_PREVIEW_DEMO: demo ? '1' : '0' }),
    },
  ],
  ...(stack ? { services: { emulators: emulators(stack) } } : {}),
  tests,
  output: '.e2e',
  // GitHub's job keeps no files, so there nothing is recorded: nobody could open it, and every
  // test, passing ones too, paid to record it. A run elsewhere keeps its video and failure trace.
  video: process.env.CI ? 'off' : 'on',
  trace: process.env.CI ? 'off' : 'retain-on-failure',
  retries: 0,
  ...(stack ? { workers: 1 } : {}),
  // A local run's dev server compiles each page on first use, and other runs
  // may share the machine. A page's address changes only once its route has
  // compiled, and on a cold, busy server that has taken over 20 s. This is how
  // long a wait may poll; one that is met returns at once.
  assertionTimeout: 60_000,
  // The first visit to a page waits for that compile, which has taken 113 s on a busy server and
  // left a test of the default 120 s too little to do anything in.
  timeout: 300_000,
});
