// What `pnpm observe` asks for, counts as an error and prints. The data is written by hand and
// nothing here touches a network: the run against the real services is the command itself.
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  countsApl, formatCounts, latestApl,
  axiomRequest, classify, formatEvent, formatIssue, formatLatest, issuesUrl, nextPage, parseArgs,
  previewSignals, redact, rows, seenSince, type Issue,
} from './observe-plan.ts';
import { isTestRow, REAL_ONLY, UNTAGGED_TEST_ROWS } from './test-events.ts';
import { FAILURES_APL } from './triage-plan.ts';

const issue = (id: string, level: string, lastSeen = '2026-01-02T00:00:00Z'): Issue =>
  ({ id, level, count: '1', firstSeen: '2026-01-01T00:00:00Z', lastSeen, title: 't', culprit: '' });

test('arguments: windows in seconds, and the error check needs a window', () => {
  assert.deepEqual(parseArgs(['--', '--since', '2h', '--fail-on-errors']), { since: 7200, axiomOnly: false, failOnErrors: true });
  assert.deepEqual(parseArgs(['--issue', '12']), { issue: '12', axiomOnly: false, failOnErrors: false });
  assert.throws(() => parseArgs(['--fail-on-errors']), /usage/);
  assert.throws(() => parseArgs(['--since', '1w']), /time window/);
  assert.throws(() => parseArgs(['--issue', '../x']), /usage/);
});

test('the issue list is for julia-next, and an empty query is sent as empty', () => {
  assert.equal(issuesUrl(''), 'https://sentry.io/api/0/projects/tntworx/julia-next/issues/?statsPeriod=14d&query=');
  assert.match(issuesUrl('is:unresolved'), /query=is%3Aunresolved$/);
});

test('only a next page that has results is followed', () => {
  const link = (more: boolean) => `<https://a/?cursor=0>; rel="previous"; results="false", <https://a/?cursor=1>; rel="next"; results="${more}"; cursor="x"`;
  assert.equal(nextPage(link(true)), 'https://a/?cursor=1');
  assert.equal(nextPage(link(false)), null);
});

test('only error and fatal count as errors, and only inside the window', () => {
  const all = [issue('1', 'error'), issue('2', 'fatal'), issue('3', 'info'), issue('4', 'warning'), issue('5', 'error', '2025-01-01T00:00:00Z')];
  const { errors, info, other } = classify(seenSince(all, Date.parse('2026-01-01T00:00:00Z')));
  assert.deepEqual([errors.map(i => i.id), info.map(i => i.id), other.map(i => i.id)], [['1', '2'], ['3'], ['4']]);
});

test('addresses, tokens and query strings are taken out; releases and package paths stay', () => {
  const out = redact('a.b+c@example.co.uk Bearer abc.def token=zzz sntrys_abcdefghijk https://x.test/p?q=1 known-value', ['known-value']);
  assert.equal(out, '[email] Bearer [secret] token=[secret] [secret] https://x.test/p?[query] [secret]');
  const path = 'node_modules/.pnpm/jose@6.2.13/dist/index.js 438c21f05a310d2efbdec074d1a5584ec9130eb0';
  assert.equal(redact(path), path);
});

test('an event shows its exception, in-app frames and four tags, and nothing else of it', () => {
  const shown = formatEvent({
    tags: [{ key: 'route', value: '/x' }, { key: 'server_name', value: 'host' }],
    entries: [
      { type: 'request', data: { data: 'BODY' } },
      {
        type: 'exception',
        data: { values: [{ type: 'Error', value: 'no user a@b.com', stacktrace: { frames: [
          { filename: 'outer.js', function: 'o', lineNo: 1, inApp: true },
          { filename: 'node:internal', function: 'n', lineNo: 2, inApp: false },
          { filename: 'inner.js', function: null, lineNo: 3, inApp: true, vars: { password: 'VARS' } } as object,
        ] } }] },
      },
    ],
  });
  assert.equal(shown, 'latest event \ntags: route=/x\nexception: Error: no user [email]\n  inner.js:3 ?\n  outer.js:1 o');
});

test('a title is redacted before it is cut', () => {
  const shown = formatIssue({ ...issue('1', 'error'), title: `${'x'.repeat(190)} someone@example.com` });
  assert.ok(!shown.includes('someone'));
});

test('a headless browser’s lines and Sentry issues show it, and its failure still counts', () => {
  assert.equal(formatLatest([{ _time: 't', event: 'e', outcome: 'failed', browser: 'headless' }]), 't e outcome=failed browser=headless');
  assert.match(countsApl(), /by event, .*browser=column_ifexists\("browser", ""\)/);
  assert.match(formatCounts([{ event: 'e', outcome: 'failed', browser: 'headless', n: 1, last: 't' }]), /^e outcome=failed browser=headless {2}x1/);
  const marked = issue('1', 'error');
  assert.deepEqual(classify([marked]).errors, [marked]);
  assert.match(formatIssue(marked, 'abc', 'headless'), /latest event from a headless browser/);
  // Sentry gives every other event a browser tag of its own, from the user agent.
  for (const browser of [undefined, 'Chrome 159.0']) assert.doesNotMatch(formatIssue(marked, 'abc', browser), /browser/);
  const tagged = (value: string) => formatEvent({ tags: [{ key: 'browser', value }] });
  assert.match(tagged('headless'), /tags: browser=headless/);
  assert.match(tagged('Chrome 159.0'), /tags: -/);
});

