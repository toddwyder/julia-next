// What `pnpm daily-check` reads, reports and ends with. Nothing here touches a network: the
// run against the real services is the check itself.
import assert from 'node:assert/strict';
import test from 'node:test';

import { afterCap, EXIT, isDead, LINKS, REFUSES_JULIA, summarize } from './daily-check-plan.ts';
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

test('a dead link says to replace it, and is inconclusive rather than a failure of Julia', async () => {
  const gone = { link: 'https://b.test/2', failure: 'no recipe', from: null, shots: '/s' };
  assert.equal(await isDead(gone.link, (async () => new Response('x', { status: 404 })) as typeof fetch), true);
  const { lines, exit } = summarize(links, { ...clean, journeys: [passed('https://a.test/1'), gone] }, new Set([gone.link]));
  assert.equal(exit, EXIT.couldNotRun);
  assert.match(lines.join('\n'), /LINK DEAD {2}https:\/\/b\.test\/2[\s\S]*link is dead, replace it/);
});

const [eats] = REFUSES_JULIA.keys();
const refused = (tried: string): Journey => ({
  link: eats, failure: 'Julia did not read it: seriouseats.com blocks links. On a computer, open the recipe page', from: null, shots: '/s/e',
  answer: { status: 'blocked', tried },
});
const read = (title: string): Journey => ({ ...passed(eats), title });
const only = (journey: Journey) => summarize([eats], { ...clean, journeys: [journey] });

test('a page the archive has no usable copy of is skipped in plain words, not failed', () => {
  for (const [tried, says] of [
    ['site=403 archive=no-copy', 'the Internet Archive has no saved copy of this page'],
    ['site=402 archive=index-no-answer', 'the Internet Archive did not answer'],
    ['site=bot-check archive=copy-no-answer', 'the Internet Archive lists a copy but did not serve it'],
    ['site=403 archive=copy-refused-429', 'the Internet Archive lists a copy but did not serve it'],
  ]) {
    const { lines, exit } = only(refused(tried));
    assert.equal(exit, EXIT.passed, tried);
    assert.match(lines.join('\n'), /SKIPPED {2}https:\/\/www\.seriouseats\.com/);
    assert.ok(lines.join('\n').includes(`seriouseats.com refused Julia and ${says} (${tried})`), lines.join('\n'));
    assert.match(lines.join('\n'), /0 of 1 links passed, 0 failed, 0 not checked, 1 skipped\./);
  }
});

test('a broken import of that page still fails', () => {
  const broken: [string, Journey][] = [
    ['the archive\'s copy was not read', refused('site=403 archive=no-recipe')],
    ['the archive was asked wrongly', refused('site=403 archive=index-refused-400')],
    ['the archive served another page', refused('site=403 archive=other-page')],
    ['the archive was never asked', refused('site=403')],
    ['the screen did not name the site', { ...refused('site=403 archive=no-copy'), failure: 'Julia did not read it: Julia could not read that link just now.' }],
    ['a crash', { ...refused('site=403 archive=no-copy'), answer: { status: 'failed' } }],
    ['no answer from the server', { ...refused('site=403 archive=no-copy'), answer: undefined }],
    ['the wrong recipe', read('Chocolate Chip Cookies')],
  ];
  for (const [what, journey] of broken) assert.equal(only(journey).exit, EXIT.failed, what);
  assert.equal(only(read('The Best Roast Potatoes Ever')).exit, EXIT.passed);
  assert.match(only(read('Chocolate Chip Cookies')).lines.join('\n'), /why: wrong recipe: Julia read "Chocolate Chip Cookies"/);
});

test('a link not known to refuse Julia is never skipped', () => {
  const journey = { ...refused('site=403 archive=no-copy'), link: links[0] };
  assert.equal(summarize([links[0]], { ...clean, journeys: [journey] }).exit, EXIT.failed);
  for (const link of REFUSES_JULIA.keys()) assert.ok(LINKS.includes(link), link);
});
