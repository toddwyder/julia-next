// The mutation audit (JUL-515): Stryker breaks the logic a household mistake comes from and says which
// breaks the tests miss. Run by hand on this server, one area at a time, and by nothing else: no
// workflow, schedule or pull request check runs it. It counts as one of the two test suites allowed
// at once. `pnpm mutation-audit` fetches StrykerJS with `pnpm dlx`, at the versions named there, so it
// is no dependency of the app.
//   AREA=amounts pnpm mutation-audit
//   AREA=amounts pnpm mutation-audit --mutate lib/scale.ts
// The report is written to /tmp/julia-mutation/<area>/report.json.
import { networkInterfaces } from 'node:os';

type Area = { mutate: string[]; tests: string[]; offline?: boolean };

const AREAS: Record<string, Area> = {
  amounts: {
    mutate: ['lib/scale.ts', 'lib/units.ts', 'lib/word-amount.ts', 'lib/step-count-words.ts', 'lib/scaled-recipe.ts',
      'lib/step-amounts.js', 'lib/ingredient-weights.ts', 'lib/recipe-reading/pluralize.js'],
    tests: ['lib/scale.test.ts', 'lib/units.test.ts', 'lib/word-amount.test.ts', 'lib/step-count-words.test.ts',
      'lib/step-amounts.test.ts', 'lib/ingredient-weights.test.ts', 'lib/recipe-display.test.mjs',
      'lib/recipe-reading/pluralize.test.ts', 'lib/shopping/from-recipe.test.ts', 'lib/shopping/list.test.ts',
      '.agents/skills/verify-julia/tests/decisions/{units,servings,onions}.test.ts'],
  },
  shopping: {
    mutate: ['lib/shopping/*.ts', '!lib/shopping/*.test.ts', '!lib/shopping/household.ts'],
    tests: ['lib/shopping/{aisle-order,aisles,from-recipe,keep,list,memory,practice,source,unsent}.test.ts', 'lib/ingredient-weights.test.ts',
      '.agents/skills/verify-julia/tests/decisions/eighth-cup.test.ts'],
  },
  // Its tests start a Firestore emulator, so it is an area of its own.
  household: { mutate: ['lib/shopping/household.ts'], tests: ['lib/shopping/household.test.ts'] },
  // Its commands run as child processes, which Stryker's coverage does not see: the tap runner would
  // call those breaks untested. So each break runs the test files in this order until one fails. A break
  // can also remove what keeps restore off the household project: `offline`. Stryker does not see those
  // tests change either, so after a test is added give it --force, on the lines that were missed.
  backup: {
    mutate: ['scripts/backup.ts', 'scripts/backup-firestore.ts', 'scripts/backup-format.ts', 'scripts/backup-lock.ts', 'scripts/restore.ts'],
    tests: ['scripts/backup.test.ts', '.agents/skills/verify-julia/tests/decisions/backup.test.ts', 'scripts/backup-restore.test.ts'],
    offline: true,
  },
};

const area = AREAS[process.env.AREA ?? ''];
if (!area) throw new Error(`Name the area to audit: AREA=${Object.keys(AREAS).join('|')}`);
if (area.offline && Object.values(networkInterfaces()).flat().some(card => !card?.internal)) {
  throw new Error('This area runs only with no network and no Firebase sign-in, as in: docker run --network none, with an empty HOME');
}
const scratch = `/tmp/julia-mutation/${process.env.AREA}`;

export default {
  ...(area.offline
    ? { testRunner: 'command', commandRunner: { command: area.tests.map(file => `node --test --test-timeout=60000 --test-reporter=dot ${file}`).join(' && ') } }
    : { testRunner: 'tap' }),
  plugins: ['@stryker-mutator/tap-runner', new URL('stryker-printing.ts', import.meta.url).href],
  ignorers: area.offline ? ['printing'] : [],
  tap: {
    testFiles: area.tests,
    // A broken loop can fill memory long before it times out, so each test process has a ceiling.
    nodeArgs: ['--max-old-space-size=512', '--test', '--test-isolation=none', '--test-reporter=tap'],
  },
  mutate: area.mutate,
  coverageAnalysis: area.offline ? 'off' : 'perTest',
  reporters: ['clear-text', 'progress', 'json'],
  jsonReporter: { fileName: `${scratch}/report.json` },
  tempDirName: `${scratch}/sandbox`,
  // Keeps what was tested, so that a stopped run carries on.
  incremental: true,
  incrementalFile: `${scratch}/incremental.json`,
  thresholds: { high: 100, low: 100, break: null },
  ignorePatterns: ['.impeccable', '.next', '.artifacts', '.e2e'],
  timeoutMS: 60000,
  // One at a time: the server is shared.
  concurrency: 1,
};