test('an Axiom answer becomes rows, and the latest keep to the named fields', () => {
  assert.equal(axiomRequest('q', 60).body.startTime, 'now-60s');
  const events = rows({ tables: [{ fields: [{ name: '_time' }, { name: 'event' }, { name: 'outcome' }, { name: 'email' }], columns: [['t2', 't1'], ['e', 'e'], ['ok', 'failed'], ['a@b.com', null]] }] });
  assert.equal(formatLatest(events, 1), 't2 e outcome=ok');
  assert.equal(formatLatest([{ _time: 't', event: 'e', code: 'other-button' }]), 't e why=other-button');
  // How many weights the reading had lost and the server put back, none included.
  assert.equal(formatLatest([{ _time: 't', event: 'e', flags: 0, weightsPutBack: 0 }, { _time: 'u', event: 'f', weightsPutBack: 2 }]), 't e flags=0 weightsPutBack=0\nu f weightsPutBack=2');
  assert.equal(formatLatest([{ _time: 't', event: 'e', status: 503, commit: '0123456789abcdef0123456789abcdef01234567' }]), 't e status=503 commit=0123456…');
  assert.throws(() => rows({}), /without a table/);
});

test('a preview with no settings of its own reports to neither service', () => {
  const production = [{ key: 'NEXT_PUBLIC_SENTRY_DSN', target: ['production'] }, { key: 'AXIOM_TOKEN', target: ['production'] }];
  assert.match(previewSignals(production, 'b').join(' '), /do NOT go to Sentry.*do NOT go to Axiom/);
  const preview = ['NEXT_PUBLIC_SENTRY_DSN', 'AXIOM_TOKEN', 'AXIOM_DATASET'].map(key => ({ key, target: 'preview' }));
  assert.match(previewSignals(preview, 'b').join(' '), /do NOT go to Sentry.*go to Axiom/);
  assert.doesNotMatch(previewSignals(preview, 'b')[1], /NOT/);
});

test('observe and triage read production without the test events, unless observe is asked for them', () => {
  for (const query of [countsApl(), latestApl(), FAILURES_APL]) assert.ok(query.includes(`'] ${REAL_ONLY} |`), query);
  for (const query of [countsApl('all'), latestApl('all')]) assert.ok(!query.includes('is_test'), query);
});

test('a tagged row and each named proof row are tests, and a real event beside one is not', () => {
  const clip = { _time: '2026-12-28T03:32:14.69Z', event: 'julia-next.recipes', action: 'clip' };
  assert.equal(isTestRow(clip), true);
  assert.equal(isTestRow({ _time: '2027-01-02T10:00:00Z', event: 'julia-next.recipes', action: 'clip', test: 'yes' }), true);
  for (const real of [
    { ...clip, test: '', _time: '2026-12-28T03:32:15.000Z' },
    { ...clip, action: 'save' },
    { ...clip, event: 'julia-next.recipe-reading', action: undefined },
    { _time: '2027-01-02T10:00:00Z', event: 'julia-next.recipes', action: 'clip', test: null },
  ]) assert.equal(isTestRow(real), false, JSON.stringify(real));
  for (const [_time, event, action] of UNTAGGED_TEST_ROWS) assert.equal(isTestRow({ _time, event, action }), true, _time);
  assert.equal(UNTAGGED_TEST_ROWS.length, 8);
});

test('the query says every way a row can be a test', () => {
  assert.ok(REAL_ONLY.startsWith('| extend is_test = isnotempty(column_ifexists("test", "")) or '));
  assert.ok(REAL_ONLY.endsWith('| where not(is_test)'));
  for (const [at, event, action] of UNTAGGED_TEST_ROWS) {
    // Axiom reads a row without an action as null, which `== ""` does not match.
    const asked = action ? `column_ifexists("action", "") == "${action}"` : 'isempty(column_ifexists("action", ""))';
    assert.ok(REAL_ONLY.includes(`(_time == datetime(${at}) and event == "${event}" and ${asked})`), at);
  }
});

test('--site test asks only for what the test site reported, and never for Sentry', () => {
  assert.deepEqual(parseArgs(['--site', 'test']), { axiomOnly: true, failOnErrors: false, testSite: true });
  for (const query of [countsApl('test-site'), latestApl('test-site')]) assert.ok(query.includes('column_ifexists("test", "") == "julia-test"'), query);
  for (const args of [['--site', 'real'], ['--site', 'test', '--tests'], ['--site', 'test', '--since', '1h', '--fail-on-errors']]) assert.throws(() => parseArgs(args));
});
