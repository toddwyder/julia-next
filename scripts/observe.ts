// `pnpm observe` shows what production logged: Sentry issues and Axiom events.
//
// Run it before fixing a bug in production behaviour and after a merge:
//   pnpm observe                                 unresolved Sentry issues (14d) and Axiom events (24h)
//   pnpm observe --issue <id>                    the latest event of one issue
//   pnpm observe --axiom --tests                 test events too, to see what a proof run sent
//   pnpm observe --site test                     what the test site reported (JUL-511), marked [test site]
//   pnpm observe --since 1h --fail-on-errors     ends 1 if production logged an error in the last hour
//
// The listing ends with the day's Firestore document reads against the free 50,000 and when they
// start again (scripts/firestore-usage.ts); with --site test, the test site's project. The full listing
// also says how old the newest backup copy on GitHub is, STALE past 26 hours (scripts/backup-copy.ts),
// and whether Julia's real address may still sign in (scripts/sign-in-address.ts).
//
// It reads its tokens from ~/.config/julia-agents/keys.json, or else 1Password. It ends 2 when it could not read what was asked for,
// which is not the same as finding nothing.
import { HOUSEHOLD, TEST_SITE_FIREBASE_CONFIG } from '../lib/site.ts';
import { TEST_SITE_DAILY_READS } from './doorway.ts';
import { githubToken, readHeld } from './backup-copy-github.ts';
import { BRANCH, describeCopy, REPOSITORY } from './backup-copy-plan.ts';
import { describeReads, readsToday } from './firestore-usage.ts';
import { addressListed, describeAddress } from './sign-in-address.ts';
import {
  AXIOM_DATASET, classify, countsApl, formatCounts, formatEvent, formatIssue, formatLatest,
  KEPT, latestApl, parseArgs, redact, seenSince, SENTRY_ORG, SENTRY_PROJECT, type Command, type Issue, type Which,
} from './observe-plan.ts';
import { formatTimings, timingApl } from './observe-timing.ts';
import { axiomReader, issues, latestEvent, secrets, sentryToken } from './observe-read.ts';

const DAY = 86400;
const say = (line: string) => console.log(redact(line, secrets));

/** A list does not carry the release or the headless mark, so they come from each issue's latest event. */
async function show(token: string, listed: Issue[]) {
  if (!listed.length) say('none');
  for (const [index, issue] of listed.entries()) {
    const latest = index < 20 ? await latestEvent(token, issue.id) : undefined;
    const browser = latest?.tags?.find(tag => tag.key === 'browser')?.value;
    say(formatIssue(issue, latest?.release?.version?.slice(0, 8), browser));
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

const SHOWN: Record<Which, string> = { real: ', test events left out (--tests shows them)', all: ', test events included', 'test-site': ", the test site's only" };

async function axiomListing(since: number, which: Which) {
  const query = await axiomReader(since);
  const [counts, latest] = [await query(countsApl(which)), await query(latestApl(which))];
  const marked = (lines: string) => (which === 'test-site' ? lines.replace(/^/gm, '[test site] ') : lines);
  say(`Axiom ${AXIOM_DATASET}: events in the last ${span(since)}${SHOWN[which]}`);
  say(counts.length ? marked(formatCounts(counts)) : 'none');
  if (latest.length) say(`\nlatest of each (boot left out)\n${marked(formatLatest(latest))}`);
  // The halves of each shopping-list change, which the listing above leaves out.
  const timed = await query(timingApl(KEPT[which]));
  if (timed.length) say(`\nshopping-list changes, newest first\n${marked(formatTimings(timed))}`);
}

async function copyListing() {
  say(describeCopy(await readHeld({ token: await githubToken() }, { repository: REPOSITORY, branch: BRANCH })));
}

async function addressListing() {
  say(describeAddress(await addressListed()));
}

async function readsListing(project: string) {
  say(describeReads(project, await readsToday(project)));
  if (project === TEST_SITE_FIREBASE_CONFIG.projectId) say(`Agents' runs there stop at ${TEST_SITE_DAILY_READS.toLocaleString('en-US')}; plain \`pnpm observe\` shows a refused or stopped one as stage=read-guard.`);
}

function span(seconds: number): string {
  if (seconds % DAY === 0 && seconds > DAY) return `${seconds / DAY}d`;
  if (seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds % 60 === 0) return `${seconds / 60}m`;
  return `${seconds}s`;
}

async function main(command: Command): Promise<number> {
  if (command.failOnErrors) return await errorCheck(command.since!) ? 0 : 1;
  if (command.issue) {
    const token = await sentryToken();
    say(`Sentry issue ${command.issue}`);
    say(formatEvent(await latestEvent(token, command.issue)));
    return 0;
  }
  // Each source is read on its own, so that one that cannot be read does not hide the other.
  let code = 0;
  const sources = [
    ...(command.axiomOnly ? [] : [() => sentryListing(command.since)]),
    () => axiomListing(command.since ?? DAY, command.testSite ? 'test-site' : command.tests ? 'all' : 'real'),
    () => readsListing(command.testSite ? TEST_SITE_FIREBASE_CONFIG.projectId : HOUSEHOLD),
    ...(command.axiomOnly ? [] : [copyListing, addressListing]),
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
