// What `pnpm daily-check` reads, reports and ends with. Nothing here touches a network: the
// run against the real services is the check itself.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import { askLinks } from './daily-check-links.ts';
import { dailyCheck, type Steps } from './daily-check.ts';
import { afterCap, EXIT, isGone, judge, linksExit, LINKS, summarize, type Link } from './daily-check-plan.ts';
import { parseArgs, type Journey, type RunReport } from './live-check-plan.ts';

const links: Link[] = [{ url: 'https://a.test/1', refusesJulia: false }, { url: 'https://b.test/2', refusesJulia: true }];
const passed = (link: string): Journey => ({ link, failure: null, from: 'From b.test, read through the Jina Reader service', shots: '/s/1' });
const clean: RunReport = { journeys: links.map(link => passed(link.url)), failure: null, cleanup: [], production: 'quiet' };

test('the list has ordinary sites and some that refuse Julia, all links live-check takes', () => {
  const refusing = LINKS.filter(link => link.refusesJulia).length;
  assert.ok(refusing >= 1);
  assert.ok(LINKS.length - refusing >= 3);
  assert.doesNotThrow(() => parseArgs(['--report', '/r.json', ...LINKS.map(link => link.url)]));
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
  assert.match(lines.join('\n'), /PASSED {2}https:\/\/b\.test\/2 \(a site that refuses Julia\)\n\s+From b\.test, read through/);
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
  assert.deepEqual(parseArgs(['--report', '/r.json', 'https://a.test/1']), { cleanup: false, links: ['https://a.test/1'], from: 'origin/main', report: '/r.json' });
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

test('the reader\'s "not found" counts even when a saved copy gave the recipe', () => {
  assert.ok(isGone({ status: 'recipe', tried: 'reader=page-404 archive=ok' }));
  assert.ok(!isGone({ status: 'blocked', tried: 'reader=refused-401 archive=no-copy' }));
});

test('a dead link ends 1 and says to replace it, though it was never driven', () => {
  const { lines, exit } = summarize(links, { ...clean, journeys: [passed('https://a.test/1')] }, [{ url: 'https://b.test/2', why: 'reader=page-404 archive=no-copy' }]);
  assert.equal(exit, EXIT.failed);
  assert.match(lines.join('\n'), /FAILED {2}https:\/\/b\.test\/2.*\n\s+why: DEAD LINK.*page-404/);
});

test('a reader that refuses the key fails a run whose links all passed', () => {
  const { lines, exit } = summarize(links, clean, [], true);
  assert.equal(exit, EXIT.failed);
  assert.match(lines.join('\n'), /refused Julia’s key/);
});

test('links nobody could verify do not pass', () => {
  const blocked = judge({ status: 'blocked', tried: 'reader=no-answer archive=index-no-answer' });
  assert.equal(blocked, 'unverified');
  assert.equal(judge({ status: 'recipe', via: 'archive', tried: 'reader=no-answer archive=ok' }), 'unverified');
  assert.equal(judge({ status: 'recipe', via: 'reader' }), 'live');
  assert.equal(linksExit({ dead: 0, unverified: 8, keyRefused: false }), EXIT.couldNotRun);
  assert.equal(linksExit({ dead: 0, unverified: 0, keyRefused: false }), EXIT.passed);
  assert.equal(linksExit({ dead: 1, unverified: 1, keyRefused: false }), EXIT.failed);
  assert.equal(linksExit({ dead: 0, unverified: 2, keyRefused: true }), EXIT.failed);
});

/** The check run on what asking the links found, a deployment count and a finished run, all given as values. */
async function checked(args: string[], found: Partial<Awaited<ReturnType<Steps['askLinks']>>>, cap: number) {
  const said: string[] = [];
  const exit = await dailyCheck(args, {
    askLinks: async () => ({ dead: [], unverified: [], keyRefused: false, ...found }),
    cap: async () => cap,
    drive: async () => null,
    say: line => void said.push(line),
  });
  return { exit, said: said.join('\n') };
}

test('a skipped run still fails for a dead link and a refused key, and says both', async () => {
  const gone = { url: LINKS[0].url, why: 'reader=page-404 archive=no-copy' };
  for (const cap of [4, 2]) {
    const { exit, said } = await checked([], { dead: [gone], keyRefused: true }, cap);
    assert.equal(exit, EXIT.failed);
    assert.match(said, /No link was driven[\s\S]*DEAD LINK[\s\S]*refused Julia’s key/);
  }
  assert.equal((await checked([], {}, 4)).exit, EXIT.skipped);
});

test('the command asked for the links alone ends as what it found says', async () => {
  const one = { url: LINKS[0].url, why: 'the site answered "blocked"' };
  assert.equal((await checked(['--links-only'], {}, 0)).exit, EXIT.passed);
  assert.equal((await checked(['--links-only'], { unverified: [one] }, 0)).exit, EXIT.couldNotRun);
  assert.equal((await checked(['--links-only'], { keyRefused: true }, 0)).exit, EXIT.failed);
});

test('a run that wrote no report still says what was found before it', () => {
  const { lines, exit } = summarize(links, null, [{ url: 'https://b.test/2', why: 'gone' }], true);
  assert.equal(exit, EXIT.notCleanedUp);
  assert.match(lines.join('\n'), /DEAD LINK[\s\S]*refused Julia’s key/);
});
