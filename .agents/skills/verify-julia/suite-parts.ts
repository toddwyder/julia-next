// What run-e2e.ts decides: whether a run is the whole household suite, which files each part
// takes, and whether a part passed.
// Seconds of each file's tests on GitHub (2 January 2027). They only even the parts out: a file
// missing here still runs, guessed by its number of tests.
const SECONDS: Record<string, number> = {
  'tests/decisions/ai-read-cap.e2e.ts': 11,
  'tests/decisions/cook-mode.e2e.ts': 8,
  'tests/decisions/edit.e2e.ts': 13,
  'tests/decisions/icons.e2e.ts': 6,
  'tests/decisions/import.e2e.ts': 9,
  'tests/decisions/review.e2e.ts': 4,
  'tests/decisions/servings.e2e.ts': 4,
  'tests/decisions/settings.e2e.ts': 3,
  'tests/decisions/shopping.e2e.ts': 10,
  'tests/decisions/units.e2e.ts': 4,
  'tests/home.e2e.ts': 1,
  'tests/household/add-to-list.e2e.ts': 35,
  'tests/household/clipper.e2e.ts': 40,
  'tests/household/contrast.e2e.ts': 24,
  'tests/household/cook-measures.e2e.ts': 12,
  'tests/household/delete.e2e.ts': 20,
  'tests/household/edit.e2e.ts': 5,
  'tests/household/failure-reports.e2e.ts': 16,
  'tests/household/import-reports.e2e.ts': 6,
  'tests/household/import.e2e.ts': 36,
  'tests/household/library.e2e.ts': 22,
  'tests/household/reading.e2e.ts': 18,
  'tests/household/recipe-form-look.e2e.ts': 4,
  'tests/household/recipe-index.e2e.ts': 9,
  'tests/household/reporting.e2e.ts': 1,
  'tests/household/saving.e2e.ts': 20,
  'tests/household/servings.e2e.ts': 14,
  'tests/household/settings.e2e.ts': 12,
  'tests/household/share.e2e.ts': 7,
  'tests/household/shopping.e2e.ts': 153,
  'tests/household/sign-in.e2e.ts': 3,
  'tests/household/units.e2e.ts': 3,
  'tests/household/voice-control.e2e.ts': 38,
  'tests/household/voice.e2e.ts': 3,
  'tests/household/wake-lock.e2e.ts': 7,
  'tests/install.e2e.ts': 1,
};
const GUESS = 4;

/**
 * Splits the files of the listed tests, one entry for each test, into parts of about equal time:
 * the longest file first, each to the part with the least so far.
 */
export function divide(tests: { file: string }[], count: number): { files: string[]; tests: number }[] {
  const byFile = new Map<string, number>();
  for (const { file } of tests) byFile.set(file, (byFile.get(file) ?? 0) + 1);
  const parts = Array.from({ length: count }, () => ({ files: [] as string[], tests: 0, seconds: 0 }));
  const seconds = (file: string) => SECONDS[file] ?? byFile.get(file)! * GUESS;
  for (const file of [...byFile.keys()].sort((a, b) => seconds(b) - seconds(a))) {
    const least = parts.reduce((a, b) => (b.seconds < a.seconds ? b : a));
    least.files.push(file);
    least.tests += byFile.get(file)!;
    least.seconds += seconds(file);
  }
  return parts.map(({ files, tests }) => ({ files, tests }));
}

export type Report = {
  run: {
    summary: { selected: number; executed: number; passed: number; failed: number; interrupted: number };
    results: { file: string; titlePath: string[]; status: string }[];
  };
};

/** The files only the demonstration library can run: the household suite leaves them out. */
export const DEMO_ONLY = ['tests/apothecary.e2e.ts', 'tests/vintage.e2e.ts', 'tests/import.e2e.ts'];

/**
 * Which whole suite a run with no address is, when nothing but a reporter was asked for; null for a
 * run that names a file or a flag. The whole demonstration suite is DEMO_ONLY: every other test the
 * demonstration library can run is one the whole household suite has already driven (JUL-546).
 */
export function wholeSuite(args: string[], env: Record<string, string | undefined>): 'household' | 'demo' | null {
  if (env.JULIA_VERIFY_URL) return null;
  if (!args.every((arg, at) => arg.startsWith('--reporter') || args[at - 1] === '--reporter')) return null;
  return env.JULIA_VERIFY_DEMO === '1' ? 'demo' : 'household';
}

/** Whether no test of a part passed: its server or emulators never came up, or it selected nothing. */
export const diedAtStart = (report: Report | null) => !report || report.run.summary.passed === 0;

/** Why a part failed, naming its failed tests, or null when tests passed and none failed. */
export function partProblem(code: number, report: Report | null): string | null {
  if (!report) return `never wrote a report (exit ${code})`;
  // A skipped test counts as executed, so only a pass shows that work was done.
  const { passed, failed, interrupted } = report.run.summary;
  const bad = report.run.results.filter(result => result.status === 'failed' || result.status === 'interrupted')
    .map(result => `\n  × ${result.file} > ${result.titlePath.join(' > ')}`).join('');
  if (failed || interrupted) return `${failed} failed, ${interrupted} interrupted${bad}`;
  if (code !== 0) return `exit ${code}${bad}`;
  return passed > 0 ? null : 'passed no test';
}

/**
 * Why a part's app may not be built with these settings, or null. A build writes them into what the
 * browser runs, so anything but this run's emulators under a demo project is refused: with one
 * missing, the app would be built for a real project.
 */
export function buildRefusal(env: Record<string, string | undefined>): string | null {
  const local = /^127\.0\.0\.1:\d+$/;
  const wrong = [
    env.NEXT_PUBLIC_FIREBASE_EMULATOR === '1' ? '' : 'NEXT_PUBLIC_FIREBASE_EMULATOR',
    env.NEXT_PUBLIC_EMULATOR_PROJECT_ID?.startsWith('demo-') ? '' : 'NEXT_PUBLIC_EMULATOR_PROJECT_ID',
    local.test(env.NEXT_PUBLIC_AUTH_EMULATOR_HOST ?? '') ? '' : 'NEXT_PUBLIC_AUTH_EMULATOR_HOST',
    local.test(env.NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST ?? '') ? '' : 'NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST',
  ].filter(Boolean);
  return wrong.length ? `not built: ${wrong.join(', ')} must name this run's emulators` : null;
}
