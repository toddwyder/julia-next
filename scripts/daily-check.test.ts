// What `pnpm daily-check` reads, reports and ends with. Nothing here touches a network: the
// run against the real services is the check itself.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import { askLinks } from './daily-check-links.ts';
import { dailyCheck, type Steps } from './daily-check.ts';
import { afterCap, EXIT, judge, linksExit, LINKS, summarize } from './daily-check-plan.ts';
import { parseArgs, type Journey, type RunReport } from './live-check-plan.ts';

const links = ['https://a.test/1', 'https://b.test/2'];
const passed = (link: string): Journey => ({ link, failure: null, from: 'From b.test', shots: '/s/1' });
const clean: RunReport = { journeys: links.map(passed), failure: null, cleanup: [], production: 'quiet' };

test('the list has links live-check takes', () => {
  assert.ok(LINKS.length >= 3);
  assert.doesNotThrow(() => parseArgs(['--report', '/r.json', ...LINKS]));
});

test('a run is skipped on a nearly full deployment count and not started on an unread one', () => {
  for (const code of [0, 3]) assert.deepEqual(afterCap(code), { run: true });
  const full = afterCap(4);
  assert.ok(!full.run && full.exit === EXIT.skipped);
  for (const code of [1, 2, null]) {
    const unread = afterCap(code);
    assert.ok(!unread.run && unread.exit === EXIT.couldNotRun);
  }
});

test('every link passing ends 0 and says where each recipe came from', () => {
  const { lines, exit } = summarize(links, clean);
  assert.equal(exit, EXIT.passed);
  assert.match(lines.join('\n'), /PASSED {2}https:\/\/b\.test\/2\n\s+From b\.test/);
  assert.match(lines.join('\n'), /2 of 2 links passed/);
});

test('a failed link ends 1 and says why and where its screenshots are', () => {
  const failure = { ...passed('https://b.test/2'), failure: 'Julia did not read it: the site refused\n    at stack', shots: '/s/2' };
  const { lines, exit } = summarize(links, { ...clean, journeys: [passed('https://a.test/1'), failure] });
  assert.equal(exit, EXIT.failed);
  assert.match(lines.join('\n'), /FAILED {2}https:\/\/b\.test\/2.*\n\s+why: Julia did not read it: the site refused\n\s+screenshots: \/s\/2/);
  assert.doesNotMatch(lines.join('\n'), /at stack/);
});

test('a production error ends 1, and a run that could not finish or check is never a pass', () => {
  assert.equal(summarize(links, { ...clean, production: 'errors' }).exit, EXIT.failed);
  assert.equal(summarize(links, { ...clean, production: 'unchecked' }).exit, EXIT.couldNotRun);
  const stopped = summarize(links, { ...clean, journeys: [passed('https://a.test/1')], failure: 'The preview build ended ERROR', production: 'unchecked' });
  assert.equal(stopped.exit, EXIT.couldNotRun);
  assert.match(stopped.lines.join('\n'), /NOT CHECKED {2}https:\/\/b\.test\/2[\s\S]*did not finish: The preview build ended ERROR/);
});

test('an incomplete cleanup, or no report at all, ends 3 whatever the links did', () => {
  assert.equal(summarize(links, { ...clean, cleanup: ['still there: branch temp-live-check on origin'] }).exit, EXIT.notCleanedUp);
  assert.equal(summarize(links, null).exit, EXIT.notCleanedUp);
});

test('live-check takes a report file, and not another option in its place', () => {
  assert.deepEqual(parseArgs(['--report', '/r.json', 'https://a.test/1']), { cleanup: false, links: ['https://a.test/1'], button: [], from: 'origin/main', report: '/r.json' });
  assert.throws(() => parseArgs(['--report', '--from', 'https://a.test/1']), /usage/);
});

test('a link whose page is not found is dead, and a page that answers is not', async t => {
  const server = createServer((request, response) => {
    response.writeHead(request.url === '/gone' ? 404 : 200, { 'Content-Type': 'text/html' });
    response.end('<p>a page</p>');
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const { dead, unverified } = await askLinks([`${site}/here`, `${site}/gone`], { allowLocalPages: true });
  assert.deepEqual(dead.map(one => one.url), [`${site}/gone`]);
  // A page with no recipe on it is not confirmed either.
  assert.deepEqual(unverified.map(one => one.url), [`${site}/here`]);
});

test('a dead link ends 1 and says to replace it, though it was never driven', () => {
  const { lines, exit } = summarize(links, { ...clean, journeys: [passed('https://a.test/1')] }, [{ url: 'https://b.test/2', why: 'gone' }]);
  assert.equal(exit, EXIT.failed);
  assert.match(lines.join('\n'), /FAILED {2}https:\/\/b\.test\/2.*\n\s+why: DEAD LINK.*gone/);
});

test('links nobody could verify do not pass', () => {
  assert.equal(judge({ status: 'blocked' }), 'unverified');
  assert.equal(judge({ status: 'recipe', via: 'archive' }), 'unverified');
  assert.equal(judge({ status: 'recipe', via: 'site' }), 'live');
  assert.equal(judge({ status: 'not-found' }), 'dead');
  assert.equal(linksExit({ dead: 0, unverified: 6 }), EXIT.couldNotRun);
  assert.equal(linksExit({ dead: 0, unverified: 0 }), EXIT.passed);
  assert.equal(linksExit({ dead: 1, unverified: 1 }), EXIT.failed);
});

/** The check run on what asking the links found, a deployment count and a finished run, all given as values. */
async function checked(args: string[], found: Partial<Awaited<ReturnType<Steps['askLinks']>>>, cap: number) {
  const said: string[] = [];
  const exit = await dailyCheck(args, {
    askLinks: async () => ({ dead: [], unverified: [], ...found }),
    cap: async () => cap,
    drive: async () => null,
    say: line => void said.push(line),
  });
  return { exit, said: said.join('\n') };
}

test('a skipped run still fails for a dead link, and says it', async () => {
  const gone = { url: LINKS[0], why: 'gone' };
  for (const cap of [4, 2]) {
    const { exit, said } = await checked([], { dead: [gone] }, cap);
    assert.equal(exit, EXIT.failed);
    assert.match(said, /No link was driven[\s\S]*DEAD LINK/);
  }
  assert.equal((await checked([], {}, 4)).exit, EXIT.skipped);
});

test('the command asked for the links alone ends as what it found says', async () => {
  const one = { url: LINKS[0], why: 'the site answered "blocked"' };
  assert.equal((await checked(['--links-only'], {}, 0)).exit, EXIT.passed);
  assert.equal((await checked(['--links-only'], { unverified: [one] }, 0)).exit, EXIT.couldNotRun);
  assert.equal((await checked(['--links-only'], { dead: [one] }, 0)).exit, EXIT.failed);
});

test('a run that wrote no report still says what was found before it', () => {
  const { lines, exit } = summarize(links, null, [{ url: 'https://b.test/2', why: 'gone' }]);
  assert.equal(exit, EXIT.notCleanedUp);
  assert.match(lines.join('\n'), /DEAD LINK/);
});
