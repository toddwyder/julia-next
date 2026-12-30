// The end-of-turn hook for scripts/free-slot.ts. It imports nothing before it can catch: whatever
// goes wrong, the turn ends as it would have and the failure is reported.
import { text } from 'node:stream/consumers';

/** Longer than a check takes with Linear, GitHub and 1Password slow; shorter than the hook's own limit. */
const DEADLINE_MS = 80_000;

async function main() {
  const late = setTimeout(() => { void fail('timeout').finally(() => process.exit(0)); }, DEADLINE_MS);
  try {
    const input = JSON.parse(await text(process.stdin));
    const { atStop } = await import('./free-slot.ts');
    const reason = await atStop(input, process.env.T3CODE_THREAD_ID);
    if (reason) console.log(JSON.stringify({ decision: 'block', reason }));
  } catch (error) {
    console.error(`free-slot: ${error instanceof Error ? error.message : String(error)}`);
    await fail('threw');
  } finally {
    clearTimeout(late);
  }
}

async function fail(code: 'threw' | 'timeout') {
  try {
    const { reportFreeSlotFailure } = await import('./free-slot-report.ts');
    await reportFreeSlotFailure(code);
  } catch (error) {
    console.error(`free-slot: could not report the failure: ${error instanceof Error ? error.message : String(error)}`);
  }
}

await main();
