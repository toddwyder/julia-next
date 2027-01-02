// What run-e2e.ts decides: whether a run is the whole household suite, and whether a part of it
// passed.
export type Report = {
  run: {
    summary: { executed: number; failed: number; interrupted: number };
    results: { file: string; titlePath: string[]; status: string }[];
  };
};

/** Nothing but a reporter was asked for, of the emulators' household library. */
export function wholeSuite(args: string[], env: Record<string, string | undefined>): boolean {
  if (env.JULIA_VERIFY_URL || env.JULIA_VERIFY_DEMO === '1') return false;
  return args.every((arg, at) => arg.startsWith('--reporter') || args[at - 1] === '--reporter');
}

/** Why a part failed, naming its failed tests, or null when it ran tests and all passed. */
export function partProblem(code: number, report: Report | null): string | null {
  if (!report) return `never wrote a report (exit ${code})`;
  const { executed, failed, interrupted } = report.run.summary;
  const bad = report.run.results.filter(result => result.status === 'failed' || result.status === 'interrupted')
    .map(result => `\n  × ${result.file} > ${result.titlePath.join(' > ')}`).join('');
  if (failed || interrupted) return `${failed} failed, ${interrupted} interrupted${bad}`;
  if (code !== 0) return `exit ${code}${bad}`;
  return executed > 0 ? null : 'ran no test';
}
