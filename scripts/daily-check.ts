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
import { fileURLToPath } from 'node:url';

import { askLinks, useReaderKey } from './daily-check-links.ts';
import { afterCap, EXIT, foundBefore, KEY_REFUSED, linksExit, LINKS, summarize, type Exit } from './daily-check-plan.ts';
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

/** Runs live-check on these links and returns its report, or null when it wrote none. */
async function drive(links: string[]): Promise<RunReport | null> {
  await mkdir(dirname(reportFile), { recursive: true });
  await rm(reportFile, { force: true });
  await run(['scripts/live-check.ts', '--report', reportFile, ...links]);
  const report = await readFile(reportFile, 'utf8').then(text => JSON.parse(text) as RunReport, () => null);
  await rm(reportFile, { force: true });

  for (const journey of report?.journeys ?? []) {
    if (journey.failure === null) await rm(journey.shots, { recursive: true, force: true });
  }
  // The run's own folder goes too once it is empty.
  const first = report?.journeys[0];
  if (first) await rmdir(dirname(first.shots)).catch(() => {});
  return report;
}

/** What the check does to the world: asks the pages, asks the deployment count, drives the links. */
export type Steps = {
  askLinks: (urls: string[]) => ReturnType<typeof askLinks>;
  cap: () => Promise<number | null>;
  drive: (urls: string[]) => Promise<RunReport | null>;
  say: (line: string) => void;
};

const real: Steps = {
  askLinks: async urls => { await useReaderKey(); return askLinks(urls); },
  cap: () => run(['scripts/vercel-cap.ts']),
  drive,
  say: line => console.log(line),
};

export async function dailyCheck(args: string[], steps: Steps = real): Promise<Exit> {
  const urls = LINKS.map(link => link.url);
  const { dead, unverified, keyRefused } = await steps.askLinks(urls);
  for (const { url, why } of dead) steps.say(`DEAD LINK  ${url} (${why})`);
  if (args.includes('--links-only')) {
    for (const { url, why } of unverified) steps.say(`NOT VERIFIED  ${url} (${why})`);
    steps.say(`${urls.length - dead.length - unverified.length} of ${urls.length} links confirmed live, ${dead.length} dead, ${unverified.length} could not be verified.`);
    if (keyRefused) steps.say(KEY_REFUSED);
    return linksExit({ dead: dead.length, unverified: unverified.length, keyRefused });
  }
  /** Ends without driving, still failing for what asking the links already found. */
  const end = (why: string, otherwise: Exit) => {
    const { lines, exit } = foundBefore(dead, keyRefused, otherwise);
    [why, ...lines].forEach(steps.say);
    return exit;
  };
  const alive = urls.filter(url => !dead.some(one => one.url === url));
  if (!alive.length) return end('Every link is dead, so nothing was deployed.', EXIT.failed);
  const cap = afterCap(await steps.cap());
  if (stopped) return end('Stopped before any link was driven.', EXIT.couldNotRun);
  if (!cap.run) return end(cap.why, cap.exit);

  const { lines, exit } = summarize(LINKS, await steps.drive(alive), dead, keyRefused);
  steps.say(`\nDaily check\n${lines.join('\n')}`);
  return exit;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // live-check deletes what it made when it is told to stop, so wait for it.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => {
      stopped = true;
      child?.kill(signal);
    });
  }
  try {
    process.exitCode = await dailyCheck(process.argv.slice(2));
  } catch (error) {
    console.error(`Could not run: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = EXIT.couldNotRun;
  }
}
