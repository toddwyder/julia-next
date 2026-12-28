// `pnpm observe` shows what production logged: Sentry issues and Axiom events.
//
// Run it before fixing a bug in production behaviour and after a merge:
//   pnpm observe                                 unresolved Sentry issues (14d) and Axiom events (24h)
//   pnpm observe --issue <id>                    the latest event of one issue
//   pnpm observe --axiom --tests                 test events too, to see what a proof run sent
//   pnpm observe --since 1h --fail-on-errors     ends 1 if production logged an error in the last hour
//
// It also shows the cleans of this server that failed (`pnpm clean-server`) and the disk alert's
// messages that could not be sent, which count as errors for --fail-on-errors.
//
// It reads its own tokens from 1Password. It ends 2 when it could not read what was asked for,
// which is not the same as finding nothing.
import {
  AXIOM_DATASET, classify, countsApl, formatCounts, formatEvent, formatIssue, formatLatest,
  latestApl, parseArgs, redact, seenSince, SENTRY_ORG, SENTRY_PROJECT, type Command, type Issue,
} from './observe-plan.ts';
import { RUN_LOST_AFTER } from './disk-alert-plan.ts';
import { failuresSince, pacific, stateDir } from './disk-state.ts';
import { axiomReader, issues, latestEvent, secrets, sentryToken } from './observe-read.ts';

const DAY = 86400;
const say = (line: string) => console.log(redact(line, secrets));

/** A list does not carry the release, so it comes from each issue's latest event. */
async function show(token: string, listed: Issue[]) {
  if (!listed.length) say('none');
  for (const [index, issue] of listed.entries()) {
    const release = index < 20 ? (await latestEvent(token, issue.id)).release?.version?.slice(0, 8) : undefined;
    say(formatIssue(issue, release));
  }
}

async function sentryListing(since: number | undefined) {
  const token = await sentryToken();
  const unresolved = await issues(token, 'is:unresolved');
  const { errors, info, other } = classify(seenSince(unresolved, Date.now() - (since ?? 14 * DAY) * 1000));
  say(`Sentry ${SENTRY_ORG}/${SENTRY_PROJECT}: unresolved issues seen in the last ${span(since ?? 14 * DAY)}`);
  say('\nerrors');
  await show(token, errors);
  if (other.length) {
    say('\nother levels');
    await show(token, other);
  }
  say('\ninfo');
  await show(token, info);
}

/** The errors of any status seen in the window. */
async function errorCheck(since: number): Promise<boolean> {
  const from = Date.now() - since * 1000;
  const token = await sentryToken();
  const { errors } = classify(seenSince(await issues(token, ''), from));
  say(`Sentry ${SENTRY_ORG}/${SENTRY_PROJECT}: errors in the last ${span(since)}`);
  await show(token, errors);
  if (errors.length) say(`\n${errors.length} error issue(s). Detail: pnpm observe --issue <id>`);
  return !errors.length;
}

async function axiomListing(since: number, tests?: boolean) {
  const query = await axiomReader(since);
  const [counts, latest] = [await query(countsApl(tests)), await query(latestApl(tests))];
  say(`Axiom ${AXIOM_DATASET}: events in the last ${span(since)}${tests ? ', test events included' : ', test events left out (--tests shows them)'}`);
  say(counts.length ? formatCounts(counts) : 'none');
  if (latest.length) say(`\nlatest of each (boot left out)\n${formatLatest(latest)}`);
}

/** Read from this machine first, so that it shows whatever Sentry and Axiom answer. */
function cleanerCheck(since: number): boolean {
  const failed = failuresSince(stateDir(), Date.now() - since * 1000, Date.now(), RUN_LOST_AFTER);
  if (failed.length) {
    say(`Server cleaner: ${failed.length} failure(s) in the last ${span(since)}`);
    for (const { at, error } of failed) say(`${pacific(at)} ${error}`);
    say('');
  }
  return !failed.length;
}

function span(seconds: number): string {
  if (seconds % DAY === 0 && seconds > DAY) return `${seconds / DAY}d`;
  if (seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}

async function main(command: Command): Promise<number> {
  if (command.failOnErrors) {
    if (cleanerCheck(command.since!)) return await errorCheck(command.since!) ? 0 : 1;
    // A failed clean is an error found, whether or not production can be read.
    try {
      await errorCheck(command.since!);
    } catch (error) {
      say(`Could not read: ${error instanceof Error ? error.message : String(error)}`);
    }
    return 1;
  }
  if (command.issue) {
    const token = await sentryToken();
    say(`Sentry issue ${command.issue}`);
    say(formatEvent(await latestEvent(token, command.issue)));
    return 0;
  }
  cleanerCheck(command.since ?? DAY);
  // Each source is read on its own, so that one that cannot be read does not hide the other.
  let code = 0;
  const sources = [
    ...(command.axiomOnly ? [] : [() => sentryListing(command.since)]),
    () => axiomListing(command.since ?? DAY, command.tests),
  ];
  for (const [index, source] of sources.entries()) {
    if (index) say('');
    try { await source(); } catch (error) {
      say(`Could not read: ${error instanceof Error ? error.message : String(error)}`);
      code = 2;
    }
  }
  return code;
}

try {
  process.exitCode = await main(parseArgs(process.argv.slice(2)));
} catch (error) {
  console.error(redact(error instanceof Error ? error.message : String(error), secrets));
  process.exitCode = 2;
}
