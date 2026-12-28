// `pnpm daily-check` runs `pnpm live-check` once on the fixed links in `daily-check-plan.ts`
// and ends with a report of which passed, which failed and why.
//
// Run it once a day. It checks `origin/main`. Before anything is deployed it asks each link for its
// page: a link whose page is not found fails the run as a dead link and is not driven.
// A reader that refuses Julia’s key fails the run too. `pnpm daily-check --links-only` asks only for
// the pages: it ends 0 when every one answered, 1 for a dead link or a refused key, and 2 when a
// page could not be verified, because no source answered or only a saved copy did.
//
// All links share one preview; a run adds two to Vercel's daily deployment count (the push and the preview).
//
// Exit codes:
//   0  every link passed, production logged no error, and everything was deleted
//   1  a link failed, or production logged an error during the run: needs a builder
//   2  could not run or could not finish, so it is not a pass: try again later
//   3  something may be left behind: run `pnpm live-check --cleanup`
//   4  skipped, nothing was made: `pnpm vercel-cap` says the deployment limit is nearly full
//
// It deletes what `live-check` makes, and the screenshots of the links that passed. Those of a
// failed link stay, at the path the report names. It reads one secret itself, the reader's key.
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, readFile, rm, rmdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

import { askLinks, useReaderKey } from './daily-check-links.ts';
import { afterCap, EXIT, KEY_REFUSED, linksExit, LINKS, summarize, type Exit } from './daily-check-plan.ts';
import type { RunReport } from './live-check-plan.ts';
import { scratchDir } from './scratch-dir.mjs';

const root = resolve(import.meta.dirname, '..');
const reportFile = join(scratchDir, 'daily-check', `report-${process.pid}.json`);

let child: ChildProcess | undefined;
let stopped = false;
function run(args: string[]): Promise<number | null> {
  return new Promise((done, fail) => {
    child = spawn(process.execPath, args, { cwd: root, stdio: 'inherit' });
    child.on('error', fail);
    child.on('close', done);
  });
}

// live-check deletes what it made when it is told to stop, so wait for it.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    stopped = true;
    child?.kill(signal);
  });
}

async function main(): Promise<Exit> {
  await useReaderKey();
  const { dead, unverified, keyRefused } = await askLinks(LINKS.map(link => link.url));
  for (const { url, why } of dead) console.log(`DEAD LINK  ${url} (${why})`);
  if (process.argv.includes('--links-only')) {
    for (const { url, why } of unverified) console.log(`NOT VERIFIED  ${url} (${why})`);
    console.log(`${LINKS.length - dead.length - unverified.length} of ${LINKS.length} links confirmed live, ${dead.length} dead, ${unverified.length} could not be verified.`);
    if (keyRefused) console.log(KEY_REFUSED);
    return linksExit({ dead: dead.length, unverified: unverified.length, keyRefused });
  }
  const alive = LINKS.map(link => link.url).filter(url => !dead.some(one => one.url === url));
  if (!alive.length) {
    console.log('Every link is dead, so nothing was deployed. Put live recipe links in scripts/daily-check-plan.ts.');
    return EXIT.failed;
  }
  const cap = afterCap(await run(['scripts/vercel-cap.ts']));
  if (stopped) return EXIT.couldNotRun;
  if (!cap.run) {
    console.log(cap.why);
    return cap.exit;
  }

  await mkdir(dirname(reportFile), { recursive: true });
  await rm(reportFile, { force: true });
  await run(['scripts/live-check.ts', '--report', reportFile, ...alive]);
  const report = await readFile(reportFile, 'utf8').then(text => JSON.parse(text) as RunReport, () => null);
  await rm(reportFile, { force: true });

  for (const journey of report?.journeys ?? []) {
    if (journey.failure === null) await rm(journey.shots, { recursive: true, force: true });
  }
  // The run's own folder goes too once it is empty.
  const first = report?.journeys[0];
  if (first) await rmdir(dirname(first.shots)).catch(() => {});

  const { lines, exit } = summarize(LINKS, report, dead, keyRefused);
  console.log(`\nDaily check\n${lines.join('\n')}`);
  return exit;
}

try {
  process.exitCode = await main();
} catch (error) {
  console.error(`Could not run: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = EXIT.couldNotRun;
}
