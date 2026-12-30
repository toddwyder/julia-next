// The mutation audit (JUL-515): Stryker breaks the logic a household mistake comes from and says which
// breaks the tests miss. Run by hand on this server, one area at a time, and by nothing else: no
// workflow, schedule or pull request check runs it. It counts as one of the two test suites allowed
// at once. `pnpm mutation-audit` fetches StrykerJS with `pnpm dlx`, at the versions named there, so it
// is no dependency of the app.
//   AREA=amounts pnpm mutation-audit
//   AREA=amounts pnpm mutation-audit --mutate lib/scale.ts
// The report is written to /tmp/julia-mutation/<area>/report.json.
type Area = { mutate: string[]; tests: string[] };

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
};

const area = AREAS[process.env.AREA ?? ''];
if (!area) throw new Error(`Name the area to audit: AREA=${Object.keys(AREAS).join('|')}`);
const scratch = `/tmp/julia-mutation/${process.env.AREA}`;

export default {
  testRunner: 'tap',
  plugins: ['@stryker-mutator/tap-runner'],
  tap: {
    testFiles: area.tests,
    // A broken loop can fill memory long before it times out, so each test process has a ceiling.
    nodeArgs: ['--max-old-space-size=512', '--test', '--test-isolation=none', '--test-reporter=tap'],
  },
  mutate: area.mutate,
  coverageAnalysis: 'perTest',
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
