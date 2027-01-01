// Goals in plain words on the test site (JUL-547): a real Vercel build, a real Firebase project of
// its own and the agents' account in it. An AI (Codex, by this server's own `codex login`) works out
// the clicks the first time; a run from the recording asks it nothing. Not run by CI or `test:e2e`.
//
//   pnpm smoke --test-site --setup     first: empties the agents' account's data but the two seeds
//   E2E_TELEMETRY_DISABLED=1 flock /tmp/julia-browser.lock pnpm test:e2e:goals
//
// JULIA_GOALS_COMMIT=<sha> fails the run unless /api/health names that commit. E2E_CACHE_DIR keeps
// the recordings outside the checkout: they hold typed text, and this repository is public.
import { defineConfig } from 'e2e';
import { codex } from '@e2e-dev/acp';
import { TEST_SITE_FIREBASE_CONFIG } from '../../../lib/site.ts';
import { useJuliaTmp } from '../../../scripts/julia-tmp.ts';
import { testSession } from '../../../scripts/test-session.ts';
import { engine, URL_OF_SITE } from './goals/site.ts';

useJuliaTmp();

export default defineConfig({
  targets: [{ engine, app: { url: URL_OF_SITE, identity: 'julia-goals' } }],
  agents: { default: { executor: codex() } },
  // Declared so that e2e blanks it wherever it might show. No page is ever given it.
  secrets: { agentsPassword: await testSession(TEST_SITE_FIREBASE_CONFIG).password(false) },
  tests: ['goals/*.e2e.ts'],
  output: '.e2e',
  video: 'on',
  trace: 'retain-on-failure',
  retries: 0,
  workers: 1,
  assertionTimeout: 30_000,
  timeout: 900_000,
});
