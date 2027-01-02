// A line for the run's report when the other person saw something late. It fails nothing: the run waits far longer.
export const slowLine = (step: string, seconds: number) =>
  seconds > 5 ? `SLOW ${step}: the other person saw it ${seconds.toFixed(2)}s after the click` : null;
