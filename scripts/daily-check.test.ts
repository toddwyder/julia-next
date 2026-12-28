// What `pnpm daily-check` reads, reports and ends with. Nothing here touches a network: the
// run against the real services is the check itself.
import assert from 'node:assert/strict';
import test from 'node:test';

// The whole module, so that a missing function fails the test that needs it and not the file.
import * as plan from './daily-check-plan.ts';
import type { Link } from './daily-check-plan.ts';
import { parseArgs, type Journey, type RunReport } from './live-check-plan.ts';

const { afterCap, EXIT, LINKS, summarize } = plan;
const links: Link[] = [{ url: 'https://a.test/1', refusesJulia: false }, { url: 'https://b.test/2', refusesJulia: true }];
const passed = (link: string): Journey => ({ link, failure: null, from: 'From b.test, read through the Jina Reader service', shots: '/s/1' });
const clean: RunReport = { journeys: links.map(link => passed(link.url)), failure: null, cleanup: [], production: 'quiet' };

test('the list has a few ordinary sites and one or two that refuse Julia, all links live-check takes', () => {
  const refusing = LINKS.filter(link => link.refusesJulia).length;
  assert.ok(refusing >= 1 && refusing <= 2);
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

test('a dead link says to replace it, and is inconclusive rather than a failure of Julia', async () => {
  const gone = { link: 'https://b.test/2', failure: 'no recipe', from: null, shots: '/s' };
  const { lines, exit } = summarize(links, { ...clean, journeys: [passed('https://a.test/1'), gone] }, new Set(['https://b.test/2']));
  assert.equal(exit, EXIT.couldNotRun);
  assert.match(lines.join('\n'), /LINK DEAD {2}https:\/\/b\.test\/2[\s\S]*link is dead, replace it/);

  const answers = (direct: number, reader = 'Title: A recipe') => (async (url: string) =>
    new Response(url.startsWith('https://r.jina.ai/') ? reader : 'x', { status: url.startsWith('https://r.jina.ai/') ? 200 : direct })) as typeof fetch;
  const warning = 'Title: Page Not Found\nWarning: Target URL returned error 404: Not Found';
  assert.equal(await plan.isDead('https://b.test/2', null, answers(404)), true);
  assert.equal(await plan.isDead('https://b.test/2', 'k', answers(403, warning)), true);
  assert.equal(await plan.isDead('https://b.test/2', 'k', answers(403)), false);
  assert.equal(await plan.isDead('https://b.test/2', null, answers(403, warning)), false);
  assert.equal(await plan.isDead('https://b.test/2', 'k', answers(200, warning)), false);
});
