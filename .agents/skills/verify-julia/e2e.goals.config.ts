// Goals in plain words (JUL-547), as the test account of `pnpm smoke` with its own small library. An
// AI (Codex, by this server's own `codex login`) works out the clicks the first time; a run from the
// recording asks it nothing. Not run by CI or `test:e2e`.
//
//   E2E_TELEMETRY_DISABLED=1 flock /tmp/julia-browser.lock pnpm test:e2e:goals
//
// That runs on emulators of its own, where a test is written, mended and repeated. The test site is
// only for the recording that counts and its replay, and is asked for by name:
//   pnpm smoke --test-site --setup   first: makes the account and its seed
//   JULIA_GOALS_URL=https://julia-next-test.vercel.app JULIA_GOALS_COMMIT=<sha> in front of the run
//   JULIA_GOALS_SAVED_IMPORT=1 too for a replay: the browser answers the import and its reading from
//   goals/saved-import.ts, as every emulator run does, so no recipe's site and no AI is asked.
//
// goals/voice-adding.e2e.ts signs in on the test site as the member of scripts/test-site-member.ts (run
// that first), and puts the saved voice status it plants there back as it was.
//
// What a run writes (.e2e, recordings) stays on this server: this repository is public. Set
// E2E_CACHE_DIR to a private folder. The run fails unless /api/health names JULIA_GOALS_COMMIT,
// which on emulators is the commit checked out here.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'e2e';
import { codex } from '@e2e-dev/acp';
import { useJuliaTmp } from '../../../scripts/julia-tmp.ts';
import { TEST_SITE_ADDRESS } from '../../../lib/site.ts';
import { devServer, emulators, ownStack } from './stack.ts';

useJuliaTmp();

const root = fileURLToPath(new URL('../../..', import.meta.url));
const url = process.env.JULIA_GOALS_URL;
// A run on emulators starts its own app with their settings (stack.ts), so the only address taken by
// name is the test site's, and never with the emulators' settings beside it.
if (url && (new URL(url).hostname !== TEST_SITE_ADDRESS || process.env.NEXT_PUBLIC_FIREBASE_EMULATOR)) throw new Error('JULIA_GOALS_URL is for the test site alone');
const stack = url ? undefined : await ownStack();
const commit = url ? '' : execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
if (commit) process.env.JULIA_GOALS_COMMIT ??= commit;
// Loaded only now: they read which project and which addresses to use as they load.
const { CONFIG, engine } = await import('./goals/site.ts');
const { testSession } = await import('../../../scripts/test-session.ts');
// The test account, its list and its seed, as `pnpm smoke --setup` makes them. The address is asked nothing.
const seed = () => void execFileSync('node', ['scripts/smoke.ts', '--setup'], { cwd: root, env: { ...process.env, JULIA_VERIFY_URL: 'http://127.0.0.1:9' }, stdio: 'inherit' });

export default defineConfig({
  targets: [{ engine, app: { ...(url ? { url } : devServer(stack, { VERCEL_GIT_COMMIT_SHA: commit })), identity: 'julia-goals' } }],
  ...(stack ? { services: { emulators: emulators(stack, seed) } } : {}),
  agents: { default: { executor: codex() } },
  // Declared so that e2e blanks it wherever it might show. No page is ever given it.
  secrets: { memberPassword: await testSession(CONFIG).password(!url) },
  tests: ['goals/*.e2e.ts'],
  output: '.e2e',
  video: 'on',
  trace: 'retain-on-failure',
  retries: 0,
  workers: 1,
  // A dev server compiles a page on its first visit.
  assertionTimeout: 60_000,
  timeout: 900_000,
});
